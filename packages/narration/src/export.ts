// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, open, rename, rm, writeFile } from 'node:fs/promises'
import { delimiter, join as joinPath } from 'node:path'
import { finished } from 'node:stream/promises'
import { listSentences, type AudreDocument, type SentenceRef } from '@audre/document-format'
import type { ExportJob, Library } from '@audre/library'
import { encodeWav, wordHeader, type WordTime } from '@audre/tts-contract'
import { pauseAfter, type Narrator, type Voice } from './index.ts'

export const EXPORT_FORMATS = ['m4b', 'mp3', 'm4a', 'opus', 'wav'] as const
export type ExportFormat = typeof EXPORT_FORMATS[number]
export interface ExportOptions extends Voice { format: ExportFormat; sections?: number[] | undefined }

const RATE = 24000
const CODECS: Record<Exclude<ExportFormat, 'wav'>, string[]> = {
  m4b: ['-c:a', 'aac', '-b:a', '80k', '-movflags', '+faststart', '-f', 'mp4'], m4a: ['-c:a', 'aac', '-b:a', '80k', '-movflags', '+faststart', '-f', 'mp4'],
  mp3: ['-c:a', 'libmp3lame', '-b:a', '80k', '-id3v2_version', '3', '-f', 'mp3'], opus: ['-c:a', 'libopus', '-b:a', '40k', '-f', 'ogg'],
}

/**
 * FFmpeg is found, never bundled: the common prebuilt npm binary is compiled
 * with --enable-nonfree and may not be redistributed. See docs/LICENSE-AUDIT.md.
 */
export function findFfmpeg(): string | undefined {
  if (process.env.AUDRE_FFMPEG) return process.env.AUDRE_FFMPEG
  // Apps started from the macOS Finder do not get Homebrew's directory in PATH.
  return [...(process.env.PATH ?? '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean).map(d => joinPath(d, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')).find(p => existsSync(p))
}

/** Speech as a small MP3, for keeping on a phone. About 21 MB an hour. */
export async function toMp3(samples: Float32Array, sampleRate: number): Promise<Uint8Array> {
  const ffmpeg = findFfmpeg(); if (!ffmpeg) throw new Error('This format needs FFmpeg, which is not installed.')
  const pcm = new Int16Array(samples.length); for (let i = 0; i < samples.length; i++) pcm[i] = Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767)
  const child = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '48k', '-f', 'mp3', 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'], signal: AbortSignal.timeout(30_000) }), out: Buffer[] = []
  child.stdout.on('data', (d: Buffer) => out.push(d)); child.stdin.on('error', () => {}); child.stdin.end(Buffer.from(pcm.buffer))
  await new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error('FFmpeg could not make the sound.'))) })
  return new Uint8Array(Buffer.concat(out))
}

/** MP3 always begins with this many samples of silence, and players do not skip them in a file made on the fly. */
const MP3_LEAD = 1105
/** A sentence and the pause after it, as a small MP3. The silence MP3 adds comes off the pause, and the word times move with the sound. */
export async function smallSpeech(samples: Float32Array, pause: number, sampleRate: number, words: WordTime[] = []): Promise<{ sound: Uint8Array; words: string }> {
  const lead = MP3_LEAD / sampleRate, out = new Float32Array(samples.length + Math.round(Math.max(0, pause - lead) * sampleRate)); out.set(samples)
  return { sound: await toMp3(out, sampleRate), words: wordHeader(words.map(w => ({ word: w.word, start: w.start + lead, end: w.end + lead }))) }
}

/** Runs one export at a time. A restart resumes: finished sentences are in the audio cache. */
export class Exporter {
  readonly #library: Library
  readonly #narrator: Narrator
  readonly #controllers = new Map<string, AbortController>()
  #running: Promise<void> | undefined
  #closed = false
  constructor(library: Library, narrator: Narrator) { this.#library = library; this.#narrator = narrator }

  resume(): void { for (const job of this.#library.exports()) if (job.status === 'running') this.#library.updateExport(job.id, { status: 'queued' }); this.#start() }
  add(documentId: string, options: ExportOptions): ExportJob { const job = this.#library.createExport(documentId, JSON.stringify(options)); this.#start(); return job }
  retry(id: string): void { this.#library.updateExport(id, { status: 'queued', error: null }); this.#start() }
  cancel(id: string): void { const j = this.#library.export(id); if (j && (j.status === 'queued' || j.status === 'running')) { this.#library.updateExport(id, { status: 'cancelled' }); this.#controllers.get(id)?.abort() } }
  async idle(): Promise<void> { while (this.#running) await this.#running }
  /** Leaves unfinished jobs marked running, so the next start picks them up. */
  async close(): Promise<void> { this.#closed = true; for (const c of this.#controllers.values()) c.abort(); await this.idle() }

  #start(): void { if (!this.#closed) this.#running ??= this.#loop().finally(() => { this.#running = undefined }) }
  async #loop(): Promise<void> {
    for (let job; !this.#closed && (job = this.#library.exports().findLast(j => j.status === 'queued'));) {
      const controller = new AbortController()
      this.#controllers.set(job.id, controller)
      this.#library.updateExport(job.id, { status: 'running', error: null })
      // Otherwise trimming could drop sentences between passes, and a paid voice would bill twice.
      this.#narrator.protectSince = Date.now()
      try { const file = await this.#make(job, controller.signal); if (this.#library.export(job.id)?.status === 'running') this.#library.updateExport(job.id, { status: 'done', file }) }
      catch (error) {
        if (this.#library.export(job.id)?.status === 'running' && !this.#closed) this.#library.updateExport(job.id, { status: 'failed', error: error instanceof Error ? error.message : 'The export failed.' })
      } finally { this.#controllers.delete(job.id); this.#narrator.protectSince = undefined; this.#library.trimAudio(this.#library.settings().audioCacheMegabytes * 1e6) }
    }
  }

  async #make(job: ExportJob, signal: AbortSignal): Promise<string> {
    const options = JSON.parse(job.options) as ExportOptions, document = this.#library.content(job.documentId)!, { title, author } = this.#library.get(job.documentId)!
    return buildAudiobook({ document, title, author, options, signal, dir: joinPath(this.#library.dir, 'exports', job.id),
      speak: s => this.#narrator.sentence(job.documentId, document, s, options, { priority: 'background', signal }),
      progress: (done, total) => this.#library.updateExport(job.id, { done, total }) })
  }
}

export interface AudiobookRequest {
  document: AudreDocument; title: string; author: string; options: ExportOptions; dir: string; signal: AbortSignal
  /** Called twice for each sentence, so finished audio must be kept somewhere. */
  speak: (s: SentenceRef) => Promise<{ samples: Float32Array; sampleRate: number } | null>
  progress: (done: number, total: number) => void | Promise<void>
}
/** Writes the audiobook and its sentence times into dir, and returns the file name. */
export async function buildAudiobook({ document, title, author, options, dir, signal, speak: make, progress }: AudiobookRequest): Promise<string> {
  const ffmpeg = findFfmpeg()
  if (options.format !== 'wav' && !ffmpeg) throw new Error('This format needs FFmpeg, which is not installed. Export WAV, or install FFmpeg and try again.')
  const wanted = options.sections && new Set(options.sections), sentences = listSentences(document).filter(s => !wanted || wanted.has(s.section.id))
  await progress(0, sentences.length)
  const speak = async (s: typeof sentences[number]) => {
    const spoken = await make(s)
    if (spoken && spoken.sampleRate !== RATE) return resample(spoken.samples, spoken.sampleRate, RATE)
    return spoken?.samples
  }

  // First pass: make every sentence, and learn exact lengths for the chapter marks.
  const lengths: number[] = [], timings: { sentence: number; section: number; start: number; end: number; text: string }[] = []
  const chapters: { title: string; section: number; start: number; end: number }[] = []
  let at = 0
  for (const [i, s] of sentences.entries()) {
    const samples = await speak(s), length = samples ? samples.length + Math.round(pauseAfter(s) * RATE) : 0
    if (chapters.at(-1)?.section !== s.section.id) chapters.push({ title: s.section.title, section: s.section.id, start: at, end: at })
    if (samples) timings.push({ sentence: s.id, section: s.section.id, start: at / RATE, end: (at + samples.length) / RATE, text: s.text })
    at += length; lengths.push(length); chapters.at(-1)!.end = at
    await progress(i + 1, sentences.length)
  }
  if (!at) throw new Error('There is nothing to read in the selected chapters.')
  if (options.format === 'wav' && at * 2 > 4e9) throw new Error('This book is too long for one WAV file. Choose another format or fewer chapters.')

  const name = `${safeName(title)}.${options.format}`, partial = joinPath(dir, 'partial')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // Second pass: stream the same audio to the encoder without holding a whole book in memory.
  const pcm = async function* () {
    for (const [i, s] of sentences.entries()) {
      signal.throwIfAborted()
      if (!lengths[i]) continue
      const out = new Float32Array(lengths[i]!), samples = await speak(s)
      if (samples) out.set(samples.subarray(0, out.length))
      yield Buffer.from(encodeWav(out, RATE).buffer, 44)
    }
  }
  try {
    if (options.format === 'wav') {
      const file = await open(partial, 'w')
      try {
        const header = Buffer.from(encodeWav(new Float32Array(0), RATE))
        header.writeUInt32LE(36 + at * 2, 4); header.writeUInt32LE(at * 2, 40)
        await file.write(header)
        for await (const chunk of pcm()) await file.write(chunk)
      } finally { await file.close() }
    } else {
      const metadata = joinPath(dir, 'chapters.txt')
      const live = chapters.filter(c => c.end > c.start), ms = (n: number) => Math.round(n / RATE * 1000)
      await writeFile(metadata, [';FFMETADATA1', `title=${escape(title)}`, `album=${escape(title)}`, ...(author ? [`artist=${escape(author)}`] : []), 'genre=Audiobook', 'comment=Narrated by a synthetic voice. Made with Audre.ai.',
        ...live.flatMap(c => ['[CHAPTER]', 'TIMEBASE=1/1000', `START=${ms(c.start)}`, `END=${ms(c.end)}`, `title=${escape(c.title)}`])].join('\n'))
      await encode(ffmpeg!, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-f', 's16le', '-ar', String(RATE), '-ac', '1', '-i', 'pipe:0', '-f', 'ffmetadata', '-i', metadata, '-map', '0:a', '-map_metadata', '1', '-map_chapters', '1',
        // Spoken-word loudness, with headroom so nothing clips.
        '-af', `loudnorm=I=-19:TP=-2:LRA=11,aresample=${options.format === 'opus' ? 48000 : RATE},aformat=channel_layouts=mono`, ...CODECS[options.format], partial], pcm(), signal)
      await rm(metadata, { force: true })
    }
    await rename(partial, joinPath(dir, name))
    await writeFile(joinPath(dir, 'timings.json'), JSON.stringify({ title: title, voice: options.voice, engine: options.provider, synthetic: true, precision: 'sentence', durationSeconds: at / RATE, chapters: chapters.map(c => ({ title: c.title, start: c.start / RATE, end: c.end / RATE })), sentences: timings }))
    return name
  } catch (error) { await rm(dir, { recursive: true, force: true }); throw error }
}

async function encode(ffmpeg: string, args: string[], input: AsyncIterable<Buffer>, signal: AbortSignal): Promise<void> {
  const child = spawn(ffmpeg, args, { stdio: ['pipe', 'ignore', 'pipe'], signal })
  let errors = ''
  child.stderr.on('data', d => { errors = (errors + d).slice(-2000) })
  const exit = new Promise<void>((resolve, reject) => { child.once('error', reject); child.once('close', code => code === 0 ? resolve() : reject(new Error('FFmpeg could not write the file.', { cause: errors }))) })
  exit.catch(() => {}); child.stdin.on('error', () => {})
  try {
    for await (const chunk of input) if (!child.stdin.write(chunk)) await Promise.race([new Promise(r => child.stdin.once('drain', r)), exit])
    child.stdin.end(); await finished(child.stdin).catch(() => {})
  } catch (error) { child.kill(); throw error }
  await exit
}
const escape = (s: string) => s.replace(/[\r\n]+/g, ' ').replace(/[=;#\\]/g, '\\$&')
export const safeName = (s: string) => s.normalize('NFC').replace(/[\p{C}/\\:*?"<>|]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[. ]+|[. ]+$/g, '').slice(0, 100).trim() || 'Audiobook'
export function resample(input: Float32Array, from: number, to: number): Float32Array {
  const out = new Float32Array(Math.round(input.length * to / from))
  for (let i = 0; i < out.length; i++) { const p = i * from / to, k = Math.floor(p); out[i] = (input[k] ?? 0) * (1 - p + k) + (input[k + 1] ?? input[k] ?? 0) * (p - k) }
  return out
}
export const exportFile = (library: Library, job: ExportJob, name = job.file!) => joinPath(library.dir, 'exports', job.id, name)

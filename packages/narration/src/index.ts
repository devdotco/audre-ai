// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { columnNames, isSpeakable, listSentences, NORMALIZER_VERSION, readable, speechText, splitLong, type AudreDocument, type SentenceRef } from '@audre/document-format'
import type { Library, Settings } from '@audre/library'
import { cacheKey, decodeWav, encodeWav, SpeechError, wordsOf, type ProviderRegistry, type SpeechProvider, type WordTime } from '@audre/tts-contract'

export * from './export.ts'
export * from './speech.ts'

/** Our own sentence, for trying a voice. */
export const SAMPLE = 'The lamp was lit, the kettle was on, and there was nothing left to do but read.'

export type Priority = 'interactive' | 'background'
export interface Voice { provider: string; voice: string; rate: number }
export interface Spoken { samples: Float32Array; sampleRate: number; cached: boolean; words?: WordTime[] }

/** What a sentence should sound like, or null when the settings skip it. */
export function spokenText(sentence: SentenceRef, language: string, settings: Settings): string | null {
  if (sentence.reference && settings.skipReferences) return null
  if (sentence.block.kind === 'note' && settings.skipNotes) return null
  if (sentence.block.kind === 'formula' && settings.skipFormulas) return null
  if (sentence.block.kind === 'table' && !sentence.block.brief && !settings.readTables) return null
  if (sentence.block.kind === 'code' && !settings.readCode) return null
  const text = speechText(readable(sentence.text, sentence.block.kind, columnNames(sentence.block, sentence.start)), language, settings)
  return isSpeakable(text) ? text : null
}

/** Silence after a sentence. Kept out of the cache so it can change freely. */
export function pauseAfter(s: SentenceRef): number { return s.block.kind === 'heading' ? 0.8 : s.endsBlock ? 0.55 : /[,;:—][”’"')\]]*$/.test(s.text) ? 0.08 : 0.2 }

interface Job { key: string; priority: Priority; run: () => Promise<Spoken>; promise: Promise<Spoken>; resolve: (s: Spoken) => void; reject: (e: unknown) => void; controller: AbortController; waiting: number; started: boolean }

/**
 * Turns sentences into audio. One synthesis at a time per provider, playback
 * ahead of exports, identical requests shared, and finished work reused.
 */
export class Narrator {
  readonly #library: Library
  readonly #providers: ProviderRegistry
  readonly #jobs = new Map<string, Job>()
  readonly #busy = new Set<string>()
  readonly #queues = new Map<string, Job[]>()
  /** Set during an export: audio used since then is kept, even over the cache limit. */
  protectSince: number | undefined

  constructor(library: Library, providers: ProviderRegistry) { this.#library = library; this.#providers = providers }

  async sentence(documentId: string, document: AudreDocument, ref: SentenceRef, voice: Voice, options: { priority?: Priority; signal?: AbortSignal | undefined } = {}): Promise<Spoken | null> {
    const settings = this.#library.settings(), text = spokenText(ref, document.language, settings)
    return text === null ? null : this.speak(documentId, text, document.language, voice, options)
  }

  async speak(documentId: string, text: string, locale: string, voice: Voice, { priority = 'interactive', signal }: { priority?: Priority; signal?: AbortSignal | undefined } = {}): Promise<Spoken> {
    signal?.throwIfAborted()
    const provider = this.#providers.get(voice.provider)
    const key = cacheKey({ tenant: 'local', provider: provider.info.id, engineVersion: provider.engineVersion(), voice: voice.voice, locale, rate: voice.rate, normalizerVersion: NORMALIZER_VERSION, text })
    const found = this.#library.findAudio(key, documentId)
    if (found) return { ...decodeWav(await readFile(found.path)), cached: true }

    let job = this.#jobs.get(key)
    if (!job) {
      const { promise, resolve, reject } = Promise.withResolvers<Spoken>(), controller = new AbortController()
      promise.catch(() => {})
      job = { key, priority, promise, resolve, reject, controller, waiting: 0, started: false, run: () => this.#generate(provider, key, documentId, text, locale, voice, controller.signal) }
      this.#jobs.set(key, job)
      const queue = this.#queues.get(provider.info.id) ?? []
      this.#queues.set(provider.info.id, queue); queue.push(job)
      void this.#drain(provider.info.id)
    } else if (priority === 'interactive') job.priority = 'interactive'

    const shared = job
    shared.waiting++
    const { promise: cancelled, reject: cancel } = Promise.withResolvers<never>()
    cancelled.catch(() => {})
    const onAbort = () => cancel(new SpeechError('cancelled', 'Synthesis was cancelled.'))
    signal?.addEventListener('abort', onAbort, { once: true })
    try { return await Promise.race([shared.promise, cancelled]) }
    finally {
      signal?.removeEventListener('abort', onAbort)
      // Work stops only when nobody is waiting for it any more.
      if (--shared.waiting === 0 && signal?.aborted) {
        shared.controller.abort()
        // Forgotten at once, so asking again starts fresh instead of joining cancelled work.
        if (this.#jobs.get(key) === shared) this.#jobs.delete(key)
        if (!shared.started) { const q = this.#queues.get(provider.info.id)!; const at = q.indexOf(shared); if (at >= 0) q.splice(at, 1) }
      }
    }
  }

  async #drain(id: string): Promise<void> {
    if (this.#busy.has(id)) return
    this.#busy.add(id)
    const queue = this.#queues.get(id)!
    try {
      while (queue.length) {
        const at = queue.findIndex(j => j.priority === 'interactive'), [job] = queue.splice(Math.max(at, 0), 1)
        job!.started = true
        try { job!.resolve(await job!.run()) } catch (error) { job!.reject(error) } finally { if (this.#jobs.get(job!.key) === job) this.#jobs.delete(job!.key) }
      }
    } finally { this.#busy.delete(id) }
  }

  async #generate(provider: SpeechProvider, key: string, documentId: string, text: string, locale: string, voice: Voice, signal: AbortSignal): Promise<Spoken> {
    const { info } = provider, settings = this.#library.settings()
    const remote = info.local ? undefined : settings.remoteProviders.find(p => p.id === info.id)
    if (!info.local && !remote?.consentedAt) throw new SpeechError('not_ready', `${info.name} sends text off this device, and that has not been allowed.`)
    const takes: Take[] = []
    let sampleRate = 0
    for (const part of splitLong(text, info.maxInputCharacters)) {
      if (signal.aborted) throw new SpeechError('cancelled', 'Synthesis was cancelled.')
      if (remote && !this.#library.reserve(info.id, part.length, remote.monthlyCharacterLimit)) throw new SpeechError('not_ready', `${info.name} has reached the monthly limit you set (${remote.monthlyCharacterLimit.toLocaleString('en-US')} characters).`)
      try {
        const result = await provider.synthesize({ text: part, voice: voice.voice, locale, rate: voice.rate, signal })
        if (sampleRate && sampleRate !== result.sampleRate) throw new SpeechError('provider_failed', `${info.name} changed audio format part way through.`)
        sampleRate = result.sampleRate; takes.push(trim(part, result.samples, sampleRate, result.words))
      } catch (error) {
        // Refunded only when the provider clearly did no work we could be billed for.
        if (remote && error instanceof SpeechError && error.code === 'unknown_voice') this.#library.refund(info.id, part.length)
        throw error
      }
    }
    const { samples, words } = combine(text, takes, sampleRate), wav = encodeWav(samples, sampleRate, words)
    this.#library.saveAudio(key, documentId, wav, samples.length / sampleRate * 1000)
    this.#library.trimAudio(settings.audioCacheMegabytes * 1e6, Math.min(this.protectSince ?? Infinity, Date.now() - 10 * 60_000))
    return { ...decodeWav(wav), cached: false }
  }
}

/** Trims engine silence to a short even margin and fades the edges so joins never click. */
export const tidy = (samples: Float32Array, sampleRate: number): Float32Array => trim('', samples, sampleRate).samples
export interface Take { text: string; samples: Float32Array; words?: WordTime[] }
export function trim(text: string, samples: Float32Array, sampleRate: number, words?: WordTime[]): Take {
  const threshold = 0.004, margin = Math.round(sampleRate * 0.04)
  let start = 0, end = samples.length
  while (start < end && Math.abs(samples[start]!) < threshold) start++
  while (end > start && Math.abs(samples[end - 1]!) < threshold) end--
  if (start === end) return { text, samples: samples.slice(0, margin).fill(0) }
  const from = Math.max(0, start - margin), out = samples.slice(from, Math.min(samples.length, end + margin)), fade = Math.min(Math.round(sampleRate * 0.005), out.length >> 1)
  for (let i = 0; i < fade; i++) { out[i]! *= i / fade; out[out.length - 1 - i]! *= i / fade }
  const length = out.length / sampleRate, moved = (t: number) => Math.min(length, Math.max(0, t - from / sampleRate))
  return { text, samples: out, ...(words ? { words: words.map(w => ({ word: w.word, start: moved(w.start), end: moved(w.end) })) } : {}) }
}
/** Puts the parts of a long sentence together. Word times are kept only if every part has them. */
export function combine(text: string, takes: Take[], sampleRate: number): { samples: Float32Array; words?: WordTime[] } {
  const words: WordTime[] = []; let word = 0, at = 0
  for (const t of takes) { for (const w of t.words ?? []) words.push({ word: w.word + word, start: w.start + at, end: w.end + at }); word += wordsOf(t.text).length; at += t.samples.length / sampleRate }
  return { samples: join(takes.map(t => t.samples)), ...(takes.every(t => t.words) && word === wordsOf(text).length ? { words } : {}) }
}
export function join(chunks: Float32Array[]): Float32Array {
  const out = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) { out.set(c, at); at += c.length }
  return out
}
export { listSentences }

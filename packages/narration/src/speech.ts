// SPDX-License-Identifier: AGPL-3.0-only
/** Speech for text that is not in a library, sent while it is being made. */
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { buildDocument, type AudreDocument } from '@audre/document-format'
import { encodeWav } from '@audre/tts-contract'
import { findFfmpeg } from './export.ts'

export const SOUND_TYPES = { mp3: 'audio/mpeg', opus: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', wav: 'audio/wav', pcm: 'audio/pcm' } as const
export type SoundFormat = keyof typeof SOUND_TYPES
/** Plain samples need no encoder. */
export const needsFfmpeg = (f: SoundFormat): boolean => f !== 'wav' && f !== 'pcm'
const ENCODERS: Record<string, string[]> = { mp3: ['-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3'], opus: ['-c:a', 'libopus', '-b:a', '40k', '-f', 'ogg'], aac: ['-c:a', 'aac', '-b:a', '80k', '-f', 'adts'], flac: ['-c:a', 'flac', '-f', 'flac'] }

/** A paragraph for each block of lines, so pauses fall where they would in a book. */
export const textDocument = (text: string): AudreDocument => buildDocument({ title: 'Speech', language: 'en', sections: [{ title: 'Speech', blocks: text.split(/\n[^\S\n]*\n+/).map(t => ({ kind: 'paragraph' as const, text: t.replace(/\s+/g, ' ').trim() })).filter(b => b.text) }] })

/**
 * Waits for the first part, so a problem can still be answered as one. After that, sound is sent as
 * it is made. `stop` is told when the listener leaves.
 */
export async function soundStream(parts: AsyncIterable<Float32Array>, sampleRate: number, format: SoundFormat, stop: () => void): Promise<ReadableStream<Uint8Array> | Uint8Array> {
  const pcm = (s: Float32Array) => { const w = encodeWav(s, sampleRate); return Buffer.from(w.buffer, w.byteOffset + 44, s.length * 2) }
  // A WAV file starts with its length, so it is only sent whole.
  if (format === 'wav') { const all: Float32Array[] = []; for await (const p of parts) all.push(p); const out = new Float32Array(all.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of all) { out.set(p, at); at += p.length } return encodeWav(out, sampleRate) }
  const it = parts[Symbol.asyncIterator](), first = await it.next()
  const rest = async function* () { for (let n = first; !n.done; n = await it.next()) yield pcm(n.value) }
  if (format === 'pcm') { const chunks = rest(); return new ReadableStream({ async pull(c) { const n = await chunks.next(); if (n.done) c.close(); else c.enqueue(new Uint8Array(n.value)) }, cancel: stop }) }
  const child = spawn(findFfmpeg()!, ['-hide_banner', '-loglevel', 'error', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1', '-i', 'pipe:0', ...ENCODERS[format]!, 'pipe:1'], { stdio: ['pipe', 'pipe', 'ignore'] })
  let broken: unknown; const ended = new Promise<number | null>(r => { child.once('close', r); child.once('error', e => { broken = e; r(1) }) })
  child.stdin.on('error', () => {}); let open = true
  void (async () => { try { for await (const chunk of rest()) { if (child.exitCode !== null || child.killed) break; if (!child.stdin.write(chunk)) await Promise.race([once(child.stdin, 'drain'), ended]) } child.stdin.end() } catch (e) { broken = e; child.kill('SIGKILL') } })()
  return new ReadableStream({
    start(c) {
      child.stdout.on('data', (d: Buffer) => { if (!open) return; c.enqueue(new Uint8Array(d)); if ((c.desiredSize ?? 0) <= 0) child.stdout.pause() })
      void ended.then(code => { if (!open) return; open = false; if (code === 0 && !broken) c.close(); else c.error(broken ?? new Error('FFmpeg could not make the sound.')) })
    },
    pull() { child.stdout.resume() }, cancel() { open = false; child.kill('SIGKILL'); stop() },
  })
}

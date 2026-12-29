// SPDX-License-Identifier: AGPL-3.0-only
/** 16-bit mono WAV, optionally with the time of every word. Also runs in the browser. */
import { SpeechError } from './error.ts'

/** Seconds into the audio. `word` counts the words of the spoken text, separated by spaces, from 0. */
export interface WordTime { word: number; start: number; end: number }
export const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean)

/** Word times travel in a chunk of their own after the sound. Players skip chunks they do not know. */
const WORDS = 'aWrd'
export function encodeWav(samples: Float32Array, sampleRate: number, words: WordTime[] = []): Uint8Array {
  const sound = 44 + samples.length * 2, extra = words.length ? 8 + words.length * 12 : 0, out = new Uint8Array(sound + extra), view = new DataView(out.buffer)
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  ascii(0, 'RIFF'); view.setUint32(4, out.length - 8, true); ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true)
  if (extra) { ascii(sound, WORDS); view.setUint32(sound + 4, words.length * 12, true); words.forEach((w, i) => [w.word, w.start * 1000, w.end * 1000].forEach((n, j) => view.setUint32(sound + 8 + i * 12 + j * 4, Math.round(n), true))) }
  return out
}

/** The same times as text, for sound in a format without room for them. */
export const wordHeader = (words: WordTime[] = []): string => words.map(w => [w.word, Math.round(w.start * 1000), Math.round(w.end * 1000)].join(',')).join(';')
export const readWordHeader = (text: string | null): WordTime[] => (text ?? '').split(';').filter(Boolean).map(w => { const [word = 0, start = 0, end = 0] = w.split(',').map(Number); return { word, start: start / 1000, end: end / 1000 } })

function* chunks(data: Uint8Array): Generator<{ id: string; at: number; size: number; view: DataView }> {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength), tag = (at: number) => String.fromCharCode(...data.subarray(at, at + 4))
  if (data.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') return
  for (let at = 12; at + 8 <= data.length;) { const size = view.getUint32(at + 4, true); yield { id: tag(at), at: at + 8, size: Math.min(size, data.length - at - 8), view }; at += 8 + size + size % 2 }
}
/** The word times in a WAV file, or none. */
export function wordTimes(data: Uint8Array): WordTime[] {
  for (const { id, at, size, view } of chunks(data)) if (id === WORDS) return Array.from({ length: Math.floor(size / 12) }, (_, i) => ({ word: view.getUint32(at + i * 12, true), start: view.getUint32(at + i * 12 + 4, true) / 1000, end: view.getUint32(at + i * 12 + 8, true) / 1000 }))
  return []
}

/** Reads 16-bit PCM WAV, mixing down to mono. */
export function decodeWav(data: Uint8Array): { samples: Float32Array; sampleRate: number; words?: WordTime[] } {
  let channels = 0, sampleRate = 0, bits = 0, known = false
  for (const { id, at, size, view } of chunks(data)) {
    known = true
    if (id === 'fmt ' && size >= 16) { channels = view.getUint16(at + 2, true); sampleRate = view.getUint32(at + 4, true); bits = view.getUint16(at + 14, true) }
    else if (id === 'data') {
      // A false rate would ask for gigabytes of silence between sentences.
      if (bits !== 16 || !channels || channels > 8 || sampleRate < 8000 || sampleRate > 192_000) throw new SpeechError('provider_failed', 'Expected 16-bit PCM WAV audio.')
      // Streaming servers write a placeholder size, so the real length counts.
      const samples = new Float32Array(Math.floor(size / 2 / channels))
      for (let i = 0; i < samples.length; i++) { let sum = 0; for (let c = 0; c < channels; c++) sum += view.getInt16(at + (i * channels + c) * 2, true); samples[i] = sum / channels / 32768 }
      const words = wordTimes(data); return { samples, sampleRate, ...(words.length ? { words } : {}) }
    }
  }
  throw new SpeechError('provider_failed', known ? 'This WAV file has no audio.' : 'Not a WAV file.')
}

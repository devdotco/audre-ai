// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vitest'
import { encodeWav, packWav, unpackWav } from '../src/index.ts'

const make = (n: number, at: (i: number) => number, words = 0) => encodeWav(Float32Array.from({ length: n }, (_, i) => at(i)), 24_000, Array.from({ length: words }, (_, i) => ({ word: i, start: i, end: i + .5 })))
let seed = 7; const noise = () => (seed = seed * 1103515245 + 12345 & 0x7fffffff) / 0x3fffffff - 1
const voice = (i: number) => .4 * Math.sin(i / 19) * Math.sin(i / 2400) + .1 * Math.sin(i / 5) + .002 * noise()

it('gives back every byte, for sound of any kind and length', () => {
  for (const n of [0, 1, 2, 3, 4, 5, 255, 256, 257, 24_001]) for (const at of [voice, noise, () => 0, () => 1, () => -1, (i: number) => i % 2 ? 1 : -1, (i: number) => i % 700 ? 0 : 1]) for (const words of [0, 3]) { const wav = make(n, at, words); expect(Buffer.from(unpackWav(packWav(wav))!).equals(Buffer.from(wav)), `${n} ${words}`).toBe(true) }
})
it('takes much less room for a voice, almost none for silence, and never more', () => {
  const v = make(48_000, voice, 9); expect(packWav(v).length).toBeLessThan(v.length * .6); expect(packWav(make(48_000, () => 0)).length).toBeLessThan(6500); const loud = make(48_000, noise); expect(packWav(loud).length).toBeLessThanOrEqual(loud.length)
})
it('leaves other files alone, and notices a damaged one', () => {
  for (const other of ['', 'RIFF', 'not a sound at all, but longer than the start of one would be']) { const b = new TextEncoder().encode(other); expect(packWav(b)).toBe(b); expect(unpackWav(b)).toBe(b) }
  const wav = make(9000, voice, 2), packed = packWav(wav); expect(unpackWav(wav)).toBe(wav)
  for (const cut of [4, 20, 60, 500, packed.length - 5]) expect(unpackWav(packed.slice(0, cut)), String(cut)).toBeUndefined()
  // A length of billions in a small file is refused before any memory is taken for it.
  for (const field of [4, 8]) { const bad = packed.slice(); new DataView(bad.buffer).setUint32(field, 0xfffffff0, true); expect(unpackWav(bad)).toBeUndefined() }
  // Whatever else is broken, it must not throw or run on.
  for (let i = 0; i < 300; i++) { const bad = packed.slice(); bad[56 + i * 7] = bad[56 + i * 7]! ^ 255; const got = unpackWav(bad); expect(!got || got.length === wav.length).toBe(true) }
})

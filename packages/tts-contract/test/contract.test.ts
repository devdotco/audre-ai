// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { cacheKey, decodeWav, encodeWav, ProviderRegistry, wordTimes, type CacheKeyInput, readWordHeader, wordHeader } from '../src/index.ts'

const base: CacheKeyInput = { tenant: 'a', provider: 'p', engineVersion: '1', voice: 'v', locale: 'en-US', rate: 1, normalizerVersion: 1, text: 'hi' }
test('every field changes the cache key', () => {
  const changes: Partial<CacheKeyInput>[] = [{ tenant: 'b' }, { provider: 'q' }, { engineVersion: '2' }, { voice: 'w' }, { locale: 'en-GB' }, { rate: 1.1 }, { normalizerVersion: 2 }, { text: 'hi ' }]
  expect(new Set([base, ...changes.map(c => ({ ...base, ...c }))].map(cacheKey)).size).toBe(changes.length + 1)
  expect(cacheKey({ ...base })).toBe(cacheKey(base))
})
test('wav round trip and clipping', () => {
  const { samples, sampleRate } = decodeWav(encodeWav(new Float32Array([0, 0.5, -0.5, 2, -2]), 24000))
  expect(sampleRate).toBe(24000)
  ;[0, 0.5, -0.5, 1, -1].forEach((v, i) => expect(samples[i]).toBeCloseTo(v, 3))
  expect(() => decodeWav(new Uint8Array(60))).toThrow('Not a WAV')
})
test('unknown providers are an error, not a substitution', () => expect(() => new ProviderRegistry().get('x')).toThrow('not available'))

test('word times travel inside the WAV, and other files have none', () => {
  const words = [{ word: 0, start: 0.04, end: 0.5 }, { word: 2, start: 0.52, end: 1 }], wav = encodeWav(new Float32Array(24001).fill(0.1), 24000, words)
  expect(new DataView(wav.buffer).getUint32(4, true)).toBe(wav.length - 8); expect(wordTimes(wav)).toEqual(words); expect(decodeWav(wav)).toMatchObject({ sampleRate: 24000, words }); expect(decodeWav(wav).samples).toHaveLength(24001)
  expect(decodeWav(encodeWav(new Float32Array(9), 24000))).not.toHaveProperty('words'); for (const bad of [new Uint8Array(0), new Uint8Array(99), wav.slice(0, wav.length - 13)]) expect(wordTimes(bad).length).toBeLessThan(2)
})

test('word times survive the trip through a header', () => {
  const words = [{ word: 0, start: 0.05, end: 0.312 }, { word: 2, start: 0.4, end: 1 }]; expect(readWordHeader(wordHeader(words))).toEqual(words); expect(wordHeader()).toBe(''); expect(readWordHeader(null)).toEqual([])
})

test('a false sample rate or number of channels is refused', () => {
  for (const [at, wrong] of [[24, 300_000_000], [24, 1], [22, 999]] as const) { const wav = encodeWav(new Float32Array(100), 24000), view = new DataView(wav.buffer); if (at === 24) view.setUint32(at, wrong, true); else view.setUint16(at, wrong, true); expect(() => decodeWav(wav)).toThrow() }
})

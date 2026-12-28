// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { cacheKey, decodeWav, encodeWav, ProviderRegistry, type CacheKeyInput } from '../src/index.ts'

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

// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from 'node:fs'
import { mkdtemp, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { ALL_VOICES, BLENDS, filesFor, KokoroProvider, ModelStore, splitPhonemes, toPhonemes, VOICES } from '../src/index.ts'
import { phonemes } from '../src/phonemes.ts'

const MODELS = process.env.AUDRE_TEST_MODELS ?? join(import.meta.dirname, '../../../.data/models/kokoro-v1.0')
const haveModel = existsSync(join(MODELS, 'model_quantized.onnx'))
afterEach(() => vi.unstubAllGlobals())

test('punctuation survives and symbols match the training set', async () => {
  const p = await toPhonemes('Hello, world! Is it late? "Yes" — it is.', 'en-US')
  expect(p).toBe('həlˈO, wˈɜɹld! ɪz ɪt lˈAt? "jˈɛs" — ɪT ˈɪz.')
  expect(await toPhonemes('Go now', 'en-GB')).toContain('Q')
})
test('every phoneme knows its word, even when eSpeak joins or spreads words', async () => {
  const text = 'It cost $5.20 in 1999, of the 21 I saw.', p = await phonemes(text, 'en-US'), of = (n: number) => [...p.text].filter((_, i) => p.words[i] === n).join('').trim()
  expect(p.words).toHaveLength(p.text.length); expect([of(1), of(5), of(6), of(7), of(9)]).toEqual(['kˈɔst', 'ʌv', 'ðə', 'twˈɛnti wˈʌn', 'sˈɔ.'])
})
test('long phoneme runs split without loss', () => {
  const long = [...'abc de, fgh. '.repeat(200)]
  const parts = splitPhonemes(long, 508)
  expect(parts.flat()).toEqual(long)
  expect(parts.every(p => p.length <= 508)).toBe(true)
})
test('28 English voices with unique hashes', () => {
  expect(VOICES).toHaveLength(28)
  expect(new Set(VOICES.map(v => v.sha256)).size).toBe(28)
  expect(filesFor('standard')).toHaveLength(30)
})
test('Audre is offered first, and is made from voices already downloaded', () => {
  expect(ALL_VOICES[0]).toMatchObject({ id: 'audre', name: 'Audre' }); expect(ALL_VOICES).toHaveLength(29)
  for (const b of BLENDS) {
    expect(Object.values(b.from).reduce((n, w) => n + w, 0)).toBeCloseTo(1)
    for (const id of Object.keys(b.from)) expect(VOICES.some(v => v.id === id), id).toBe(true)
  }
})
test('a tampered download is discarded', async () => {
  const server = createServer((_, res) => res.end('evil')).listen(0, '127.0.0.1')
  await new Promise(r => server.once('listening', r))
  const root = await mkdtemp(join(tmpdir(), 'audre-model-'))
  const store = new ModelStore(root, `http://127.0.0.1:${(server.address() as { port: number }).port}`)
  await expect(store.install('standard')).rejects.toThrow('checksum')
  server.close()
  expect(await store.installed('standard')).toBe(false)
  expect((await readdir(root, { recursive: true })).filter(f => /\.(bin|json|onnx|partial)$/.test(f))).toEqual([])
})
test('missing model says so', async () => {
  const provider = new KokoroProvider(new ModelStore('/nonexistent'))
  await expect(provider.synthesize({ text: 'Hi', voice: 'af_heart', locale: 'en-US', rate: 1 })).rejects.toMatchObject({ code: 'not_ready' })
})

describe.skipIf(!haveModel)('real model, network blocked', () => {
  test('speaks, scales with rate, and never touches the network', async () => {
    vi.stubGlobal('fetch', () => { throw new Error('network blocked') })
    const provider = new KokoroProvider(new ModelStore(MODELS))
    // Only the test voices need to be present for this check.
    vi.spyOn(provider, 'health').mockResolvedValue({ ready: true })
    const ask = { text: 'We are met on a great battle-field of that war.', voice: 'af_heart', locale: 'en-US' }
    const normal = await provider.synthesize({ ...ask, rate: 1 }), fast = await provider.synthesize({ ...ask, rate: 1.5 })
    expect(normal.samples.length / 24000).toBeGreaterThan(1.5)
    expect(fast.samples.length).toBeLessThan(normal.samples.length * 0.85)
    expect(normal.samples.every(Number.isFinite)).toBe(true)
    const audre = await provider.synthesize({ ...ask, voice: 'audre', rate: 1 })
    expect(audre.samples.length / 24000).toBeGreaterThan(1.5); expect(audre.samples.every(Number.isFinite)).toBe(true)
    expect(audre.samples.length === normal.samples.length && audre.samples.every((x, i) => x === normal.samples[i])).toBe(false)
    for (const { words, samples } of [normal, fast]) { expect(words!.map(w => w.word)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]); expect(words!.every((w, i) => w.end > w.start && w.start >= (words![i - 1]?.end ?? 0.1) - 1e-9 && w.end * 24000 < samples.length)).toBe(true) }
    await expect(provider.synthesize({ ...ask, voice: 'nope', rate: 1 })).rejects.toMatchObject({ code: 'unknown_voice' })
    await expect(provider.synthesize({ ...ask, rate: 1, signal: AbortSignal.abort() })).rejects.toMatchObject({ code: 'cancelled' })
    await provider.unload()
  }, 60_000)
})

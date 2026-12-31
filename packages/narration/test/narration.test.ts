// SPDX-License-Identifier: AGPL-3.0-only
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { listSentences, type RawBlock } from '@audre/document-format'
import { Library } from '@audre/library'
import { decodeWav, ProviderRegistry, type SpeechProvider, type SynthesizeRequest } from '@audre/tts-contract'
import { Exporter, exportFile, findFfmpeg, Narrator, safeName, smallSpeech, tidy, combine, trim } from '../src/index.ts'

class Tone implements SpeechProvider {
  calls: string[] = []; active = 0; peak = 0; delay = 5; fail: string | undefined
  readonly info
  constructor(id = 'tone', local = true) { this.info = { id, name: 'Tone', local, timestamps: 'none' as const, streaming: false, maxInputCharacters: 50, license: 'test' } }
  engineVersion() { return '1' }
  async health() { return { ready: true } }
  async voices() { return [] }
  async synthesize({ text, signal }: SynthesizeRequest) {
    this.calls.push(text); this.peak = Math.max(this.peak, ++this.active)
    await new Promise(r => setTimeout(r, this.delay)); this.active--
    if (signal?.aborted) throw new Error('aborted'); if (text === this.fail) throw new Error('boom')
    return { samples: Float32Array.from({ length: text.length * 1200 }, (_, i) => Math.sin(i / 8) * 0.3), sampleRate: 24000, engine: '1', characters: text.length, generationMs: 1 }
  }
}
const setup = (blocks: string[][] = [['One. Two.'], ['Three.']], provider = new Tone(), extra: RawBlock[] = []) => {
  const library = new Library(mkdtempSync(join(tmpdir(), 'audre-nar-')))
  const { id } = library.add({ title: 'T: a/b; c=d', author: 'W', sections: blocks.map((b, i) => ({ title: `Ch ${i + 1}`, blocks: [...b.map(text => ({ kind: 'paragraph' as const, text })), ...extra] })) }, { name: 'x', file: new Uint8Array([1]) }).summary
  const document = library.content(id)!, narrator = new Narrator(library, new ProviderRegistry().register(provider))
  return { library, id, document, provider, narrator, sentences: listSentences(document), voice: { provider: provider.info.id, voice: 'v', rate: 1 } }
}

describe('narrator', () => {
  test('caches, shares identical work, and runs one at a time', async () => {
    const { narrator, id, document, sentences, voice, provider } = setup()
    const all = await Promise.all([0, 0, 1, 2].map(i => narrator.sentence(id, document, sentences[i]!, voice)))
    expect(provider.calls).toEqual(['One.', 'Two.', 'Three.']); expect(provider.peak).toBe(1)
    expect(await narrator.sentence(id, document, sentences[0]!, voice)).toMatchObject({ cached: true })
    expect(all[0]!.samples).toEqual(all[1]!.samples)
    await narrator.sentence(id, document, sentences[0]!, { ...voice, rate: 1.2 }); expect(provider.calls).toHaveLength(4)
  })
  test('playback goes ahead of background work, and abandoned work is dropped', async () => {
    const { narrator, id, document, sentences, voice, provider } = setup([['A a. B b. C c. D d.']])
    provider.delay = 20
    const stop = new AbortController()
    const first = narrator.sentence(id, document, sentences[0]!, voice, { priority: 'background' })
    const second = narrator.sentence(id, document, sentences[1]!, voice, { priority: 'background' })
    const dropped = narrator.sentence(id, document, sentences[2]!, voice, { signal: stop.signal })
    const urgent = narrator.sentence(id, document, sentences[3]!, voice)
    stop.abort()
    await expect(dropped).rejects.toMatchObject({ code: 'cancelled' }); await Promise.all([first, second, urgent])
    expect(provider.calls).toEqual(['A a.', 'D d.', 'B b.'])
    await expect(narrator.sentence(id, document, sentences[2]!, voice)).resolves.toBeTruthy()
  })
  test('an error reaches the caller and does not block the queue or get cached', async () => {
    const { narrator, id, document, sentences, voice, provider } = setup()
    provider.fail = 'One.'
    await expect(narrator.sentence(id, document, sentences[0]!, voice)).rejects.toThrow('boom')
    await narrator.sentence(id, document, sentences[1]!, voice); provider.fail = undefined
    await narrator.sentence(id, document, sentences[0]!, voice); expect(provider.calls).toEqual(['One.', 'Two.', 'One.'])
  })
  test('asking again right after cancelling works, even while the old work is still stopping', async () => {
    const { narrator, id, document, sentences, voice, provider } = setup(); provider.delay = 40
    const stop = new AbortController(), first = narrator.sentence(id, document, sentences[0]!, voice, { signal: stop.signal })
    await new Promise(r => setTimeout(r, 10)); stop.abort()
    await expect(first).rejects.toMatchObject({ code: 'cancelled' })
    await expect(narrator.sentence(id, document, sentences[0]!, voice)).resolves.toBeTruthy()
  })
  test('long sentences reach the engine whole, in pieces', async () => {
    const long = `${'word '.repeat(40)}end.`, { narrator, id, document, sentences, voice, provider } = setup([[long]])
    await narrator.sentence(id, document, sentences[0]!, voice); expect(provider.calls.join('')).toBe(long); expect(provider.calls.length).toBeGreaterThan(3)
  })
  test('tables and code follow the settings', async () => {
    const { narrator, id, document, sentences, voice, library } = setup([['Hi.']], new Tone(), [{ kind: 'table', text: 'a | b' }, { kind: 'code', text: 'x = 1' }])
    expect(await Promise.all(sentences.map(s => narrator.sentence(id, document, s, voice).then(Boolean)))).toEqual([true, false, false])
    library.saveSettings({ readTables: true, readCode: true }); expect(await narrator.sentence(id, document, sentences[1]!, voice)).toBeTruthy()
  })
  test('a small table is read without being asked for', async () => {
    const { narrator, id, document, sentences, voice } = setup([['Hi.']], new Tone(), [{ kind: 'table', text: 'Status | Limit\nSingle | $200', header: true, brief: true }])
    expect(await Promise.all(sentences.map(s => narrator.sentence(id, document, s, voice).then(Boolean)))).toEqual([true, true, true])
  })
  test('footnotes follow the settings', async () => {
    const { narrator, id, document, sentences, voice, library } = setup([['Hi.']], new Tone(), [{ kind: 'note', text: '1 By Ada.' }]), last = sentences.at(-1)!
    expect(await narrator.sentence(id, document, last, voice)).toBeNull(); library.saveSettings({ skipNotes: false }); expect(await narrator.sentence(id, document, last, voice)).toBeTruthy()
  })
  test('formulas follow the settings', async () => {
    const { narrator, id, document, sentences, voice, library } = setup([['Hi.']], new Tone(), [{ kind: 'formula', text: 'a = b²' }]), last = sentences.at(-1)!
    expect(await narrator.sentence(id, document, last, voice)).toBeNull(); library.saveSettings({ skipFormulas: false }); expect(await narrator.sentence(id, document, last, voice)).toBeTruthy()
  })
  test('lists of references follow the settings', async () => {
    const works = ['[1] A. Lamp. 1999.', '[2] B. Wick. 2004.', '[3] C. Flame. 2011.'].map(text => ({ kind: 'paragraph' as const, text })), { narrator, id, document, sentences, voice, library } = setup([['Hi.']], new Tone(), [{ kind: 'heading', text: 'References', level: 1 }, ...works])
    const read = () => Promise.all(sentences.filter(s => s.endsBlock).map(s => narrator.sentence(id, document, s, voice).then(Boolean)))
    expect(await read()).toEqual([true, true, false, false, false]); library.saveSettings({ skipReferences: false }); expect(await read()).toEqual([true, true, true, true, true])
  })
  test('remote voices need consent, and stop at the limit without a second charge', async () => {
    const { narrator, id, document, sentences, voice, library, provider } = setup([['One. Two.']], new Tone('custom-a', false))
    await expect(narrator.sentence(id, document, sentences[0]!, voice)).rejects.toThrow('has not been allowed'); expect(provider.calls).toEqual([])
    library.saveSettings({ remoteProviders: [{ id: 'custom-a', name: 'Tone', baseUrl: 'https://x.example', model: 'm', voices: ['v'], monthlyCharacterLimit: 5, consentedAt: new Date().toISOString() }] })
    await Promise.all([1, 2, 3].map(() => narrator.sentence(id, document, sentences[0]!, voice)))
    await narrator.sentence(id, document, sentences[0]!, voice); expect(library.usage('custom-a')).toBe(4)
    await expect(narrator.sentence(id, document, sentences[1]!, voice)).rejects.toThrow('monthly limit'); expect(provider.calls).toEqual(['One.'])
  })
})

test('edges are quiet and silence is trimmed', () => {
  const s = new Float32Array(48000); s.fill(0.5, 20000, 30000)
  const out = tidy(s, 24000); expect(out.length).toBe(10000 + 2 * 960); expect([out[0], Math.abs(out.at(-1)!)]).toEqual([0, 0]); expect(tidy(new Float32Array(9000), 24000).length).toBe(960)
})
test('file names', () => { expect(safeName('../a/b:c\u0000')).toBe('a b c'); expect(safeName('...')).toBe('Audiobook') })

describe('exports', () => {
  test('wav has every sentence once, in order, with exact timings', async () => {
    const { library, narrator, id, voice, provider } = setup(), exporter = new Exporter(library, narrator)
    const job = exporter.add(id, { ...voice, format: 'wav' }); await exporter.idle()
    const done = library.export(job.id)!; expect(done).toMatchObject({ status: 'done', done: 3, total: 3, file: 'T a b; c=d.wav' })
    const { samples } = decodeWav(readFileSync(exportFile(library, done))), timings = JSON.parse(readFileSync(exportFile(library, done, 'timings.json'), 'utf8'))
    expect(samples.length / 24000).toBeCloseTo(timings.durationSeconds, 3)
    expect(timings.sentences.map((s: { text: string }) => s.text)).toEqual(['One.', 'Two.', 'Three.']); expect(provider.calls).toHaveLength(3)
    library.removeExport(job.id); expect(existsSync(exportFile(library, done))).toBe(false)
  })
  test('chapter selection, failure, retry, and resume without repeating work', async () => {
    const { library, narrator, id, voice, provider } = setup(), exporter = new Exporter(library, narrator)
    provider.fail = 'Two.'
    const job = exporter.add(id, { ...voice, format: 'wav' }); await exporter.idle(); expect(library.export(job.id)).toMatchObject({ status: 'failed', error: 'boom' })
    provider.fail = undefined; library.updateExport(job.id, { status: 'running' })
    const later = new Exporter(library, narrator); later.resume(); await later.idle()
    expect(library.export(job.id)!.status).toBe('done'); expect(provider.calls).toEqual(['One.', 'Two.', 'Two.', 'Three.'])
    const one = later.add(id, { ...voice, format: 'wav', sections: [1] }); await later.idle(); expect(library.export(one.id)!.total).toBe(1)
  })
  test('a tiny cache limit never makes an export pay for a sentence twice', async () => {
    const { library, narrator, id, voice, provider } = setup([[Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is long enough here.`).join(' ')]]), exporter = new Exporter(library, narrator)
    library.saveSettings({ audioCacheMegabytes: 100 }); library.settings = () => ({ ...Library.prototype.settings.call(library), audioCacheMegabytes: 0.1 })
    provider.delay = 0; exporter.add(id, { ...voice, format: 'wav' }); await exporter.idle(); expect(provider.calls).toHaveLength(60)
  })
  test('cancel and close', async () => {
    const { library, narrator, id, voice, provider } = setup(), exporter = new Exporter(library, narrator); provider.delay = 30
    const a = exporter.add(id, { ...voice, format: 'wav' }); await new Promise(r => setTimeout(r, 10)); exporter.cancel(a.id); await exporter.idle(); expect(library.export(a.id)!.status).toBe('cancelled')
    const b = exporter.add(id, { ...voice, format: 'wav' }); await new Promise(r => setTimeout(r, 10)); await exporter.close(); expect(library.export(b.id)!.status).toBe('running')
  })
  test.skipIf(!findFfmpeg()).each(['m4b', 'mp3', 'opus'] as const)('%s keeps chapters, tags and length', async format => {
    const { library, narrator, id, voice } = setup(), exporter = new Exporter(library, narrator)
    const job = exporter.add(id, { ...voice, format }); await exporter.idle(); const done = library.export(job.id)!; expect(done.error).toBeNull()
    const file = exportFile(library, done), info = spawnSync(findFfmpeg()!, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr
    expect(info).toMatch(/title\s*: T: a\/b; c=d/i); expect(info).toMatch(/artist\s*: W/i); if (format !== 'opus') { expect(info).toContain('Ch 1'); expect(info).toContain('Ch 2') }
    const pcm = execFileSync(findFfmpeg()!, ['-loglevel', 'error', '-i', file, '-f', 's16le', '-ac', '1', '-ar', '24000', '-'], { maxBuffer: 1e8 })
    const expected = JSON.parse(readFileSync(exportFile(library, done, 'timings.json'), 'utf8')).durationSeconds
    expect(Math.abs(pcm.length / 48000 - expected)).toBeLessThan(0.15)
    let peak = 0; for (let i = 0; i < pcm.length; i += 2) peak = Math.max(peak, Math.abs(pcm.readInt16LE(i))); expect(peak).toBeLessThan(32000)
  })
})

test('word times follow the trimmed sound and the joined parts, or are left out', () => {
  const sound = new Float32Array(24000); sound.fill(0.5, 12000, 18000); const one = trim('a b', sound, 24000, [{ word: 0, start: 0.5, end: 0.6 }, { word: 1, start: 0.6, end: 0.75 }])
  expect(one.words!.map(w => [w.word, +w.start.toFixed(2), +w.end.toFixed(2)])).toEqual([[0, 0.04, 0.14], [1, 0.14, 0.29]])
  const both = combine('a b c', [one, { text: 'c', samples: new Float32Array(2400), words: [{ word: 0, start: 0, end: 0.1 }] }], 24000), length = one.samples.length / 24000; expect(both.words!.at(-1)).toEqual({ word: 2, start: length, end: length + 0.1 })
  expect(combine('a b c', [one, { text: 'c', samples: new Float32Array(9) }], 24000)).not.toHaveProperty('words'); expect(combine('a b c d', [one], 24000)).not.toHaveProperty('words')
})

test('in a small MP3 the word times follow the sound, and the pause makes up for the silence MP3 adds', async () => {
  const rate = 24_000, samples = new Float32Array(rate * 2).fill(0); for (let i = 0; i < 2400; i++) samples[rate + i] = Math.sin(i * 0.25) * 0.8
  const { sound, words } = await smallSpeech(samples, 0.4, rate, [{ word: 0, start: 1, end: 1.1 }]), [, start] = words.split(',').map(Number)
  // What a player hears, as plain samples.
  const { stdout } = spawnSync(findFfmpeg()!, ['-loglevel', 'error', '-i', 'pipe:0', '-f', 's16le', '-ar', String(rate), 'pipe:1'], { input: sound, maxBuffer: 1e7 }), heard = new Int16Array(stdout.buffer, stdout.byteOffset, stdout.length / 2)
  expect(Math.abs(heard.findIndex(s => Math.abs(s) > 8000) / rate * 1000 - start!)).toBeLessThan(5); expect(Math.abs(heard.length / rate - 2.4)).toBeLessThan(0.04); expect(sound.length).toBeLessThan(20_000)
})

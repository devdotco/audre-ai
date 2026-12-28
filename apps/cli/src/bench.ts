// SPDX-License-Identifier: AGPL-3.0-only
import { KokoroProvider, type ModelStore, type Variant } from '@audre/kokoro'

/** Public domain: Lincoln, 1863; Carroll, 1865; Austen, 1813; Melville, 1851. Lengths are mixed on purpose. */
const TEXT = [
  'We are met on a great battle-field of that war.',
  'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
  'Call me Ishmael.',
  'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading.',
  'Four score and seven years ago our fathers brought forth on this continent, a new nation, conceived in Liberty, and dedicated to the proposition that all men are created equal.',
  'It is altogether fitting and proper that we should do this.',
]
export interface BenchOptions { variant: Variant; threads?: number; concurrency: number[]; json: boolean; machine: string }
const percentile = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)]!

/**
 * Each simulated listener asks for one sentence, as when pressing play. The
 * engine makes one at a time, so waiting time is what grows with listeners.
 */
export async function bench(models: ModelStore, { variant, threads, concurrency, json, machine }: BenchOptions): Promise<void> {
  const engine = new KokoroProvider(models, { variant, ...(threads ? { threads } : {}) })
  let start = performance.now()
  await engine.synthesize({ text: 'Ready.', voice: 'af_heart', locale: 'en', rate: 1 })
  const coldMs = performance.now() - start, rows: Record<string, number>[] = []
  for (const listeners of concurrency) {
    const waits: number[] = []; let audio = 0, characters = 0, errors = 0, line = Promise.resolve()
    const count = Math.max(listeners, TEXT.length); start = performance.now()
    for (let i = 0; i < count; i++) {
      const arrived = listeners === 1 ? undefined : performance.now()
      line = line.then(async () => {
        const from = arrived ?? performance.now(), text = TEXT[i % TEXT.length]!
        try { const r = await engine.synthesize({ text, voice: 'af_heart', locale: 'en', rate: 1 }); audio += r.samples.length / r.sampleRate; characters += text.length; waits.push(performance.now() - from) } catch { errors++ }
      })
    }
    await line
    const seconds = (performance.now() - start) / 1000; waits.sort((a, b) => a - b)
    rows.push({ listeners, realTimeFactor: +(seconds / audio).toFixed(3), firstAudioP50Ms: Math.round(percentile(waits, 0.5)), firstAudioP95Ms: Math.round(percentile(waits, 0.95)), charactersPerSecond: Math.round(characters / seconds), charactersPerAudioHour: Math.round(characters / audio * 3600), errors })
  }
  const report = { machine, node: process.version, engine: engine.engineVersion(), threads: threads ?? 'default', coldStartMs: Math.round(coldMs), peakMemoryMB: Math.round(process.resourceUsage().maxRSS / 1024), rows }
  if (json) console.log(JSON.stringify(report, null, 2)); else { console.log(`${machine}\n${report.engine}, ${report.threads} threads\nCold start ${report.coldStartMs} ms, peak memory ${report.peakMemoryMB} MB`); console.table(rows) }
  await engine.unload()
}

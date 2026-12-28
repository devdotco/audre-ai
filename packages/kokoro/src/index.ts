// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import * as ort from 'onnxruntime-node'
import { SpeechError, type ProviderHealth, type SpeechProvider, type SynthesizeRequest, type SynthesizeResult, type VoiceInfo } from '@audre/tts-contract'
import { REVISION, VARIANTS, type ModelStore, type Variant } from './models.ts'
import { toPhonemes } from './phonemes.ts'
import { BLENDS, VOICES } from './voices.ts'

export * from './models.ts'
export { BLENDS, VOICES, toPhonemes }
/** Everything a person can choose, with Audre's own voice first. */
export const ALL_VOICES: VoiceInfo[] = [...BLENDS.map(({ from: _, ...voice }) => voice), ...VOICES.map(({ sha256: _, ...voice }) => voice)]

const SAMPLE_RATE = 24000
const MAX_TOKENS = 508
/** Bump when phonemes or audio handling change what a sentence sounds like. */
const PIPELINE = 1

export class KokoroProvider implements SpeechProvider {
  readonly info = {
    id: 'kokoro-local', name: 'Kokoro on this device', local: true, timestamps: 'none' as const,
    streaming: false, maxInputCharacters: 1200, license: 'Apache-2.0 (weights)',
  }
  readonly #store: ModelStore
  readonly #threads: number
  #variant: Variant
  #session: Promise<{ session: ort.InferenceSession; vocab: Record<string, number> }> | undefined
  readonly #voices = new Map<string, Float32Array>()

  constructor(store: ModelStore, options: { variant?: Variant; threads?: number } = {}) {
    this.#store = store
    this.#variant = options.variant ?? 'standard'
    // Four threads matched six in the benchmark, and leaves cores for the reader.
    this.#threads = options.threads ?? Math.max(1, Math.min(4, availableParallelism() - 1))
  }

  get variant(): Variant { return this.#variant }
  async use(variant: Variant): Promise<void> { if (variant !== this.#variant) { await this.unload(); this.#variant = variant } }
  engineVersion(): string { return `kokoro-82m-v1.0/${REVISION.slice(0, 8)}/${this.#variant}/p${PIPELINE}` }

  async health(): Promise<ProviderHealth> {
    return await this.#store.installed(this.#variant) ? { ready: true } : { ready: false, detail: 'The voice model is not downloaded yet.' }
  }
  async voices(): Promise<VoiceInfo[]> { return ALL_VOICES }

  async unload(): Promise<void> {
    const loaded = this.#session
    this.#session = undefined
    await (await loaded?.catch(() => undefined))?.session.release()
  }

  #load() {
    return this.#session ??= (async () => {
      if (!(await this.health()).ready) throw new SpeechError('not_ready', 'The voice model is not downloaded yet.')
      const vocab = JSON.parse(await readFile(this.#store.path('tokenizer.json'), 'utf8')).model.vocab as Record<string, number>
      const session = await ort.InferenceSession.create(this.#store.path(VARIANTS[this.#variant].file.path), {
        intraOpNumThreads: this.#threads, interOpNumThreads: 1, logSeverityLevel: 3,
      })
      return { session, vocab }
    })().catch(error => { this.#session = undefined; throw error })
  }

  async #style(voice: string): Promise<Float32Array> {
    let style = this.#voices.get(voice)
    if (!style) {
      const blend = BLENDS.find(b => b.id === voice)
      if (blend) {
        const parts = await Promise.all(Object.entries(blend.from).map(async ([id, weight]) => ({ style: await this.#style(id), weight })))
        style = Float32Array.from(parts[0]!.style, (_, i) => parts.reduce((n, p) => n + p.style[i]! * p.weight, 0))
        this.#voices.set(voice, style)
        return style
      }
      const data = await readFile(this.#store.path(`voices/${voice}.bin`))
      style = new Float32Array(new Uint8Array(data).buffer)
      this.#voices.set(voice, style)
    }
    return style
  }

  async synthesize({ text, voice, rate, signal }: SynthesizeRequest): Promise<SynthesizeResult> {
    const known = [...BLENDS, ...VOICES].find(v => v.id === voice)
    if (!known) throw new SpeechError('unknown_voice', `Kokoro has no voice called "${voice}".`)
    if (!text.trim()) throw new SpeechError('invalid_input', 'There is no text to read.')
    if (!(rate >= 0.5 && rate <= 2)) throw new SpeechError('invalid_input', 'Generation speed must be between 0.5 and 2.')
    const { session, vocab } = await this.#load()
    const started = performance.now()
    const phonemes = [...await toPhonemes(text, known.locale)].filter(c => c in vocab)
    if (!phonemes.some(c => /\p{L}/u.test(c))) throw new SpeechError('invalid_input', 'This text has no words Kokoro can read.')
    const style = await this.#style(voice)
    const chunks: Float32Array[] = []
    for (const part of splitPhonemes(phonemes, MAX_TOKENS)) {
      if (signal?.aborted) throw new SpeechError('cancelled', 'Synthesis was cancelled.')
      const ids = part.map(c => BigInt(vocab[c]!)), row = Math.min(ids.length, 509) * 256
      const output = await session.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from([0n, ...ids, 0n]), [1, ids.length + 2]),
        style: new ort.Tensor('float32', style.slice(row, row + 256), [1, 256]),
        speed: new ort.Tensor('float32', [rate], [1]),
      })
      chunks.push(output['waveform']!.data as Float32Array)
    }
    const samples = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const chunk of chunks) { samples.set(chunk, at); at += chunk.length }
    return { samples, sampleRate: SAMPLE_RATE, engine: this.engineVersion(), characters: text.length, generationMs: performance.now() - started }
  }
}

/** Never truncates: a long sentence is cut at a pause, then at a space. */
export function splitPhonemes(phonemes: string[], max: number): string[][] {
  const parts: string[][] = []
  let rest = phonemes
  while (rest.length > max) {
    let cut = -1
    for (const pause of [';:.!?—…', ',', ' ']) {
      cut = rest.slice(0, max).findLastIndex((c, i) => i > max * 0.4 && pause.includes(c)) + 1
      if (cut > 0) break
    }
    if (cut <= 0) cut = max
    parts.push(rest.slice(0, cut)); rest = rest.slice(cut)
  }
  if (rest.length) parts.push(rest)
  return parts
}

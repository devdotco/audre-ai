// SPDX-License-Identifier: AGPL-3.0-only
import { readFile } from 'node:fs/promises'
import { availableParallelism } from 'node:os'
import * as ort from 'onnxruntime-node'
import { SpeechError, type ProviderHealth, type SpeechProvider, type SynthesizeRequest, type SynthesizeResult, type VoiceInfo, type WordTime } from '@audre/tts-contract'
import { REVISION, VARIANTS, type ModelStore, type Variant } from './models.ts'
import { phonemes as speak, toPhonemes } from './phonemes.ts'
import { BLENDS, VOICES } from './voices.ts'

/**
 * Microsoft's builds of ONNX Runtime report usage to Microsoft unless told not to. This is read once, before the
 * first model is opened, so it must stay here at the top level.
 */
process.env.ORT_DISABLE_TELEMETRY = '1'

export * from './models.ts'
export { BLENDS, VOICES, toPhonemes }
/** Everything a person can choose, with Audre's own voice first. */
export const ALL_VOICES: VoiceInfo[] = [...BLENDS.map(({ from: _, ...voice }) => voice), ...VOICES.map(({ sha256: _, ...voice }) => voice)]

const SAMPLE_RATE = 24000
const MAX_TOKENS = 508
/** Bump when phonemes or audio handling change what a sentence sounds like. */
const PIPELINE = 1
/** The model decides how long every phoneme lasts, but its file does not hand that out. */
const LENGTHS = '/encoder/Cast_output_0', SAMPLES_PER_STEP = 600
/** Model files are Protocol Buffers, where a second `graph` at the end is merged into the first. This one only names one more output, so the downloaded file and the sound stay exactly as they are. */
function withLengths(file: Uint8Array): Uint8Array {
  const field = (n: number, body: Uint8Array | number[]) => [n << 3 | 2, body.length, ...body], int64 = field(2, field(1, [0x08, 7]))
  const extra = field(7, field(12, [...field(1, new TextEncoder().encode(LENGTHS)), ...int64])), out = new Uint8Array(file.length + extra.length); out.set(file); out.set(extra, file.length); return out
}

export class KokoroProvider implements SpeechProvider {
  readonly info = {
    id: 'kokoro-local', name: 'Kokoro on this device', local: true, timestamps: 'word' as const,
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
      const path = this.#store.path(VARIANTS[this.#variant].file.path), options: ort.InferenceSession.SessionOptions = { intraOpNumThreads: this.#threads, interOpNumThreads: 1, logSeverityLevel: 3 }
      // A model without that output still speaks. It only cannot say when.
      const session = await readFile(path).then(file => ort.InferenceSession.create(withLengths(file), options)).catch(() => ort.InferenceSession.create(path, options))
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
    const spoken = await speak(text, known.locale), kept = [...spoken.text].map((c, i) => ({ c, word: spoken.words[i]! })).filter(p => p.c in vocab), phonemes = kept.map(p => p.c)
    if (!phonemes.some(c => /\p{L}/u.test(c))) throw new SpeechError('invalid_input', 'This text has no words Kokoro can read.')
    const style = await this.#style(voice)
    const chunks: Float32Array[] = [], words: WordTime[] = []
    let samplesSoFar = 0, phoneme = 0, timed = true
    for (const part of splitPhonemes(phonemes, MAX_TOKENS)) {
      if (signal?.aborted) throw new SpeechError('cancelled', 'Synthesis was cancelled.')
      const ids = part.map(c => BigInt(vocab[c]!)), row = Math.min(ids.length, 509) * 256
      const output = await session.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from([0n, ...ids, 0n]), [1, ids.length + 2]),
        style: new ort.Tensor('float32', style.slice(row, row + 256), [1, 256]),
        speed: new ort.Tensor('float32', [rate], [1]),
      })
      const sound = output['waveform']!.data as Float32Array, lengths = output[LENGTHS]?.data as BigInt64Array | undefined; chunks.push(sound)
      if (lengths?.length !== ids.length + 2 || Number(lengths.reduce((n, l) => n + l, 0n)) * SAMPLES_PER_STEP !== sound.length) timed = false
      else {
        // The first and last lengths are the silence around the phonemes.
        let step = Number(lengths[0])
        for (let i = 0; i < ids.length; i++) {
          const { c, word } = kept[phoneme + i]!, start = (samplesSoFar + step * SAMPLES_PER_STEP) / SAMPLE_RATE; step += Number(lengths[i + 1]); const end = (samplesSoFar + step * SAMPLES_PER_STEP) / SAMPLE_RATE
          if (!/[\p{L}\p{M}ˈˌː]/u.test(c)) continue
          const last = words.at(-1); if (last?.word === word) last.end = end; else words.push({ word, start, end })
        }
      }
      samplesSoFar += sound.length; phoneme += ids.length
    }
    const samples = new Float32Array(chunks.reduce((n, c) => n + c.length, 0))
    let at = 0
    for (const chunk of chunks) { samples.set(chunk, at); at += chunk.length }
    return { samples, sampleRate: SAMPLE_RATE, engine: this.engineVersion(), characters: text.length, generationMs: performance.now() - started, ...(timed && words.length ? { words } : {}) }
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

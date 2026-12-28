// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'

export interface VoiceInfo { id: string; name: string; locale: string; description?: string; quality?: string }

export interface ProviderInfo {
  id: string
  name: string
  /** False means text leaves this device. The app asks before using it. */
  local: boolean
  timestamps: 'none' | 'word'
  streaming: boolean
  maxInputCharacters: number
  license: string
  /** Only what the operator configured. Never a guessed price. */
  usdPerMillionCharacters?: number
}
export interface ProviderHealth { ready: boolean; detail?: string }

export interface SynthesizeRequest {
  text: string
  voice: string
  locale: string
  /** Generation speed. Playback speed belongs to the player. */
  rate: number
  signal?: AbortSignal
}
/** Mono PCM. Containers and codecs are the caller's business. */
export interface SynthesizeResult {
  samples: Float32Array
  sampleRate: number
  engine: string
  /** Characters a paid provider would bill for. */
  characters: number
  generationMs: number
}

export interface SpeechProvider {
  readonly info: ProviderInfo
  /** Changes whenever the same input could sound different. */
  engineVersion(): string
  health(): Promise<ProviderHealth>
  voices(): Promise<VoiceInfo[]>
  synthesize(request: SynthesizeRequest): Promise<SynthesizeResult>
}

export type SpeechErrorCode = 'not_ready' | 'unknown_voice' | 'cancelled' | 'provider_failed' | 'invalid_input'
export class SpeechError extends Error {
  readonly code: SpeechErrorCode
  constructor(code: SpeechErrorCode, message: string, options?: ErrorOptions) { super(message, options); this.code = code; this.name = 'SpeechError' }
}

export class ProviderRegistry {
  readonly #providers = new Map<string, SpeechProvider>()
  register(provider: SpeechProvider): this { this.#providers.set(provider.info.id, provider); return this }
  remove(id: string): void { this.#providers.delete(id) }
  list(): SpeechProvider[] { return [...this.#providers.values()] }
  /** Throws rather than substituting: a voice is never swapped silently. */
  get(id: string): SpeechProvider {
    const provider = this.#providers.get(id)
    if (!provider) throw new SpeechError('not_ready', `Speech provider "${id}" is not available.`)
    return provider
  }
}

export interface CacheKeyInput {
  /** Isolates people from each other. Required so nobody can forget it. */
  tenant: string
  provider: string
  engineVersion: string
  voice: string
  locale: string
  rate: number
  normalizerVersion: number
  /** Exact text sent to the engine. */
  text: string
}
export function cacheKey(k: CacheKeyInput): string {
  return createHash('sha256').update(JSON.stringify([
    1, k.tenant, k.provider, k.engineVersion, k.voice, k.locale, k.rate.toFixed(2), k.normalizerVersion, k.text,
  ])).digest('hex')
}

/** 16-bit mono WAV. */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2), view = new DataView(out.buffer)
  const ascii = (at: number, s: string) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i) }
  ascii(0, 'RIFF'); view.setUint32(4, 36 + samples.length * 2, true); ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); ascii(36, 'data'); view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32767), true)
  return out
}

/** Reads 16-bit PCM WAV, mixing down to mono. */
export function decodeWav(data: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const tag = (at: number) => String.fromCharCode(...data.subarray(at, at + 4))
  if (data.length < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new SpeechError('provider_failed', 'Not a WAV file.')
  let channels = 0, sampleRate = 0, bits = 0
  for (let at = 12; at + 8 <= data.length;) {
    const id = tag(at), size = view.getUint32(at + 4, true), body = at + 8
    if (id === 'fmt ') { channels = view.getUint16(body + 2, true); sampleRate = view.getUint32(body + 4, true); bits = view.getUint16(body + 14, true) }
    else if (id === 'data') {
      if (bits !== 16 || !channels) throw new SpeechError('provider_failed', 'Expected 16-bit PCM WAV audio.')
      // Streaming servers write a placeholder size, so trust the real length.
      const frames = Math.floor(Math.min(size, data.length - body) / 2 / channels)
      const samples = new Float32Array(frames)
      for (let i = 0; i < frames; i++) {
        let sum = 0
        for (let c = 0; c < channels; c++) sum += view.getInt16(body + (i * channels + c) * 2, true)
        samples[i] = sum / channels / 32768
      }
      return { samples, sampleRate }
    }
    at = body + size + (size & 1)
  }
  throw new SpeechError('provider_failed', 'The WAV file has no audio data.')
}

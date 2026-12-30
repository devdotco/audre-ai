// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { SpeechError } from './error.ts'
import type { WordTime } from './wav.ts'

export * from './error.ts'
export * from './wav.ts'
export * from './pack.ts'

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
  /** When each word is spoken, if the engine knows. Never an estimate. */
  words?: WordTime[]
}

export interface SpeechProvider {
  readonly info: ProviderInfo
  /** Changes whenever the same input could sound different. */
  engineVersion(): string
  health(): Promise<ProviderHealth>
  voices(): Promise<VoiceInfo[]>
  synthesize(request: SynthesizeRequest): Promise<SynthesizeResult>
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

// SPDX-License-Identifier: AGPL-3.0-only
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { decodeWav, SpeechError, type ProviderInfo, type SpeechProvider, type SynthesizeRequest, type SynthesizeResult } from '@audre/tts-contract'

export interface OpenAiCompatibleOptions { id: string; name: string; baseUrl: string; model: string; voices: string[]; apiKey: () => string | undefined; usdPerMillionCharacters?: number | undefined; timeoutMs?: number
  /** How to reach it, where an ordinary fetch would be able to reach too much. */
  post?: (url: string, body: string, headers: Record<string, string>, signal: AbortSignal) => Promise<{ status: number; body: Uint8Array }> }
const ordinary: NonNullable<OpenAiCompatibleOptions['post']> = async (url, body, headers, signal) => { const r = await fetch(url, { method: 'POST', redirect: 'error', signal, headers, body }); return { status: r.status, body: new Uint8Array(await r.arrayBuffer()) } }

/** Any server with the `POST /audio/speech` shape. The owner supplies the address, key and voices. */
export class OpenAiCompatibleProvider implements SpeechProvider {
  readonly info: ProviderInfo
  readonly #o: OpenAiCompatibleOptions
  constructor(options: OpenAiCompatibleOptions) {
    this.#o = options
    this.info = { id: options.id, name: options.name, local: false, timestamps: 'none', streaming: false, maxInputCharacters: 4000, license: 'Set by the provider',
      ...(options.usdPerMillionCharacters !== undefined ? { usdPerMillionCharacters: options.usdPerMillionCharacters } : {}) }
  }
  engineVersion() { return `openai-compatible/${this.#o.baseUrl}/${this.#o.model}` }
  async health() { return { ready: true } }
  async voices() { return this.#o.voices.map(id => ({ id, name: id, locale: 'und' })) }
  async synthesize({ text, voice, rate, signal }: SynthesizeRequest): Promise<SynthesizeResult> {
    if (!this.#o.voices.includes(voice)) throw new SpeechError('unknown_voice', `${this.info.name} has no voice called "${voice}".`)
    const started = performance.now(), key = this.#o.apiKey(), timeout = AbortSignal.timeout(this.#o.timeoutMs ?? 90_000)
    let status: number, body: Uint8Array
    try {
      ;({ status, body } = await (this.#o.post ?? ordinary)(`${this.#o.baseUrl.replace(/\/+$/, '')}/audio/speech`, JSON.stringify({ model: this.#o.model, input: text, voice, response_format: 'wav', speed: rate }),
        { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, signal ? AbortSignal.any([signal, timeout]) : timeout))
    } catch (cause) {
      if (signal?.aborted) throw new SpeechError('cancelled', 'Synthesis was cancelled.', { cause })
      throw new SpeechError('provider_failed', `${this.info.name} could not be reached.`, { cause })
    }
    // The response body can echo the request, so only the status is reported.
    if (status < 200 || status > 299) throw new SpeechError('provider_failed', status === 401 || status === 403 ? `${this.info.name} rejected the API key.` : `${this.info.name} answered with an error (${status}).`)
    return { ...decodeWav(body), engine: this.engineVersion(), characters: text.length, generationMs: performance.now() - started }
  }
}

const run = promisify(execFile)

/** The voices built into macOS: a fallback that needs no download. */
export class MacSystemProvider implements SpeechProvider {
  readonly info: ProviderInfo = { id: 'system', name: 'Built-in system voices', local: true, timestamps: 'none', streaming: false, maxInputCharacters: 4000, license: 'Part of the operating system' }
  #voices: Promise<{ id: string; name: string; locale: string }[]> | undefined
  engineVersion() { return 'macos-say' }
  async health() { return process.platform === 'darwin' ? { ready: true } : { ready: false, detail: 'System voices are only available on macOS.' } }
  voices() {
    return this.#voices ??= run('/usr/bin/say', ['-v', '?']).then(({ stdout }) => stdout.split('\n').flatMap(line => {
      const m = /^(.+?)\s+([a-z]{2,3}_[A-Z0-9]{2,3})\s+#/.exec(line)
      return m ? [{ id: m[1]!, name: m[1]!, locale: m[2]!.replace('_', '-') }] : []
    }))
  }
  async synthesize({ text, voice, rate, signal }: SynthesizeRequest): Promise<SynthesizeResult> {
    if (!(await this.voices()).some(v => v.id === voice)) throw new SpeechError('unknown_voice', `This Mac has no voice called "${voice}".`)
    const started = performance.now(), dir = await mkdtemp(join(tmpdir(), 'audre-say-')), file = join(dir, 'speech.wav')
    try {
      // Text goes in on stdin, and "[[" is broken up because `say` treats it as a command.
      const job = run('/usr/bin/say', ['-v', voice, '-r', String(Math.round(175 * rate)), '-o', file, '--file-format=WAVE', '--data-format=LEI16@22050', '-f', '-'], { timeout: 60_000, ...(signal ? { signal } : {}) })
      job.child.stdin!.end(text.replaceAll('[[', '[ ['))
      await job
      return { ...decodeWav(await readFile(file)), engine: this.engineVersion(), characters: text.length, generationMs: performance.now() - started }
    } catch (cause) {
      if (signal?.aborted) throw new SpeechError('cancelled', 'Synthesis was cancelled.', { cause })
      throw cause instanceof SpeechError ? cause : new SpeechError('provider_failed', 'The system voice failed.', { cause })
    } finally { await rm(dir, { recursive: true, force: true }) }
  }
}

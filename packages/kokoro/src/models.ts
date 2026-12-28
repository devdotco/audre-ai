// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { SpeechError } from '@audre/tts-contract'
import { VOICES } from './voices.ts'

/** Pinned: a different revision could change how every book sounds. */
export const REVISION = '1939ad2a8e416c0acfeecc08a694d14ef25f2231'
const DEFAULT_SOURCE = `https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/${REVISION}`

export type Variant = 'standard' | 'high'
interface ModelFile { path: string; remote: string; bytes: number; sha256: string }
export const VARIANTS: Record<Variant, { label: string; file: ModelFile }> = {
  standard: { label: 'Standard (92 MB, fastest)', file: { path: 'model_quantized.onnx', remote: 'onnx/model_quantized.onnx', bytes: 92361116, sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478' } },
  high: { label: 'Full precision (326 MB, about half the speed)', file: { path: 'model.onnx', remote: 'onnx/model.onnx', bytes: 325532232, sha256: '8fbea51ea711f2af382e88c833d9e288c6dc82ce5e98421ea61c058ce21a34cb' } },
}
const TOKENIZER: ModelFile = { path: 'tokenizer.json', remote: 'tokenizer.json', bytes: 3497, sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34' }
const voiceFile = (v: { id: string; sha256: string }): ModelFile => ({ path: `voices/${v.id}.bin`, remote: `voices/${v.id}.bin`, bytes: 522240, sha256: v.sha256 })

export const filesFor = (variant: Variant): ModelFile[] => [TOKENIZER, ...VOICES.map(voiceFile), VARIANTS[variant].file]
export interface Progress { done: number; total: number }

export class ModelStore {
  readonly root: string
  readonly #source: string
  constructor(root: string, source = DEFAULT_SOURCE) { this.root = root; this.#source = source }
  path(file: string): string { return join(this.root, file) }

  async installed(variant: Variant): Promise<boolean> {
    const present = await Promise.all(filesFor(variant).map(f => stat(this.path(f.path)).then(s => s.size === f.bytes, () => false)))
    return present.every(Boolean)
  }

  /** Downloads what is missing. A file gets its real name only once its hash matches. */
  async install(variant: Variant, onProgress: (p: Progress) => void = () => {}, signal?: AbortSignal): Promise<void> {
    const files = filesFor(variant), total = files.reduce((n, f) => n + f.bytes, 0)
    await mkdir(this.root, { recursive: true })
    const disk = await statfs(this.root)
    if (disk.bavail * disk.bsize < total * 1.2) throw new SpeechError('not_ready', `Not enough free disk space. The voice model needs ${Math.ceil(total * 1.2 / 1e6)} MB.`)
    let done = 0
    const queue = [...files]
    const worker = async () => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        if (await this.verify(file)) { done += file.bytes; onProgress({ done, total }); continue }
        await this.#download(file, n => { done += n; onProgress({ done, total }) }, signal)
      }
    }
    const results = await Promise.allSettled(Array.from({ length: 4 }, worker))
    const failed = results.find(r => r.status === 'rejected')
    if (failed) throw failed.reason
  }

  async #download(file: ModelFile, onBytes: (n: number) => void, signal?: AbortSignal): Promise<void> {
    const target = this.path(file.path), partial = `${target}.partial`
    await mkdir(dirname(target), { recursive: true })
    const timeout = AbortSignal.timeout(30 * 60_000)
    const response = await fetch(`${this.#source}/${file.remote}`, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout })
    if (!response.ok || !response.body) throw new SpeechError('not_ready', `Voice model download failed (${file.path}: HTTP ${response.status}).`)
    const hash = createHash('sha256'), handle = await open(partial, 'w')
    let size = 0
    try {
      for await (const chunk of response.body) {
        size += chunk.length
        if (size > file.bytes) break
        hash.update(chunk); await handle.write(chunk); onBytes(chunk.length)
      }
    } catch (error) { await handle.close(); await rm(partial, { force: true }); throw error }
    await handle.close()
    if (size !== file.bytes || hash.digest('hex') !== file.sha256) {
      await rm(partial, { force: true })
      throw new SpeechError('not_ready', `Voice model file ${file.path} did not match its expected checksum, so it was discarded.`)
    }
    await rename(partial, target)
  }

  async verify(file: ModelFile): Promise<boolean> {
    if ((await stat(this.path(file.path)).catch(() => null))?.size !== file.bytes) return false
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(this.path(file.path))) hash.update(chunk)
    return hash.digest('hex') === file.sha256
  }

  /** Deletes only files this class knows it created. */
  async remove(variant: Variant): Promise<void> {
    const other: Variant = variant === 'standard' ? 'high' : 'standard'
    await rm(this.path(VARIANTS[variant].file.path), { force: true })
    if (await this.installed(other)) return
    for (const f of [TOKENIZER, ...VOICES.map(voiceFile)]) await rm(this.path(f.path), { force: true })
  }
}

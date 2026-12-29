// SPDX-License-Identifier: AGPL-3.0-only
/** Private files. Every name starts with the account that owns it: a/<account>/… */
import { createReadStream, openAsBlob } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, statfs, writeFile, copyFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import { AwsClient } from 'aws4fetch'

export interface ObjectStore {
  put(name: string, data: Uint8Array | { path: string }, type?: string): Promise<void>
  get(name: string): Promise<Buffer | undefined>
  stream(name: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>>
  /** An address that works for a few minutes, or undefined when files can only come through Audre. */
  link(name: string, download: string, seconds: number): Promise<string | undefined>
  removeAll(prefix: string): Promise<void>
  /** Bytes left and in all, where there is an end to them. */
  room?(): Promise<{ free: number; all: number }>
}
const safe = (name: string) => { if (!/^a\/[0-9a-f-]{36}\/(?:[\w-]+(?:\.[\w-]+)*\/?)*$/.test(name)) throw new Error('Invalid object name.'); return name }

export class FileStore implements ObjectStore {
  readonly #dir: string
  constructor(dir: string) { this.#dir = dir }
  async room(): Promise<{ free: number; all: number }> { const s = await statfs(this.#dir); return { free: s.bavail * s.bsize, all: s.blocks * s.bsize } }
  async put(name: string, data: Uint8Array | { path: string }): Promise<void> {
    const to = join(this.#dir, safe(name)), temporary = `${to}.${randomUUID()}.tmp`; await mkdir(dirname(to), { recursive: true, mode: 0o700 })
    if ('path' in data) await copyFile(data.path, temporary); else await writeFile(temporary, data, { mode: 0o600 })
    await rename(temporary, to)
  }
  async get(name: string): Promise<Buffer | undefined> { return readFile(join(this.#dir, safe(name))).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return undefined; throw e }) }
  async stream(name: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>> { const path = join(this.#dir, safe(name)); await stat(path); return Readable.toWeb(createReadStream(path, range)) as ReadableStream<Uint8Array> }
  async link(): Promise<undefined> { return undefined }
  async removeAll(prefix: string): Promise<void> { await rm(join(this.#dir, safe(prefix)), { recursive: true, force: true }) }
}

export interface S3Options { endpoint: string; bucket: string; region: string; accessKeyId: string; secretAccessKey: string }
/** Any S3-compatible service, such as Cloudflare R2. The bucket must be private. */
export class S3Store implements ObjectStore {
  readonly #aws: AwsClient; readonly #base: string
  constructor({ endpoint, bucket, region, accessKeyId, secretAccessKey }: S3Options) { this.#aws = new AwsClient({ accessKeyId, secretAccessKey, region, service: 's3', retries: 3 }); this.#base = `${endpoint.replace(/\/+$/, '')}/${bucket}` }
  async #ask(url: string, init?: RequestInit): Promise<Response> { const r = await this.#aws.fetch(url, init); if (!r.ok && r.status !== 404) { await r.body?.cancel(); throw new Error(`Storage answered ${r.status}.`) } return r }
  async put(name: string, data: Uint8Array | { path: string }, type = 'application/octet-stream'): Promise<void> {
    const body = 'path' in data ? await openAsBlob(data.path) : data as Uint8Array<ArrayBuffer>, r = await this.#ask(`${this.#base}/${safe(name)}`, { method: 'PUT', body, headers: { 'content-type': type, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' } })
    if (!r.ok) throw new Error('Storage did not accept the file.')
  }
  async get(name: string): Promise<Buffer | undefined> { const r = await this.#ask(`${this.#base}/${safe(name)}`); return r.ok ? Buffer.from(await r.arrayBuffer()) : undefined }
  async stream(name: string, range?: { start: number; end: number }): Promise<ReadableStream<Uint8Array>> { const r = await this.#ask(`${this.#base}/${safe(name)}`, range ? { headers: { range: `bytes=${range.start}-${range.end}` } } : {}); if (!r.ok || !r.body) throw new Error('A stored file is missing.'); return r.body }
  async link(name: string, download: string, seconds: number): Promise<string> {
    const url = new URL(`${this.#base}/${safe(name)}`); url.searchParams.set('X-Amz-Expires', String(seconds)); url.searchParams.set('response-content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(download).replace(/['()*]/g, x => `%${x.charCodeAt(0).toString(16)}`)}`)
    return (await this.#aws.sign(url.toString(), { aws: { signQuery: true } })).url
  }
  async removeAll(prefix: string): Promise<void> {
    for (;;) {
      const xml = await (await this.#ask(`${this.#base}?list-type=2&max-keys=500&prefix=${encodeURIComponent(safe(prefix))}`)).text(), names = [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1]!)
      if (!names.length) return
      for (let i = 0; i < names.length; i += 20) await Promise.all(names.slice(i, i + 20).map(n => this.#ask(`${this.#base}/${safe(n)}`, { method: 'DELETE' })))
    }
  }
}

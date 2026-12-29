// SPDX-License-Identifier: AGPL-3.0-only
/** A small client for Audre's API, on your own computer or, with an access key as the password, on the hosted service. It has no dependencies and works in Node.js, Deno and Bun. */
export interface Book { id: string; title: string; author: string; language: string; sentenceCount: number; characterCount: number; position: number; tags: string[]; folder: string; createdAt: string; openedAt: string | null }
export interface Note { id: string; documentId: string; kind: 'bookmark' | 'highlight'; sentence: number; endSentence: number; note: string; createdAt: string }
export interface Block { id: number; kind: string; text: string; sentences: { id: number; start: number; end: number }[] }
export interface OpenBook { summary: Book; annotations: Note[]; document: { title: string; language: string; warnings: string[]; sections: { id: number; title: string; blocks: Block[] }[] } }
export interface Added { document: Book; existing: boolean; warnings: string[] }
export interface Voice { provider?: string; voice: string; rate?: number }
export interface ExportJob { id: string; documentId: string; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; done: number; total: number; file: string | null; error: string | null }
export type ExportFormat = 'm4b' | 'mp3' | 'm4a' | 'opus' | 'wav'

export class AudreError extends Error {
  readonly status: number; readonly code: string
  constructor(status: number, code: string, message: string) { super(message); this.name = 'AudreError'; this.status = status; this.code = code }
}
export interface ClientOptions { url?: string; password?: string; fetch?: (url: string, init?: RequestInit) => Promise<Response> }

export class Audre {
  readonly #base: string; readonly #password: string | undefined; readonly #fetch: NonNullable<ClientOptions['fetch']>
  constructor({ url = 'http://localhost:4747', password, fetch = globalThis.fetch }: ClientOptions = {}) { this.#base = `${url.replace(/\/+$/, '')}/api/v1`; this.#password = password; this.#fetch = fetch }

  async #request(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
    const raw = body instanceof Uint8Array || body instanceof Blob
    const r = await this.#fetch(this.#base + path, { method, ...(signal ? { signal } : {}), headers: { ...(this.#password ? { authorization: `Bearer ${this.#password}` } : {}), ...(body !== undefined && !raw ? { 'content-type': 'application/json' } : {}) }, ...(body === undefined ? {} : { body: raw ? body as BodyInit : JSON.stringify(body) }) })
    if (r.ok) return r
    const problem = (await r.json().catch(() => null) as { error?: { code: string; message: string } } | null)?.error
    throw new AudreError(r.status, problem?.code ?? 'error', problem?.message ?? `Audre answered with status ${r.status}.`)
  }
  async #json<T>(method: string, path: string, body?: unknown): Promise<T> { const r = await this.#request(method, path, body); return (r.status === 204 ? undefined : await r.json()) as T }
  static #query({ provider = 'kokoro-local', voice, rate = 1 }: Voice) { return { provider, voice, rate } }

  books(): Promise<Book[]> { return this.#json('GET', '/documents') }
  open(id: string): Promise<OpenBook> { return this.#json('GET', `/documents/${encodeURIComponent(id)}`) }
  /** The name needs its extension, which tells Audre what kind of file it is. */
  addFile(name: string, data: Uint8Array | Blob): Promise<Added> { return this.#json('POST', `/documents?name=${encodeURIComponent(name)}`, data) }
  addText(title: string, text: string): Promise<Added> { return this.#json('POST', '/documents/text', { title, text }) }
  addUrl(url: string): Promise<Added> { return this.#json('POST', '/documents/url', { url }) }
  update(id: string, details: { title?: string; author?: string; tags?: string[]; folder?: string }): Promise<Book> { return this.#json('PATCH', `/documents/${encodeURIComponent(id)}`, details) }
  remove(id: string): Promise<void> { return this.#json('DELETE', `/documents/${encodeURIComponent(id)}`) }
  savePlace(id: string, sentence: number): Promise<void> { return this.#json('PUT', `/documents/${encodeURIComponent(id)}/position`, { sentence }) }
  annotate(id: string, a: { kind: Note['kind']; sentence: number; endSentence?: number; note?: string }): Promise<Note> { return this.#json('POST', `/documents/${encodeURIComponent(id)}/annotations`, { endSentence: a.sentence, ...a }) }
  voices(): Promise<{ provider: { id: string; name: string; local: boolean }; ready: boolean; voices: { id: string; name: string; locale: string }[] }[]> { return this.#json('GET', '/voices') }
  /** One sentence as a WAV file, or null when it has nothing to say, such as a row of stars. */
  async speech(id: string, sentence: number, voice: Voice, signal?: AbortSignal): Promise<Uint8Array | null> {
    const r = await this.#request('GET', `/documents/${encodeURIComponent(id)}/sentences/${sentence}/audio?${new URLSearchParams(Object.entries(Audre.#query(voice)).map(([k, v]) => [k, String(v)]))}`, undefined, signal)
    return r.status === 204 ? null : new Uint8Array(await r.arrayBuffer())
  }
  /** Speech for any text, without adding it to the library. The body arrives while it is being made. */
  say(text: string, { voice, rate = 1, format = 'mp3', signal }: { voice?: string; rate?: number; format?: 'mp3' | 'opus' | 'aac' | 'flac' | 'wav' | 'pcm'; signal?: AbortSignal } = {}): Promise<Response> { return this.#request('POST', '/audio/speech', { input: text, response_format: format, speed: rate, ...(voice ? { voice } : {}) }, signal) }
  /** Sentences in any book that contain these words. */
  search(words: string): Promise<{ results: { documentId: string; title: string; sentence: number; text: string }[]; more: boolean }> { return this.#json('GET', `/search?q=${encodeURIComponent(words)}`) }
  exports(): Promise<ExportJob[]> { return this.#json('GET', '/exports') }
  /** Makes an audiobook and waits for it. Chapters are counted from zero. Aborting stops the work and keeps finished sentences. */
  async audiobook(id: string, { format, chapters, onProgress, signal, every = 1000, ...voice }: Voice & { format: ExportFormat; chapters?: number[]; onProgress?: (done: number, total: number) => void; signal?: AbortSignal; every?: number }): Promise<{ name: string; response: Response }> {
    const { id: job } = await this.#json<{ id: string }>('POST', `/documents/${encodeURIComponent(id)}/exports`, { ...Audre.#query(voice), format, ...(chapters ? { sections: chapters } : {}) })
    for (;;) {
      if (signal?.aborted) { await this.#request('POST', `/exports/${job}/cancel`); signal.throwIfAborted() }
      const now = (await this.exports()).find(e => e.id === job)
      if (!now || now.status === 'failed' || now.status === 'cancelled') throw new AudreError(0, now?.status ?? 'deleted', now?.error ?? 'The export did not finish.')
      onProgress?.(now.done, now.total)
      if (now.status === 'done') return { name: now.file!, response: await this.#request('GET', `/exports/${job}/file`) }
      await new Promise(r => setTimeout(r, every))
    }
  }
}

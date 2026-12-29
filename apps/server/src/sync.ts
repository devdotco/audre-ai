// SPDX-License-Identifier: AGPL-3.0-only
/** Keeps this library and a hosted account in step. Off until the person connects one, and it says what it sends. */
import { createWriteStream, mkdtempSync, openAsBlob, rmSync } from 'node:fs'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { changed, newer, restoreBackup, SyncBooks, writeBackup, type Library } from '@audre/library'

export class SyncError extends Error {}
export const LARGEST_BACKUP = 4e9
/** Stops a stream that sends more than was agreed. */
export const atMost = (bytes: number, error: () => Error) => { let seen = 0; return new Transform({ transform(chunk: Buffer, _, done) { seen += chunk.length; if (seen > bytes) done(error()); else done(null, chunk) } }) }
type Fetch = (url: string, init?: RequestInit) => Promise<Response>
export interface SyncOptions { library: Library; dataDir: string; key: () => string | undefined; every?: number; fetch?: Fetch }

export class AccountSync {
  readonly #o: SyncOptions; readonly #fetch: Fetch
  #timer: NodeJS.Timeout | undefined; #running: Promise<void> | undefined; #stop = new AbortController()
  #state: { lastAt: string | null; error: string | null; moving: string | null } = { lastAt: null, error: null, moving: null }
  constructor(o: SyncOptions) { this.#o = o; this.#fetch = o.fetch ?? fetch }

  status() { const s = this.#o.library.settings().sync; return s ? { url: s.url, include: s.include, busy: !!this.#running, ...this.#state } : null }
  start(): void {
    if (this.#timer || !this.#o.library.settings().sync) return
    this.#stop = new AbortController(); this.#state = { lastAt: null, error: null, moving: null }
    this.#timer = setInterval(() => void this.now(), this.#o.every ?? 60_000); this.#timer.unref(); void this.now()
  }
  async stop(): Promise<void> { clearInterval(this.#timer); this.#timer = undefined; this.#stop.abort(); await this.#running }
  /** Never throws. The outcome is in status(). Calls during a run share it. */
  now(): Promise<void> {
    return this.#running ??= this.#run().then(() => { this.#state = { lastAt: new Date().toISOString(), error: null, moving: null } }, (e: Error) => { if (!this.#stop.signal.aborted) this.#state = { ...this.#state, error: e instanceof SyncError ? e.message : 'Syncing stopped because of a problem. It will be tried again.', moving: null } }).finally(() => { this.#running = undefined })
  }

  async #ask(path: string, init: RequestInit = {}, seconds = 60): Promise<Response> { return ask(this.#fetch, this.#o.library.settings().sync!.url, this.#o.key(), path, { ...init, signal: AbortSignal.any([this.#stop.signal, AbortSignal.timeout(seconds * 1000)]) }) }
  async #exchange(): Promise<Map<string, SyncBooks['books'][number]>> {
    const { library } = this.#o, reply = SyncBooks.safeParse(await (await this.#ask('/sync')).json()); if (!reply.success) throw new SyncError('The account gave an answer this version of Audre does not understand. Update Audre.')
    const theirs = new Map(reply.data.books.map(b => [b.revision, b]))
    library.mergeSync(reply.data.books)
    // Only books the account already has. Nothing here reveals the others.
    const news = library.syncState().filter(b => { const t = theirs.get(b.revision); return t && changed(newer(t, b)) })
    for (const books of batches(news)) await this.#ask('/sync', { method: 'POST', body: JSON.stringify({ books }), headers: { 'content-type': 'application/json' } })
    return theirs
  }
  async #run(): Promise<void> {
    const { library } = this.#o, theirs = await this.#exchange(), known = library.synced(), ours = new Map(library.syncState().map(b => [b.revision, b])); let moved = 0
    for (const r of theirs.keys()) if (ours.has(r)) library.markSynced(r)
    if (library.settings().sync?.include !== 'books') return
    // A book that both sides once had, and one side lacks, was deleted there on purpose.
    for (const [revision, b] of theirs) if (!ours.has(revision) && !known.has(revision)) { this.#state.moving = b.title; await this.#file(async path => { const r = await this.#ask(`/backup?book=${b.id}`, {}, 600); await pipeline(Readable.fromWeb(r.body as never), atMost(1e9, () => new SyncError('The account sent a book that is too large.')), createWriteStream(path, { mode: 0o600 })); await restoreBackup(library, path) }); library.markSynced(revision); moved++ }
    for (const [revision, b] of ours) if (!theirs.has(revision) && !known.has(revision) && library.get(b.id)) { this.#state.moving = b.title; await this.#file(async path => { await writeBackup(library, path, b.id); await this.#ask('/restore', { method: 'POST', body: await openAsBlob(path) }, 600) }); library.markSynced(revision); moved++ }
    if (moved) await this.#exchange()
  }
  async #file(work: (path: string) => Promise<void>): Promise<void> { const dir = mkdtempSync(join(this.#o.dataDir, 'backup-')); try { await work(join(dir, 'b.zip')) } finally { rmSync(dir, { recursive: true, force: true }) } }

  /** Checks an address and key before anything is saved or sent. */
  static async check(url: string, key: string, f: Fetch = fetch): Promise<string> {
    const u = new URL(url); if (u.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(u.hostname)) throw new SyncError('The address must start with https://, so that nobody on the way can read your key.')
    const s = await (await ask(f, u.origin, key, '/session', { signal: AbortSignal.timeout(20_000) })).json().catch(() => null) as { hosted?: boolean; signedIn?: boolean } | null
    if (!s?.hosted) throw new SyncError('There is no Audre account service at that address.')
    if (!s.signedIn) throw new SyncError('That access key does not work. Create one in the account’s settings, and copy all of it.')
    return u.origin
  }
}
/** The account takes only so much at a time. A book with very many notes is sent in several parts. */
export function* batches(books: SyncBooks['books'], most = 4e6): Generator<SyncBooks['books']> {
  let part: SyncBooks['books'] = [], size = 0
  const pieces = books.flatMap(b => b.notes.length <= 1000 ? [b] : Array.from({ length: Math.ceil(b.notes.length / 1000) }, (_, i) => ({ ...b, notes: b.notes.slice(i * 1000, (i + 1) * 1000) })))
  for (const b of pieces) { const n = Buffer.byteLength(JSON.stringify(b)); if (part.length && size + n > most) { yield part; part = []; size = 0 } part.push(b); size += n }
  if (part.length) yield part
}
async function ask(f: Fetch, origin: string, key: string | undefined, path: string, init: RequestInit): Promise<Response> {
  let r: Response
  // The service may send a download on to its file storage. fetch drops the key when that is another site.
  try { r = await f(`${origin}/api/v1${path}`, { ...init, headers: { ...init.headers, authorization: `Bearer ${key ?? ''}` } }) } catch (e) { if (init.signal?.aborted && (init.signal.reason as Error)?.name !== 'TimeoutError') throw e; throw new SyncError('The account could not be reached. It will be tried again.') }
  if (r.ok) return r
  if (r.status === 401) throw new SyncError('The access key no longer works. Disconnect, then connect with a new one.')
  const problem = (await r.json().catch(() => null) as { error?: { message?: string } } | null)?.error?.message
  throw new SyncError(problem ? String(problem).slice(0, 300) : `The account answered with an error (${r.status}).`)
}

// SPDX-License-Identifier: AGPL-3.0-only
/** One account's books. Every method takes the account, and runs where only its rows can be seen. */
import { randomUUID } from 'node:crypto'
import { buildDocument, sha256, type AudreDocument, type RawDocument } from '@audre/document-format'
import { Settings, type Annotation, type DocumentSummary } from '@audre/library'
import { CloudError } from './accounts.ts'
import type { Database, Query } from './db.ts'
import type { ObjectStore } from './objects.ts'

export const PROVIDER = 'audre-cloud'
const iso = (d: Date | null) => d ? d.toISOString() : null
const summary = (r: any): DocumentSummary => ({ id: r.id, revision: r.revision, title: r.title, author: r.author, language: r.language, sourceName: r.source_name, sourceUrl: r.source_url, hasCover: r.cover !== null, sentenceCount: r.sentence_count, characterCount: r.character_count, createdAt: iso(r.created_at)!, openedAt: iso(r.opened_at), position: r.position, tags: r.tags })
const note = (r: any): Annotation => ({ id: r.id, documentId: r.document_id, kind: r.kind, sentence: r.sentence, endSentence: r.end_sentence, note: r.note, createdAt: iso(r.created_at)! })
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export const month = (at = new Date()) => at.toISOString().slice(0, 7)

export class Store {
  readonly db: Database; readonly objects: ObjectStore
  constructor(db: Database, objects: ObjectStore) { this.db = db; this.objects = objects }
  folder(account: string, id: string): string { return `a/${account}/d/${id}/` }

  async settings(account: string): Promise<Settings> { const { rows: [a] } = await this.db.pool.query('SELECT settings FROM accounts WHERE id = $1', [account]); return Settings.parse({ ...a?.settings, provider: PROVIDER, remoteProviders: [], modelVariant: 'standard' }) }
  async saveSettings(account: string, change: Partial<Settings>): Promise<Settings> { const next = Settings.parse({ ...await this.settings(account), ...change }); await this.db.pool.query('UPDATE accounts SET settings = $2 WHERE id = $1', [account, JSON.stringify(next)]); return next }

  async storage(account: string, q?: Query): Promise<number> {
    const ask = async (c: Query) => Number((await c.query("SELECT (SELECT coalesce(sum(bytes), 0) FROM documents) + (SELECT coalesce(sum(bytes), 0) FROM jobs WHERE kind = 'export') AS n")).rows[0].n)
    return q ? ask(q) : this.db.as(account, ask)
  }
  /** The files are written first and the row last, so a listed book is always complete. */
  async add(account: string, raw: RawDocument, source: { name: string; file: Uint8Array; url?: string | undefined }, limitBytes: number, id: string = randomUUID(), signal?: AbortSignal): Promise<{ summary: DocumentSummary; existing: boolean }> {
    const document = buildDocument(raw), fileHash = sha256(source.file), text = Buffer.from(JSON.stringify(document)), assets = new Map([...(raw.assets ?? []), ...(raw.cover ? [raw.cover] : [])].map(a => [a.name, a])), folder = this.folder(account, id)
    const same = async (q: Query) => (await q.query('SELECT * FROM documents WHERE revision = $1 OR file_hash = $2', [document.revision, fileHash])).rows[0]
    const found = await this.db.as(account, same); if (found) return { summary: summary(found), existing: true }
    const bytes = text.length + source.file.length + [...assets.values()].reduce((n, a) => n + a.data.length, 0)
    if (await this.storage(account) + bytes > limitBytes) throw new CloudError(413, 'storage_full', 'Your storage is full. Delete a book or an audiobook, then try again.')
    // Listed for deletion until the row exists, in case this process stops part way.
    await this.db.pool.query("INSERT INTO deletions (prefix, created_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT DO NOTHING", [folder])
    await this.objects.put(`${folder}text`, text, 'application/json'); await this.objects.put(`${folder}original`, source.file)
    for (const a of assets.values()) { signal?.throwIfAborted(); await this.objects.put(`${folder}asset/${sha256(a.name)}`, a.data, a.mime) }
    return this.db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [account])
      const twin = await same(q); if (twin) { await q.query('UPDATE deletions SET created_at = now() WHERE prefix = $1', [folder]); return { summary: summary(twin), existing: true } }
      if (await this.storage(account, q) + bytes > limitBytes) throw new CloudError(413, 'storage_full', 'Your storage is full. Delete a book or an audiobook, then try again.')
      const { rows: [row] } = await q.query('INSERT INTO documents (account_id, id, revision, file_hash, title, author, language, source_name, source_url, cover, sentence_count, character_count, bytes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *',
        [account, id, document.revision, fileHash, document.title, document.author ?? '', document.language, source.name.slice(0, 255), source.url ?? null, raw.cover?.name ?? null, document.sentenceCount, document.characterCount, bytes])
      for (const a of assets.values()) await q.query('INSERT INTO assets VALUES ($1,$2,$3,$4)', [account, id, a.name, a.mime])
      await q.query('DELETE FROM deletions WHERE prefix = $1', [folder]); return { summary: summary(row), existing: false }
    })
  }
  list(account: string): Promise<DocumentSummary[]> { return this.db.as(account, async q => (await q.query('SELECT * FROM documents ORDER BY coalesce(opened_at, created_at) DESC')).rows.map(summary)) }
  async get(account: string, id: string): Promise<DocumentSummary> {
    const row = UUID.test(id) ? await this.db.as(account, async q => (await q.query('SELECT * FROM documents WHERE id = $1', [id])).rows[0]) : undefined
    if (!row) throw new CloudError(404, 'not_found', 'That document was not found.')
    return summary(row)
  }
  async content(account: string, id: string): Promise<AudreDocument> { const text = await this.objects.get(`${this.folder(account, id)}text`); if (!text) throw new CloudError(404, 'not_found', 'That document was not found.'); return JSON.parse(text.toString('utf8')) }
  async asset(account: string, id: string, name?: string): Promise<{ object: string; mime: string }> {
    await this.get(account, id)
    const row = await this.db.as(account, async q => (await q.query('SELECT a.name, a.mime FROM assets a JOIN documents d ON d.id = a.document_id WHERE a.document_id = $1 AND a.name = coalesce($2, d.cover)', [id, name ?? null])).rows[0])
    if (!row) throw new CloudError(404, 'not_found', 'That picture was not found.')
    return { object: `${this.folder(account, id)}asset/${sha256(row.name)}`, mime: row.mime }
  }
  async setCover(account: string, id: string, image: { data: Uint8Array; mime: string; extension: string }, limitBytes: number): Promise<void> {
    if (await this.storage(account) + image.data.length > limitBytes) throw new CloudError(413, 'storage_full', 'Your storage is full.')
    const name = `cover-${Date.now()}.${image.extension}`; await this.objects.put(`${this.folder(account, id)}asset/${sha256(name)}`, image.data, image.mime)
    await this.db.as(account, async q => { await q.query('INSERT INTO assets VALUES ($1,$2,$3,$4)', [account, id, name, image.mime]); await q.query('UPDATE documents SET cover = $2, bytes = bytes + $3 WHERE id = $1', [id, name, image.data.length]) })
  }
  async update(account: string, id: string, c: { title?: string | undefined; author?: string | undefined; tags?: string[] | undefined }): Promise<DocumentSummary> { await this.db.as(account, q => q.query('UPDATE documents SET title = coalesce($2, title), author = coalesce($3, author), tags = coalesce($4, tags) WHERE id = $1', [id, c.title ?? null, c.author ?? null, c.tags ? [...new Set(c.tags)].sort() : null])); return this.get(account, id) }
  async opened(account: string, id: string): Promise<void> { await this.db.as(account, q => q.query('UPDATE documents SET opened_at = now() WHERE id = $1', [id])) }
  async remove(account: string, id: string): Promise<void> { await this.db.as(account, async q => { if ((await q.query('DELETE FROM documents WHERE id = $1', [id])).rowCount) await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [this.folder(account, id)]) }) }
  /** The newest report wins, so a device that was offline cannot move the place back. */
  async setPosition(account: string, id: string, sentence: number, at = new Date()): Promise<void> { await this.db.as(account, q => q.query('UPDATE documents SET position = $2, position_at = $3 WHERE id = $1 AND (position_at IS NULL OR position_at <= $3)', [id, sentence, at])) }

  annotations(account: string, id: string): Promise<Annotation[]> { return this.db.as(account, async q => (await q.query('SELECT * FROM annotations WHERE document_id = $1 ORDER BY sentence, created_at', [id])).rows.map(note)) }
  annotate(account: string, a: Omit<Annotation, 'id' | 'createdAt'> & Partial<Annotation>): Promise<Annotation> { return this.db.as(account, async q => note((await q.query('INSERT INTO annotations (account_id, document_id, id, kind, sentence, end_sentence, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($8, now())) RETURNING *', [account, a.documentId, a.id ?? randomUUID(), a.kind, a.sentence, a.endSentence, a.note, a.createdAt ?? null])).rows[0])) }
  async setNote(account: string, id: string, annotation: string, text: string): Promise<boolean> { return UUID.test(annotation) && !!(await this.db.as(account, q => q.query('UPDATE annotations SET note = $3 WHERE id = $2 AND document_id = $1', [id, annotation, text]))).rowCount }
  async removeAnnotation(account: string, id: string, annotation: string): Promise<boolean> { return UUID.test(annotation) && !!(await this.db.as(account, q => q.query('DELETE FROM annotations WHERE id = $2 AND document_id = $1', [id, annotation]))).rowCount }

  // Speech already made
  speechName(account: string, id: string, key: string): string { return `${this.folder(account, id)}speech/${key}.wav` }
  async speech(account: string, id: string, key: string): Promise<Buffer | undefined> {
    const known = await this.db.as(account, q => q.query("UPDATE audio SET used_at = now() WHERE document_id = $1 AND key = $2 RETURNING 1", [id, key]))
    return known.rowCount ? this.objects.get(this.speechName(account, id, key)) : undefined
  }
  async saveSpeech(account: string, id: string, key: string, wav: Uint8Array): Promise<void> {
    const name = this.speechName(account, id, key); await this.objects.put(name, wav, 'audio/wav')
    try { await this.db.as(account, q => q.query('INSERT INTO audio (account_id, document_id, key, bytes) VALUES ($1,$2,$3,$4) ON CONFLICT (account_id, document_id, key) DO UPDATE SET used_at = now()', [account, id, key, wav.length])) }
    // The book was deleted while its speech was being made.
    catch (e) { await this.objects.removeAll(name); throw (e as { code?: string }).code === '23503' ? new CloudError(404, 'not_found', 'That document was deleted.') : e }
  }

  /** Files whose rows are gone, and speech nobody has played for a month. */
  async sweep(speechDays = 30): Promise<number> {
    const { rows } = await this.db.pool.query('SELECT prefix, created_at FROM deletions WHERE created_at <= now() LIMIT 100')
    for (const { prefix, created_at } of rows) { await this.objects.removeAll(prefix); await this.db.pool.query('DELETE FROM deletions WHERE prefix = $1 AND created_at = $2', [prefix, created_at]) }
    for (const { id: account } of (await this.db.pool.query('SELECT id FROM accounts')).rows) {
      const old = await this.db.as(account, async q => (await q.query("DELETE FROM audio WHERE (document_id, key) IN (SELECT document_id, key FROM audio WHERE used_at < now() - make_interval(days => $1) LIMIT 500) RETURNING document_id, key", [speechDays])).rows)
      for (const a of old) await this.objects.removeAll(this.speechName(account, a.document_id, a.key))
    }
    return rows.length
  }
}

/** Counts speech against a monthly allowance. Time is held before the work and corrected after it. */
export class Ledger {
  readonly #db: Database
  constructor(db: Database) { this.#db = db }
  async hold(account: string, key: string, ms: number, characters: number, limitMs: number, at = month()): Promise<void> {
    await this.#db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 2))', [account])
      if ((await q.query('SELECT 1 FROM ledger WHERE month = $1 AND key = $2', [at, key])).rowCount) return
      const { rows: [{ used }] } = await q.query('SELECT coalesce(sum(ms), 0)::bigint AS used FROM ledger WHERE month = $1', [at])
      if (Number(used) + ms > limitMs) throw new CloudError(402, 'allowance_used', 'You have used this month’s listening allowance. Speech already made still plays. Nothing extra is charged.')
      await q.query("INSERT INTO ledger (account_id, month, key, ms, characters, state) VALUES ($1,$2,$3,$4,$5,'held')", [account, at, key, ms, characters])
    })
  }
  async use(account: string, key: string, ms: number, characters: number, at = month()): Promise<void> { await this.#db.as(account, q => q.query("INSERT INTO ledger (account_id, month, key, ms, characters, state) VALUES ($1,$2,$3,$4,$5,'used') ON CONFLICT (account_id, month, key) DO UPDATE SET ms = excluded.ms, characters = excluded.characters, state = 'used' WHERE ledger.state = 'held'", [account, at, key, ms, characters])) }
  async release(account: string, key: string, at = month()): Promise<void> { await this.#db.as(account, q => q.query("DELETE FROM ledger WHERE month = $1 AND key = $2 AND state = 'held'", [at, key])) }
  usedMs(account: string, at = month()): Promise<number> { return this.#db.as(account, async q => Number((await q.query('SELECT coalesce(sum(ms), 0) AS n FROM ledger WHERE month = $1', [at])).rows[0].n)) }
  /** Holds left by a worker that stopped. */
  async sweep(): Promise<void> { await this.#db.system(q => q.query("DELETE FROM ledger WHERE state = 'held' AND at < now() - interval '1 hour'")) }
}

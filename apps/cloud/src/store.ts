// SPDX-License-Identifier: AGPL-3.0-only
/** One account's books. Every method takes the account, and runs where only its rows can be seen. */
import { randomUUID } from 'node:crypto'
import { buildDocument, canReread, improves, movesTo, READER_VERSION, sha256, type AudreDocument, type RawDocument } from '@audre/document-format'
import { ASSISTANT, newer, Settings, settled, time, type Annotation, type DocumentSummary, type SyncBook } from '@audre/library'
import { packWav, unpackWav } from '@audre/tts-contract'
import { CloudError, noRoom } from './accounts.ts'
import type { Database, Query } from './db.ts'
import { storage } from './jobs.ts'
import type { ObjectStore } from './objects.ts'

export const PROVIDER = 'audre-cloud'
const iso = (d: Date | null) => d ? d.toISOString() : null
const summary = (r: any): DocumentSummary => ({ id: r.id, revision: r.revision, title: r.title, author: r.author, language: r.language, sourceName: r.source_name, sourceUrl: r.source_url, hasCover: r.cover !== null, sentenceCount: r.sentence_count, characterCount: r.character_count, createdAt: iso(r.created_at)!, openedAt: iso(r.opened_at), position: r.position, tags: r.tags, folder: r.folder, older: r.reading < READER_VERSION && canReread({ sourceName: r.source_name, sourceUrl: r.source_url }) })
const note = (r: any): Annotation => ({ id: r.id, documentId: r.document_id, kind: r.kind, sentence: r.sentence, endSentence: r.end_sentence, note: r.note, createdAt: iso(r.created_at)! })
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
/** Until the end of the transaction. */
const BLOCKED_TOO = "SELECT set_config('audre.blocked', 'on', true)"
const MOST_NOTES = 20_000, NOTE_BYTES = 10e6
export const month = (at = new Date()) => at.toISOString().slice(0, 7)

export class Store {
  readonly db: Database; readonly objects: ObjectStore
  constructor(db: Database, objects: ObjectStore) { this.db = db; this.objects = objects }
  folder(account: string, id: string): string { return `a/${account}/d/${id}/` }

  async settings(account: string): Promise<Settings> {
    const { rows: [a] } = await this.db.as(account, q => q.query("SELECT settings, (SELECT coalesce(jsonb_agg(config ORDER BY created_at), '[]') FROM services WHERE id <> $2) AS own, (SELECT config FROM services WHERE id = $2) AS assistant FROM accounts WHERE id = $1", [account, ASSISTANT])), chosen = a?.settings?.provider
    return Settings.parse({ ...a?.settings, provider: a?.own.some((s: { id: string }) => s.id === chosen) ? chosen : PROVIDER, remoteProviders: a?.own ?? [], assistant: a?.assistant ?? null, sync: null, modelVariant: 'standard' })
  }
  /** Only what changes is written, so two changes at the same moment both last. */
  async saveSettings(account: string, { remoteProviders: _own, assistant: _assistant, sync: _sync, modelVariant: _variant, ...change }: Partial<Settings>): Promise<Settings> { await this.db.pool.query('UPDATE accounts SET settings = settings || $2::jsonb WHERE id = $1', [account, JSON.stringify(change)]); return this.settings(account) }

  async storage(account: string, q?: Query): Promise<number> {
    return q ? storage(q) : this.db.as(account, storage)
  }
  /** The files are written first and the row last, so a listed book is always complete. */
  async add(account: string, raw: RawDocument, source: { name: string; file: Uint8Array; url?: string | undefined }, limitBytes: number, id: string = randomUUID(), signal?: AbortSignal, /** Read differently this time, so the same file may give another book. */ again = false): Promise<{ summary: DocumentSummary; existing: boolean }> {
    const document = buildDocument(raw), fileHash = sha256(source.file), text = Buffer.from(JSON.stringify(document)), assets = new Map([...(raw.assets ?? []), ...(raw.cover ? [raw.cover] : [])].map(a => [a.name, a])), folder = this.folder(account, id)
    const same = async (q: Query) => {
      await q.query(BLOCKED_TOO); const twins = (await q.query('SELECT * FROM documents WHERE revision = $1 OR (file_hash = $2 AND (blocked_at IS NOT NULL OR NOT $3))', [document.revision, fileHash, again])).rows
      if (twins.some(t => t.blocked_at)) throw new CloudError(403, 'blocked', 'This book was blocked after a complaint about it, so it cannot be added. The message we sent you says what you can do.')
      return twins[0]
    }
    const found = await this.db.as(account, same); if (found) return { summary: summary(found), existing: true }
    const bytes = text.length + source.file.length + [...assets.values()].reduce((n, a) => n + a.data.length, 0)
    if (await this.storage(account) + bytes > limitBytes) throw noRoom(limitBytes)
    // Listed for deletion until the row exists, in case this process stops part way.
    await this.db.pool.query("INSERT INTO deletions (prefix, created_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT DO NOTHING", [folder])
    await this.objects.put(`${folder}text`, text, 'application/json'); await this.objects.put(`${folder}original`, source.file)
    for (const a of assets.values()) { signal?.throwIfAborted(); await this.objects.put(`${folder}asset/${sha256(a.name)}`, a.data, a.mime) }
    return this.db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [account])
      const twin = await same(q); if (twin) { await q.query('UPDATE deletions SET created_at = now() WHERE prefix = $1', [folder]); return { summary: summary(twin), existing: true } }
      if (await this.storage(account, q) + bytes > limitBytes) throw noRoom(limitBytes)
      const { rows: [row] } = await q.query('INSERT INTO documents (account_id, id, revision, file_hash, title, author, language, source_name, source_url, cover, sentence_count, character_count, bytes, reading) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *',
        [account, id, document.revision, fileHash, document.title, document.author ?? '', document.language, source.name.slice(0, 255), source.url ?? null, raw.cover?.name ?? null, document.sentenceCount, document.characterCount, bytes, raw.reading ?? READER_VERSION])
      for (const a of assets.values()) await q.query('INSERT INTO assets VALUES ($1,$2,$3,$4)', [account, id, a.name, a.mime])
      await q.query('DELETE FROM deletions WHERE prefix = $1', [folder]); return { summary: summary(row), existing: false }
    })
  }
  /** Puts a better reading of the same file in place of the old one. The title, place and notes stay. */
  async reread(account: string, id: string, raw: RawDocument, limitBytes: number): Promise<boolean> {
    const next = buildDocument(raw), text = Buffer.from(JSON.stringify(next)), folder = this.folder(account, id)
    return this.db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [account])
      if (!(await q.query('UPDATE documents SET reading = $2 WHERE id = $1', [id, READER_VERSION])).rowCount || (await q.query('SELECT 1 FROM documents WHERE revision = $1', [next.revision])).rowCount) return false
      const before = await this.objects.get(`${folder}text`), old: AudreDocument | undefined = before && JSON.parse(before.toString('utf8')); if (!before || !old || !improves(old, next)) return false
      const have = new Set((await q.query('SELECT name FROM assets WHERE document_id = $1', [id])).rows.map(r => r.name)), assets = [...new Map([...(raw.assets ?? []), ...(raw.cover ? [raw.cover] : [])].map(a => [a.name, a])).values()].filter(a => !have.has(a.name))
      const more = text.length - before.length + assets.reduce((n, a) => n + a.data.length, 0); if (more > 0 && await this.storage(account, q) + more > limitBytes) throw noRoom(limitBytes)
      const to = movesTo(old, next)
      await q.query('UPDATE documents SET revision = $2, language = $3, sentence_count = $4, character_count = $5, bytes = bytes + $6 WHERE id = $1', [id, next.revision, next.language, next.sentenceCount, next.characterCount, more])
      await q.query('UPDATE documents SET position = $2 WHERE id = $1 AND position > 0', [id, to((await q.query('SELECT position FROM documents WHERE id = $1', [id])).rows[0].position)])
      for (const n of (await q.query('SELECT id, sentence, end_sentence FROM annotations WHERE document_id = $1', [id])).rows) await q.query('UPDATE annotations SET sentence = $2, end_sentence = $3 WHERE id = $1', [n.id, to(n.sentence), Math.max(to(n.sentence), to(n.end_sentence))])
      for (const a of assets) { await this.objects.put(`${folder}asset/${sha256(a.name)}`, a.data, a.mime); await q.query('INSERT INTO assets VALUES ($1,$2,$3,$4)', [account, id, a.name, a.mime]) }
      // Last, so that a fault before this leaves the old reading whole.
      await this.objects.put(`${folder}text`, text, 'application/json'); return true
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
    const name = `cover-${randomUUID()}.${image.extension}`
    await this.db.as(account, async q => { await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 1))', [account]); if (await this.storage(account, q) + image.data.length > limitBytes) throw noRoom(limitBytes); await this.objects.put(`${this.folder(account, id)}asset/${sha256(name)}`, image.data, image.mime); await q.query('INSERT INTO assets VALUES ($1,$2,$3,$4)', [account, id, name, image.mime]); await q.query('UPDATE documents SET cover = $2, bytes = bytes + $3 WHERE id = $1', [id, name, image.data.length]) })
  }
  async update(account: string, id: string, c: { title?: string | undefined; author?: string | undefined; tags?: string[] | undefined; folder?: string | undefined }, at: Date | null = new Date()): Promise<DocumentSummary> { await this.db.as(account, q => q.query('UPDATE documents SET title = coalesce($2, title), author = coalesce($3, author), tags = coalesce($4, tags), details_at = $5, folder = coalesce($6, folder) WHERE id = $1', [id, c.title ?? null, c.author ?? null, c.tags ? [...new Set(c.tags)].sort() : null, at, c.folder ?? null])); return this.get(account, id) }
  async opened(account: string, id: string): Promise<void> { await this.db.as(account, q => q.query('UPDATE documents SET opened_at = now() WHERE id = $1', [id])) }
  /** After a complaint, or once it is settled. Audiobooks made from the book go, and work on it stops. */
  async block(account: string, id: string, blocked: boolean): Promise<boolean> {
    return UUID.test(id) && this.db.as(account, async q => {
      await q.query(BLOCKED_TOO); if (!(await q.query('UPDATE documents SET blocked_at = CASE WHEN $2 THEN now() END WHERE id = $1 AND (blocked_at IS NOT NULL) <> $2', [id, blocked])).rowCount) return false
      if (blocked) { await q.query('DELETE FROM jobs WHERE document_id = $1', [id]); await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [`${this.folder(account, id)}export/`]) }
      return true
    })
  }
  blocked(account: string): Promise<{ id: string; title: string; at: string }[]> { return this.db.as(account, async q => { await q.query(BLOCKED_TOO); return (await q.query('SELECT id, title, blocked_at FROM documents WHERE blocked_at IS NOT NULL ORDER BY blocked_at DESC')).rows.map(r => ({ id: r.id, title: r.title, at: iso(r.blocked_at)! })) }) }
  async remove(account: string, id: string): Promise<void> { await this.db.as(account, async q => { if ((await q.query('DELETE FROM documents WHERE id = $1', [id])).rowCount) await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [this.folder(account, id)]) }) }
  /** The newest report wins, so a device that was offline cannot move the place back. */
  async setPosition(account: string, id: string, sentence: number, at = new Date()): Promise<void> { await this.db.as(account, q => q.query('UPDATE documents SET position = $2, position_at = $3 WHERE id = $1 AND (position_at IS NULL OR position_at <= $3)', [id, sentence, at])) }

  annotations(account: string, id: string): Promise<Annotation[]> { return this.db.as(account, async q => (await q.query('SELECT * FROM annotations WHERE document_id = $1 ORDER BY sentence, created_at', [id])).rows.map(note)) }
  annotate(account: string, a: Omit<Annotation, 'id' | 'createdAt'> & Partial<Annotation>): Promise<Annotation> { return this.db.as(account, async q => { const made = note((await q.query('INSERT INTO annotations (account_id, document_id, id, kind, sentence, end_sentence, note, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,coalesce($8, now())) RETURNING *', [account, a.documentId, a.id ?? randomUUID(), a.kind, a.sentence, a.endSentence, a.note, a.createdAt ?? null])).rows[0]); await this.#fewNotes(q, account); return made }) }
  async setNote(account: string, id: string, annotation: string, text: string): Promise<boolean> { return UUID.test(annotation) && !!(await this.db.as(account, async q => { const r = await q.query('UPDATE annotations SET note = $3, updated_at = now() WHERE id = $2 AND document_id = $1', [id, annotation, text]); await this.#fewNotes(q, account); return r })).rowCount }
  /** Generous for a person, and too little to fill a disk. Checked after a change and before it is kept. */
  async #fewNotes(q: Query, account: string): Promise<void> {
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 8))', [account])
    const { rows: [r] } = await q.query('SELECT (SELECT count(*) FROM annotations) AS n, (SELECT coalesce(sum(octet_length(note)), 0) FROM annotations) AS size, (SELECT count(*) FROM removed_notes) AS gone')
    if (Number(r.n) > MOST_NOTES || Number(r.gone) > MOST_NOTES * 2 || Number(r.size) > NOTE_BYTES) throw new CloudError(413, 'notes_full', `An account can hold ${MOST_NOTES.toLocaleString('en-US')} notes and ${NOTE_BYTES / 1e6} MB of text in them. Remove some first.`)
  }
  async removeAnnotation(account: string, id: string, annotation: string): Promise<boolean> { return UUID.test(annotation) && !!(await this.db.as(account, q => q.query('WITH gone AS (DELETE FROM annotations WHERE id = $2 AND document_id = $1 RETURNING account_id, document_id, id, kind) INSERT INTO removed_notes SELECT * FROM gone ON CONFLICT (account_id, document_id, id) DO UPDATE SET removed_at = now()', [id, annotation]))).rowCount }

  // Sync
  async #syncState(q: Query, revisions?: string[]): Promise<SyncBook[]> {
    const books = (await q.query('SELECT * FROM documents WHERE $1::text[] IS NULL OR revision = ANY($1)', [revisions ?? null])).rows, ids = books.map(b => b.id), notes = new Map<string, SyncBook['notes']>(ids.map(id => [id, []]))
    for (const r of (await q.query('SELECT * FROM annotations WHERE document_id = ANY($1)', [ids])).rows) notes.get(r.document_id)!.push({ id: r.id, kind: r.kind, sentence: r.sentence, endSentence: r.end_sentence, note: r.note, createdAt: time(r.created_at), updatedAt: time(r.updated_at ?? r.created_at), removed: false })
    for (const r of (await q.query('SELECT * FROM removed_notes WHERE document_id = ANY($1)', [ids])).rows) notes.get(r.document_id)!.push({ id: r.id, kind: r.kind, sentence: 0, endSentence: 0, note: '', createdAt: time(r.removed_at), updatedAt: time(r.removed_at), removed: true })
    return books.map(b => ({ id: b.id, revision: b.revision, sentenceCount: b.sentence_count, title: b.title, author: b.author, tags: b.tags, folder: b.folder, detailsAt: time(b.details_at), position: b.position, positionAt: time(b.position_at), notes: notes.get(b.id)! }))
  }
  syncState(account: string): Promise<SyncBook[]> { return this.db.as(account, q => this.#syncState(q)) }
  /** Takes over whatever is newer. Two devices reporting together take turns. */
  async mergeSync(account: string, books: SyncBook[]): Promise<void> {
    await this.db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 4))', [account])
      const own = new Map((await this.#syncState(q, books.map(b => b.revision))).map(b => [b.revision, b]))
      for (const incoming of books.map(settled)) {
        const mine = own.get(incoming.revision); if (!mine) continue
        const change = newer(mine, incoming), { id } = mine
        if (change.details) await q.query('UPDATE documents SET title = $2, author = $3, tags = $4, details_at = $5, folder = coalesce($6, folder) WHERE id = $1', [id, incoming.title, incoming.author, [...new Set(incoming.tags)].sort(), incoming.detailsAt, incoming.folder ?? null])
        if (change.position) await q.query('UPDATE documents SET position = $2, position_at = $3 WHERE id = $1', [id, incoming.position, incoming.positionAt])
        for (const n of change.notes) {
          await q.query('DELETE FROM removed_notes WHERE document_id = $1 AND id = $2', [id, n.id])
          if (n.removed) { await q.query('DELETE FROM annotations WHERE document_id = $1 AND id = $2', [id, n.id]); await q.query('INSERT INTO removed_notes VALUES ($1,$2,$3,$4,$5)', [account, id, n.id, n.kind, n.updatedAt]) }
          else await q.query('INSERT INTO annotations VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (account_id, id) DO UPDATE SET kind = excluded.kind, sentence = excluded.sentence, end_sentence = excluded.end_sentence, note = excluded.note, updated_at = excluded.updated_at WHERE annotations.document_id = excluded.document_id', [account, id, n.id, n.kind, n.sentence, n.endSentence, n.note, n.createdAt, n.updatedAt])
        }
      }
      await this.#fewNotes(q, account)
    })
  }

  // Speech already made
  speechName(account: string, id: string, key: string): string { return `${this.folder(account, id)}speech/${key}.wav` }
  async speech(account: string, id: string, key: string): Promise<Buffer | undefined> {
    const known = await this.db.as(account, q => q.query("UPDATE audio SET used_at = now() WHERE document_id = $1 AND key = $2 RETURNING 1", [id, key]))
    const file = known.rowCount ? await this.objects.get(this.speechName(account, id, key)) : undefined
    // A damaged file counts as missing, and is made again.
    const wav = file && unpackWav(file); return wav && Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength)
  }
  async saveSpeech(account: string, id: string, key: string, wav: Uint8Array): Promise<void> {
    const name = this.speechName(account, id, key), file = packWav(wav); await this.objects.put(name, file)
    try { await this.db.as(account, q => q.query('INSERT INTO audio (account_id, document_id, key, bytes) VALUES ($1,$2,$3,$4) ON CONFLICT (account_id, document_id, key) DO UPDATE SET used_at = now(), bytes = excluded.bytes', [account, id, key, file.length])) }
    // The book was deleted while its speech was being made.
    catch (e) { await this.objects.removeAll(name); throw (e as { code?: string }).code === '23503' ? new CloudError(404, 'not_found', 'That document was deleted.') : e }
  }

  /** Speech is kept for a month, unless the disk is filling up. Making it again takes a moment and is not counted twice. */
  async #speechDays(): Promise<number> { const room = await this.objects.room?.(); return !room || room.free > room.all * 0.2 ? 30 : room.free > room.all * 0.1 ? 7 : 1 }
  /** Files whose rows are gone, and speech nobody has played lately. */
  async sweep(speechDays?: number): Promise<number> {
    speechDays ??= await this.#speechDays()
    // At once, and an hour later again: work that was just being stopped may still have written a file. The time is compared as text, because a Date drops its last digits.
    const { rows } = await this.db.pool.query('SELECT prefix, created_at::text, again FROM deletions WHERE created_at <= now() ORDER BY created_at LIMIT 100')
    for (const { prefix, created_at, again } of rows) { await this.objects.removeAll(prefix); await this.db.pool.query(again ? 'DELETE FROM deletions WHERE prefix = $1 AND created_at = $2' : "UPDATE deletions SET again = true, created_at = now() + interval '1 hour' WHERE prefix = $1 AND created_at = $2", [prefix, created_at]) }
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
      if (!limitMs) throw noRoom(0)
      if (Number(used) + ms > limitMs) throw new CloudError(402, 'allowance_used', 'You have used this month’s listening allowance. Speech already made still plays. Nothing extra is charged.')
      await q.query("INSERT INTO ledger (account_id, month, key, ms, characters, state) VALUES ($1,$2,$3,$4,$5,'held')", [account, at, key, ms, characters])
    })
  }
  async use(account: string, key: string, ms: number, characters: number, at = month()): Promise<void> { await this.#db.as(account, q => q.query("INSERT INTO ledger (account_id, month, key, ms, characters, state) VALUES ($1,$2,$3,$4,$5,'used') ON CONFLICT (account_id, month, key) DO UPDATE SET ms = excluded.ms, characters = excluded.characters, state = 'used' WHERE ledger.state = 'held'", [account, at, key, ms, characters])) }
  async release(account: string, key: string, at = month()): Promise<void> { await this.#db.as(account, q => q.query("DELETE FROM ledger WHERE month = $1 AND key = $2 AND state = 'held'", [at, key])) }
  usedMs(account: string, at = month()): Promise<number> { return this.#db.as(account, async q => Number((await q.query('SELECT coalesce(sum(ms), 0) AS n FROM ledger WHERE month = $1', [at])).rows[0].n)) }
  /** Pages read from pictures, counted apart from speech. Reserved for the whole file, then corrected to what was read. */
  async holdPages(account: string, job: string, pages: number, limit: number, at = month()): Promise<void> {
    await this.#db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 5))', [account])
      const used = Number((await q.query('SELECT coalesce(sum(pages), 0) AS n FROM scan_pages WHERE month = $1 AND job <> $2', [at, job])).rows[0].n)
      if (used + pages > limit) throw new CloudError(402, 'scan_limit', `Reading pictures of pages is limited to ${limit.toLocaleString('en-US')} pages a month. You have ${Math.max(0, limit - used).toLocaleString('en-US')} left, and this file needs ${pages.toLocaleString('en-US')}. The free app on your own computer has no limit.`)
      await q.query('INSERT INTO scan_pages VALUES ($1,$2,$3,$4) ON CONFLICT (account_id, month, job) DO UPDATE SET pages = excluded.pages', [account, at, job, pages])
    })
  }
  async usePages(account: string, job: string, pages: number, at = month()): Promise<void> { await this.#db.as(account, q => q.query('UPDATE scan_pages SET pages = $3 WHERE month = $1 AND job = $2', [at, job, pages])) }
  /** Holds left by a worker that stopped. */
  async sweep(): Promise<void> { await this.#db.system(q => q.query("DELETE FROM ledger WHERE state = 'held' AND at < now() - interval '1 hour'")) }
}

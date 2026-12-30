// SPDX-License-Identifier: AGPL-3.0-only
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { buildDocument, canReread, improves, movesTo, READER_VERSION, sha256, type AudreDocument, type RawDocument } from '@audre/document-format'
import { Settings } from './settings.ts'
import { newer, settled, time, type SyncBook } from './sync.ts'

export * from './settings.ts'
export * from './backup.ts'
export type { BackupBook, BackupPart, RestoreLimits } from './backup-file.ts'
export * from './sync.ts'

/** Append only. Each entry runs once, in order, inside a transaction. */
const MIGRATIONS = [`
  CREATE TABLE documents (
    id TEXT PRIMARY KEY, revision TEXT NOT NULL, title TEXT NOT NULL, author TEXT NOT NULL DEFAULT '', language TEXT NOT NULL,
    source_name TEXT NOT NULL, source_url TEXT, content_hash TEXT NOT NULL, file_hash TEXT NOT NULL, cover TEXT,
    sentence_count INTEGER NOT NULL, character_count INTEGER NOT NULL, created_at TEXT NOT NULL, opened_at TEXT);
  CREATE TABLE assets (document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, name TEXT NOT NULL, mime TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (document_id, name));
  CREATE TABLE tags (document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, tag TEXT NOT NULL, PRIMARY KEY (document_id, tag));
  CREATE TABLE progress (document_id TEXT PRIMARY KEY REFERENCES documents ON DELETE CASCADE, sentence INTEGER NOT NULL, updated_at TEXT NOT NULL);
  CREATE TABLE annotations (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, kind TEXT NOT NULL CHECK (kind IN ('bookmark','highlight')),
    sentence INTEGER NOT NULL, end_sentence INTEGER NOT NULL, note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL);
  CREATE INDEX annotations_document ON annotations (document_id, sentence);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE audio (key TEXT PRIMARY KEY, bytes INTEGER NOT NULL, duration_ms REAL NOT NULL, used_at INTEGER NOT NULL);
  CREATE TABLE audio_use (key TEXT NOT NULL REFERENCES audio ON DELETE CASCADE, document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, PRIMARY KEY (key, document_id));
  CREATE TABLE exports (
    id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, options TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('queued','running','done','failed','cancelled')), done INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL DEFAULT 0,
    file TEXT, error TEXT, created_at TEXT NOT NULL);
  CREATE TABLE usage (provider TEXT NOT NULL, month TEXT NOT NULL, characters INTEGER NOT NULL, PRIMARY KEY (provider, month));
`, `
  ALTER TABLE documents ADD COLUMN details_at TEXT NOT NULL DEFAULT '';
  ALTER TABLE annotations ADD COLUMN updated_at TEXT NOT NULL DEFAULT '';
  CREATE TABLE removed_notes (document_id TEXT NOT NULL REFERENCES documents ON DELETE CASCADE, id TEXT NOT NULL, kind TEXT NOT NULL, removed_at TEXT NOT NULL, PRIMARY KEY (document_id, id));
  -- Books seen here and in the account. One that is missing on either side later was deleted there on purpose.
  CREATE TABLE synced (revision TEXT PRIMARY KEY);
`, `
  ALTER TABLE documents ADD COLUMN folder TEXT NOT NULL DEFAULT '';
`, `
  ALTER TABLE documents ADD COLUMN reading INTEGER NOT NULL DEFAULT 1;
`]

export interface DocumentSummary {
  id: string; revision: string; title: string; author: string; language: string; sourceName: string; sourceUrl: string | null
  hasCover: boolean; sentenceCount: number; characterCount: number; createdAt: string; openedAt: string | null
  position: number; tags: string[]
  /** A book is in one folder, or in none when this is empty. */
  folder: string
  /** Audre has learned to read files better since this one came. */
  older: boolean
}
export interface Annotation { id: string; documentId: string; kind: 'bookmark' | 'highlight'; sentence: number; endSentence: number; note: string; createdAt: string }
export type ExportStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'
export interface ExportJob { id: string; documentId: string; options: string; status: ExportStatus; done: number; total: number; file: string | null; error: string | null; createdAt: string }

type Row = Record<string, string | number | null>
const now = () => new Date().toISOString()

/** One person's library on one machine. Nothing in here uses the network. */
export class Library {
  readonly dir: string
  readonly db: DatabaseSync

  constructor(dir: string) {
    this.dir = dir
    for (const d of ['blobs', 'audio', 'exports']) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(join(dir, 'library.db'))
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
    const version = Number(this.#one('PRAGMA user_version')!['user_version'])
    if (version > MIGRATIONS.length) throw new Error('This library was made by a newer version of Audre. Update Audre to open it.')
    for (let v = version; v < MIGRATIONS.length; v++) this.transaction(() => { this.db.exec(MIGRATIONS[v]!); this.db.exec(`PRAGMA user_version = ${v + 1}`) })
  }
  close(): void { this.db.close() }

  transaction<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try { const result = work(); this.db.exec('COMMIT'); return result } catch (error) { this.db.exec('ROLLBACK'); throw error }
  }
  #run(sql: string, ...values: SQLInputValue[]) { return this.db.prepare(sql).run(...values) }
  #one(sql: string, ...values: SQLInputValue[]) { return this.db.prepare(sql).get(...values) as Row | undefined }
  #all(sql: string, ...values: SQLInputValue[]) { return this.db.prepare(sql).all(...values) as Row[] }

  // Blobs: files named by their own hash, so a path never comes from a book.
  blobPath(hash: string): string {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('Invalid content hash.')
    return join(this.dir, 'blobs', hash.slice(0, 2), hash)
  }
  putBlob(data: Uint8Array | string): string {
    const hash = sha256(data)
    writeAtomic(this.blobPath(hash), data)
    return hash
  }
  readBlob(hash: string): Buffer { return readFileSync(this.blobPath(hash)) }

  // Documents
  add(raw: RawDocument, source: { name: string; file: Uint8Array; url?: string }, /** Read differently this time, so the same file may give another book. */ again = false): { summary: DocumentSummary; existing: boolean } {
    const document = buildDocument(raw), file = sha256(source.file)
    // The file is compared too: a newer Audre may divide the same book into sentences differently.
    const same = this.#one('SELECT id FROM documents WHERE revision = ? OR (file_hash = ? AND ?)', document.revision, file, again ? 0 : 1)
    if (same) return { summary: this.get(String(same['id']))!, existing: true }
    const id = randomUUID(), content = this.putBlob(JSON.stringify(document)); this.putBlob(source.file)
    const assets = [...(raw.assets ?? []), ...(raw.cover ? [raw.cover] : [])].map(a => ({ ...a, hash: this.putBlob(a.data) }))
    this.transaction(() => {
      this.insertDocument({ id, revision: document.revision, title: document.title, author: document.author ?? '', language: document.language, source_name: source.name.slice(0, 255), source_url: source.url ?? null,
        content_hash: content, file_hash: file, cover: raw.cover?.name ?? null, sentence_count: document.sentenceCount, character_count: document.characterCount, created_at: now(), opened_at: null, reading: raw.reading ?? READER_VERSION })
      for (const a of assets) this.#run('INSERT OR IGNORE INTO assets VALUES (?,?,?,?)', id, a.name, a.mime, a.hash)
    })
    return { summary: this.get(id)!, existing: false }
  }
  /** Puts a better reading of the same file in place of the old one. The title, place and notes stay. */
  reread(id: string, raw: RawDocument): boolean {
    this.#run('UPDATE documents SET reading = ? WHERE id = ?', READER_VERSION, id)
    const old = this.content(id), next = buildDocument(raw); if (!old || !improves(old, next) || this.hasRevision(next.revision)) return false
    const to = movesTo(old, next), content = this.putBlob(JSON.stringify(next)), assets = [...(raw.assets ?? []), ...(raw.cover ? [raw.cover] : [])].map(a => ({ ...a, hash: this.putBlob(a.data) }))
    this.transaction(() => {
      this.#run('UPDATE documents SET revision = ?, content_hash = ?, language = ?, sentence_count = ?, character_count = ? WHERE id = ?', next.revision, content, next.language, next.sentenceCount, next.characterCount, id)
      for (const a of assets) this.#run('INSERT OR IGNORE INTO assets VALUES (?,?,?,?)', id, a.name, a.mime, a.hash)
      const place = this.#one('SELECT sentence FROM progress WHERE document_id = ?', id); if (place) this.#run('UPDATE progress SET sentence = ? WHERE document_id = ?', to(Number(place['sentence'])), id)
      for (const n of this.annotations(id)) this.#run('UPDATE annotations SET sentence = ?, end_sentence = ? WHERE id = ?', to(n.sentence), Math.max(to(n.sentence), to(n.endSentence)), n.id)
    })
    this.collect(); return true
  }
  insertDocument(row: Row): void {
    const columns = ['id', 'revision', 'title', 'author', 'language', 'source_name', 'source_url', 'content_hash', 'file_hash', 'cover', 'sentence_count', 'character_count', 'created_at', 'opened_at', 'folder', 'reading']
    this.#run(`INSERT INTO documents (${columns}) VALUES (${columns.map(() => '?')})`, ...columns.map(c => row[c] ?? (c === 'folder' ? '' : c === 'reading' ? 1 : null)))
  }
  #summary(row: Row): DocumentSummary {
    return {
      id: String(row['id']), revision: String(row['revision']), title: String(row['title']), author: String(row['author']), language: String(row['language']),
      sourceName: String(row['source_name']), sourceUrl: row['source_url'] as string | null, hasCover: row['cover'] !== null,
      sentenceCount: Number(row['sentence_count']), characterCount: Number(row['character_count']), createdAt: String(row['created_at']), openedAt: row['opened_at'] as string | null,
      position: Number(row['position'] ?? 0), tags: JSON.parse(String(row['tags'] ?? '[]')), folder: String(row['folder']),
      older: Number(row['reading']) < READER_VERSION && canReread({ sourceName: String(row['source_name']), sourceUrl: row['source_url'] as string | null }),
    }
  }
  static readonly #SELECT = `SELECT d.*, (SELECT sentence FROM progress p WHERE p.document_id = d.id) AS position,
    (SELECT json_group_array(tag) FROM (SELECT tag FROM tags t WHERE t.document_id = d.id ORDER BY tag)) AS tags FROM documents d`
  list(): DocumentSummary[] { return this.#all(`${Library.#SELECT} ORDER BY coalesce(d.opened_at, d.created_at) DESC`).map(r => this.#summary(r)) }
  get(id: string): DocumentSummary | undefined { const row = this.#one(`${Library.#SELECT} WHERE d.id = ?`, id); return row && this.#summary(row) }
  content(id: string): AudreDocument | undefined {
    const row = this.#one('SELECT content_hash FROM documents WHERE id = ?', id)
    return row && JSON.parse(this.readBlob(String(row['content_hash'])).toString('utf8'))
  }
  original(id: string): { name: string; path: string } | undefined {
    const row = this.#one('SELECT source_name, file_hash FROM documents WHERE id = ?', id)
    return row && { name: String(row['source_name']), path: this.blobPath(String(row['file_hash'])) }
  }
  asset(id: string, name: string): { mime: string; path: string } | undefined {
    const row = this.#one('SELECT mime, hash FROM assets WHERE document_id = ? AND name = ?', id, name)
    return row && { mime: String(row['mime']), path: this.blobPath(String(row['hash'])) }
  }
  coverName(id: string): string | undefined { return (this.#one('SELECT cover FROM documents WHERE id = ?', id)?.['cover'] as string | null) ?? undefined }
  setCover(id: string, image: { data: Uint8Array; mime: string; extension: string }): void {
    const name = `cover-${Date.now()}.${image.extension}`, hash = this.putBlob(image.data)
    this.transaction(() => { this.#run('INSERT INTO assets VALUES (?,?,?,?)', id, name, image.mime, hash); this.#run('UPDATE documents SET cover = ? WHERE id = ?', name, id) })
  }
  update(id: string, change: { title?: string | undefined; author?: string | undefined; tags?: string[] | undefined; folder?: string | undefined }, at = now()): void {
    this.transaction(() => {
      this.#run('UPDATE documents SET details_at = ? WHERE id = ?', at, id)
      if (change.title !== undefined) this.#run('UPDATE documents SET title = ? WHERE id = ?', change.title, id)
      if (change.author !== undefined) this.#run('UPDATE documents SET author = ? WHERE id = ?', change.author, id)
      if (change.folder !== undefined) this.#run('UPDATE documents SET folder = ? WHERE id = ?', change.folder, id)
      if (change.tags) { this.#run('DELETE FROM tags WHERE document_id = ?', id); for (const tag of new Set(change.tags)) this.#run('INSERT INTO tags VALUES (?,?)', id, tag) }
    })
  }
  opened(id: string): void { this.#run('UPDATE documents SET opened_at = ? WHERE id = ?', now(), id) }
  /** Removes the book, its audio and its files, unless another book shares them. */
  remove(id: string): void {
    const files = this.exports(id).map(e => e.id)
    this.#run('DELETE FROM documents WHERE id = ?', id)
    for (const file of files) rmSync(join(this.dir, 'exports', file), { recursive: true, force: true })
    this.collect()
  }
  /** Deletes blobs and audio that no document refers to any more. */
  collect(): void {
    for (const row of this.#all('SELECT key FROM audio WHERE key NOT IN (SELECT key FROM audio_use)')) this.#dropAudio(String(row['key']))
    const used = new Set(this.#all('SELECT content_hash h FROM documents UNION SELECT file_hash FROM documents UNION SELECT hash FROM assets').map(r => String(r['h'])))
    for (const dir of readdirSync(join(this.dir, 'blobs'))) for (const name of readdirSync(join(this.dir, 'blobs', dir))) {
      if (/^[0-9a-f]{64}$/.test(name) && !used.has(name)) rmSync(this.blobPath(name), { force: true })
    }
  }

  // Position and annotations
  setPosition(id: string, sentence: number, at = now()): void {
    // An older device cannot move a newer position backwards.
    this.#run('INSERT INTO progress VALUES (?,?,?) ON CONFLICT (document_id) DO UPDATE SET sentence = excluded.sentence, updated_at = excluded.updated_at WHERE excluded.updated_at >= progress.updated_at', id, sentence, at)
  }
  annotations(documentId: string): Annotation[] {
    return this.#all('SELECT * FROM annotations WHERE document_id = ? ORDER BY sentence, created_at', documentId).map(r => ({
      id: String(r['id']), documentId, kind: r['kind'] as Annotation['kind'], sentence: Number(r['sentence']), endSentence: Number(r['end_sentence']), note: String(r['note']), createdAt: String(r['created_at']) }))
  }
  annotate(a: Omit<Annotation, 'id' | 'createdAt'> & Partial<Pick<Annotation, 'id' | 'createdAt'>>): Annotation {
    const row = { id: a.id ?? randomUUID(), createdAt: a.createdAt ?? now(), ...a }
    this.#run('INSERT INTO annotations (id, document_id, kind, sentence, end_sentence, note, created_at) VALUES (?,?,?,?,?,?,?)', row.id, row.documentId, row.kind, row.sentence, row.endSentence, row.note, row.createdAt)
    return row as Annotation
  }
  setNote(documentId: string, id: string, note: string): boolean { return this.#run('UPDATE annotations SET note = ?, updated_at = ? WHERE id = ? AND document_id = ?', note, now(), id, documentId).changes > 0 }
  removeAnnotation(documentId: string, id: string): boolean {
    return this.transaction(() => { this.#run('INSERT OR REPLACE INTO removed_notes SELECT document_id, id, kind, ? FROM annotations WHERE id = ? AND document_id = ?', now(), id, documentId); return this.#run('DELETE FROM annotations WHERE id = ? AND document_id = ?', id, documentId).changes > 0 })
  }

  // Sync. The words of a book are never part of this.
  syncState(id?: string): SyncBook[] {
    const extra = new Map(this.#all('SELECT d.id, d.details_at, p.updated_at FROM documents d LEFT JOIN progress p ON p.document_id = d.id').map(r => [String(r['id']), r]))
    return (id ? [this.get(id)!] : this.list()).map(d => ({
      id: d.id, revision: d.revision, sentenceCount: d.sentenceCount, title: d.title, author: d.author, tags: d.tags, folder: d.folder, detailsAt: time(extra.get(d.id)!['details_at']), position: d.position, positionAt: time(extra.get(d.id)!['updated_at']),
      notes: [...this.#all('SELECT * FROM annotations WHERE document_id = ?', d.id).map(r => ({ id: String(r['id']), kind: r['kind'] as 'bookmark' | 'highlight', sentence: Number(r['sentence']), endSentence: Number(r['end_sentence']), note: String(r['note']), createdAt: time(r['created_at']) || new Date(0).toISOString(), updatedAt: time(r['updated_at']) || time(r['created_at']) || new Date(0).toISOString(), removed: false })),
        ...this.#all('SELECT * FROM removed_notes WHERE document_id = ?', d.id).map(r => ({ id: String(r['id']), kind: r['kind'] as 'bookmark' | 'highlight', sentence: 0, endSentence: 0, note: '', createdAt: time(r['removed_at']), updatedAt: time(r['removed_at']), removed: true }))],
    }))
  }
  /** Takes over whatever is newer. Books that are not here are left alone. */
  mergeSync(books: SyncBook[]): void {
    for (const incoming of books.map(settled)) this.transaction(() => {
      const row = this.#one('SELECT id FROM documents WHERE revision = ?', incoming.revision); if (!row) return
      const id = String(row['id']), change = newer(this.syncState(id)[0]!, incoming)
      if (change.details) { this.#run('UPDATE documents SET title = ?, author = ?, folder = coalesce(?, folder), details_at = ? WHERE id = ?', incoming.title, incoming.author, incoming.folder ?? null, incoming.detailsAt, id); this.#run('DELETE FROM tags WHERE document_id = ?', id); for (const tag of new Set(incoming.tags)) this.#run('INSERT INTO tags VALUES (?,?)', id, tag) }
      if (change.position) this.setPosition(id, incoming.position, incoming.positionAt)
      for (const n of change.notes) {
        this.#run('DELETE FROM removed_notes WHERE document_id = ? AND id = ?', id, n.id)
        if (n.removed) { this.#run('DELETE FROM annotations WHERE id = ? AND document_id = ?', n.id, id); this.#run('INSERT INTO removed_notes VALUES (?,?,?,?)', id, n.id, n.kind, n.updatedAt) }
        else this.#run('INSERT INTO annotations VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO UPDATE SET kind = excluded.kind, sentence = excluded.sentence, end_sentence = excluded.end_sentence, note = excluded.note, updated_at = excluded.updated_at WHERE document_id = excluded.document_id', n.id, id, n.kind, n.sentence, n.endSentence, n.note, n.createdAt, n.updatedAt)
      }
    })
  }
  synced(): Set<string> { return new Set(this.#all('SELECT revision FROM synced').map(r => String(r['revision']))) }
  markSynced(revision: string): void { this.#run('INSERT OR IGNORE INTO synced VALUES (?)', revision) }
  forgetSynced(): void { this.#run('DELETE FROM synced') }

  // Settings
  settings(): Settings { return Settings.parse(JSON.parse(String(this.#one("SELECT value FROM settings WHERE key = 'settings'")?.['value'] ?? '{}'))) }
  saveSettings(change: Partial<Settings>): Settings {
    const next = Settings.parse({ ...this.settings(), ...change })
    this.#run("INSERT INTO settings VALUES ('settings', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", JSON.stringify(next))
    return next
  }

  // Generated audio
  audioPath(key: string): string {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid audio key.')
    return join(this.dir, 'audio', key.slice(0, 2), `${key}.wav`)
  }
  findAudio(key: string, documentId: string): { path: string; durationMs: number } | undefined {
    const row = this.#one('SELECT duration_ms FROM audio WHERE key = ?', key)
    if (!row) return undefined
    const path = this.audioPath(key)
    if (!existsSync(path)) { this.#run('DELETE FROM audio WHERE key = ?', key); return undefined }
    this.#run('UPDATE audio SET used_at = ? WHERE key = ?', Date.now(), key)
    // Voice samples and speech for loose text belong to no book.
    this.#run('INSERT OR IGNORE INTO audio_use SELECT ?, id FROM documents WHERE id = ?', key, documentId)
    return { path, durationMs: Number(row['duration_ms']) }
  }
  saveAudio(key: string, documentId: string, wav: Uint8Array, durationMs: number): string {
    const path = this.audioPath(key)
    writeAtomic(path, wav)
    this.transaction(() => {
      this.#run('INSERT OR REPLACE INTO audio VALUES (?,?,?,?)', key, wav.length, durationMs, Date.now())
      // The book may have been deleted while its audio was being made.
      this.#run('INSERT OR IGNORE INTO audio_use SELECT ?, id FROM documents WHERE id = ?', key, documentId)
    })
    return path
  }
  audioUsage(documentId?: string): { files: number; bytes: number } {
    const row = documentId ? this.#one('SELECT count(*) n, coalesce(sum(bytes),0) b FROM audio JOIN audio_use USING (key) WHERE document_id = ?', documentId) : this.#one('SELECT count(*) n, coalesce(sum(bytes),0) b FROM audio')
    return { files: Number(row!['n']), bytes: Number(row!['b']) }
  }
  /** Oldest first, never touching audio used in the last few minutes. */
  trimAudio(maxBytes: number, protectSince = Date.now() - 10 * 60_000): void {
    let { bytes } = this.audioUsage()
    if (bytes <= maxBytes) return
    for (const row of this.#all('SELECT key, bytes FROM audio WHERE used_at < ? ORDER BY used_at', protectSince)) {
      if (bytes <= maxBytes * 0.9) break
      this.#dropAudio(String(row['key'])); bytes -= Number(row['bytes'])
    }
  }
  purgeAudio(documentId?: string): void {
    if (documentId) { this.#run('DELETE FROM audio_use WHERE document_id = ?', documentId); this.collect() }
    else for (const row of this.#all('SELECT key FROM audio')) this.#dropAudio(String(row['key']))
  }
  #dropAudio(key: string): void { this.#run('DELETE FROM audio WHERE key = ?', key); rmSync(this.audioPath(key), { force: true }) }

  // Spending guard for remote providers
  usage(provider: string, month = now().slice(0, 7)): number { return Number(this.#one('SELECT characters FROM usage WHERE provider = ? AND month = ?', provider, month)?.['characters'] ?? 0) }
  /** Reserves before the request, in one statement, so parallel requests cannot pass the limit together. */
  reserve(provider: string, characters: number, limit: number, month = now().slice(0, 7)): boolean {
    this.#run('INSERT OR IGNORE INTO usage VALUES (?,?,0)', provider, month)
    return this.#run('UPDATE usage SET characters = characters + ? WHERE provider = ? AND month = ? AND characters + ? <= ?', characters, provider, month, characters, limit).changes > 0
  }
  refund(provider: string, characters: number, month = now().slice(0, 7)): void { this.#run('UPDATE usage SET characters = max(0, characters - ?) WHERE provider = ? AND month = ?', characters, provider, month) }

  // Exports
  #job(r: Row): ExportJob { return { id: String(r['id']), documentId: String(r['document_id']), options: String(r['options']), status: r['status'] as ExportStatus, done: Number(r['done']), total: Number(r['total']), file: r['file'] as string | null, error: r['error'] as string | null, createdAt: String(r['created_at']) } }
  exports(documentId?: string): ExportJob[] { return (documentId ? this.#all('SELECT * FROM exports WHERE document_id = ? ORDER BY created_at DESC', documentId) : this.#all('SELECT * FROM exports ORDER BY created_at DESC')).map(r => this.#job(r)) }
  export(id: string): ExportJob | undefined { const r = this.#one('SELECT * FROM exports WHERE id = ?', id); return r && this.#job(r) }
  createExport(documentId: string, options: string): ExportJob { const id = randomUUID(); this.#run("INSERT INTO exports (id, document_id, options, status, created_at) VALUES (?,?,?,'queued',?)", id, documentId, options, now()); return this.export(id)! }
  updateExport(id: string, c: Partial<Pick<ExportJob, 'status' | 'done' | 'total' | 'file' | 'error'>>): void {
    for (const key of ['status', 'done', 'total', 'file', 'error'] as const) if (c[key] !== undefined) this.#run(`UPDATE exports SET ${key} = ? WHERE id = ?`, c[key], id)
  }
  removeExport(id: string): void { if (this.#run('DELETE FROM exports WHERE id = ?', id).changes) rmSync(join(this.dir, 'exports', id), { recursive: true, force: true }) }

  /** Everything a backup needs besides the blobs. */
  dump(only?: string): { documents: Row[]; assets: Row[]; tags: Row[]; progress: Row[]; annotations: Row[] } {
    const from = (table: string, column = 'document_id') => only ? this.#all(`SELECT * FROM ${table} WHERE ${column} = ?`, only) : this.#all(`SELECT * FROM ${table}`)
    return { documents: from('documents', 'id'), assets: from('assets'), tags: from('tags'), progress: from('progress'), annotations: from('annotations') }
  }
  addAsset(row: { document_id: string; name: string; mime: string; hash: string }): void { this.#run('INSERT INTO assets VALUES (?,?,?,?)', row.document_id, row.name, row.mime, row.hash) }
  hasRevision(revision: string): boolean { return !!this.#one('SELECT 1 x FROM documents WHERE revision = ?', revision) }
}

function writeAtomic(path: string, data: Uint8Array | string): void {
  if (existsSync(path) && statSync(path).size === (typeof data === 'string' ? Buffer.byteLength(data) : data.length)) return
  mkdirSync(join(path, '..'), { recursive: true, mode: 0o700 })
  const temporary = `${path}.${randomUUID()}.tmp`
  writeFileSync(temporary, data, { mode: 0o600 }); renameSync(temporary, path)
}

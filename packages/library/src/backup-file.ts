// SPDX-License-Identifier: AGPL-3.0-only
/** Reads a backup without a library, a database or a disk, so that a stranger's can be opened where there is none. */
import { isDocument, sha256, type RawSection } from '@audre/document-format'
import { strFromU8, unzipSync } from 'fflate'
import { z } from 'zod'
import { time, type SyncBook } from './sync.ts'

/**
 * A backup is a zip: audre-backup.json plus blobs/<sha256>. Audio is left out
 * because it can be made again, and API keys are never included.
 */
const hash = z.string().regex(/^[0-9a-f]{64}$/), id = z.uuid(), index = z.number().int().min(0)
const Manifest = z.object({
  format: z.literal('audre-backup'), version: z.literal(1), createdAt: z.string(), settings: z.record(z.string(), z.unknown()),
  documents: z.array(z.object({ id, revision: hash, title: z.string(), author: z.string(), language: z.string(), source_name: z.string(), source_url: z.string().nullable(), content_hash: hash, file_hash: hash, cover: z.string().nullable(), sentence_count: index, character_count: index, created_at: z.string(), opened_at: z.string().nullable(), folder: z.string().max(100).default(''), reading: index.default(1) })),
  assets: z.array(z.object({ document_id: id, name: z.string().regex(/^[\w.-]+$/), mime: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']), hash })),
  tags: z.array(z.object({ document_id: id, tag: z.string() })),
  progress: z.array(z.object({ document_id: id, sentence: index, updated_at: z.string() })),
  annotations: z.array(z.object({ id, document_id: id, kind: z.enum(['bookmark', 'highlight']), sentence: index, end_sentence: index, note: z.string(), created_at: z.string() })),
})

export type Manifest = z.infer<typeof Manifest>
export interface RestoreLimits { /** Bytes, once unpacked. */ total?: number; manifest?: number }

export function openBackup(data: Uint8Array, limits: RestoreLimits = {}): { manifest: Manifest; /** Calls back once for each file, checked against its own name. */ each: (hashes: Iterable<string>, use: (hash: string, bytes: Uint8Array) => void) => void } {
  const { total = Math.max(2e9, data.length * 20), manifest: longest = 200e6 } = limits, bad = (cause?: unknown) => new Error('This is not a valid Audre backup.', { cause }), sizes = new Map<string, number>()
  let manifest: Manifest
  try {
    const files = unzipSync(data, { filter: f => { sizes.set(f.name, f.originalSize); if (sizes.size > 300_000) throw bad(); return f.name === 'audre-backup.json' && f.originalSize <= longest } })
    manifest = Manifest.parse(JSON.parse(strFromU8(files['audre-backup.json']!)))
  } catch (cause) { throw bad(cause) }
  /** Each file once, checked against its own name. */
  const each = (hashes: Iterable<string>, use: (hash: string, bytes: Uint8Array) => void) => {
    const names = [...new Set(hashes)].map(h => `blobs/${h}`)
    if (names.reduce((n, name) => n + (sizes.get(name) ?? 0), 0) > total) throw new Error('This backup is too large to open here.')
    while (names.length) {
      const now = new Set<string>(); let bytes = 0; while (names.length && (!now.size || bytes + (sizes.get(names[0]!) ?? 0) <= 64e6)) { const name = names.shift()!; now.add(name); bytes += sizes.get(name) ?? 0 }
      let files: Record<string, Uint8Array>; try { files = unzipSync(data, { filter: f => now.has(f.name) }) } catch (cause) { throw bad(cause) }
      for (const name of now) { const hash = name.slice(6), b = files[name]; if (!b || sha256(b) !== hash) throw new Error('This backup is damaged: a file is missing or was changed.'); use(hash, b) }
    }
  }
  return { manifest, each }
}

/** A book out of a backup, with its notes and place. */
export interface BackupBook { title: string; author: string; language: string; sections: RawSection[]; warnings: string[]; assets: { name: string; mime: string; data: Uint8Array }[]; cover: string | null; name: string; file: Uint8Array; url: string | null; tags: string[]; folder: string; /** Which `READER_VERSION` read it. */ reading: number; sync: SyncBook }
export interface BackupPart { books: BackupBook[]; /** Where to go on, or null after the last book. */ next: number | null }
/**
 * The books from number `from` on, as many as fit in `part` bytes. The first part checks the whole backup, so that a
 * damaged one is refused before anything is added.
 */
export function readBackup(data: Uint8Array, from = 0, { part = 64e6, ...limits }: RestoreLimits & { part?: number } = {}): BackupPart {
  const { manifest, each } = openBackup(data, limits), assets = new Map<string, Manifest['assets']>(); for (const a of manifest.assets) assets.set(a.document_id, [...assets.get(a.document_id) ?? [], a])
  const damaged = () => new Error('This backup is damaged: a book in it cannot be read.'), text = (bytes: Uint8Array, sentences: number) => { let t: unknown; try { t = JSON.parse(strFromU8(bytes)) } catch { /* refused below */ } if (!isDocument(t) || t.sentenceCount !== sentences) throw damaged(); return t }
  if (!from) { const counts = new Map(manifest.documents.map(d => [d.content_hash, d.sentence_count])); each([...manifest.documents.flatMap(d => [d.content_hash, d.file_hash]), ...manifest.assets.map(a => a.hash)], (hash, bytes) => { const n = counts.get(hash); if (n !== undefined) text(bytes, n) }) }
  const books: BackupBook[] = []; let at = from, size = 0
  for (; at < manifest.documents.length && size < part; at++) {
    const d = manifest.documents[at]!, own = assets.get(d.id) ?? [], files = new Map<string, Uint8Array>(); each([d.content_hash, d.file_hash, ...own.map(a => a.hash)], (hash, bytes) => { files.set(hash, bytes); size += bytes.length })
    const { language, sections, warnings } = text(files.get(d.content_hash)!, d.sentence_count), place = manifest.progress.find(p => p.document_id === d.id), first = new Date(0).toISOString()
    books.push({
      title: d.title, author: d.author, language, sections, warnings, assets: own.map(a => ({ name: a.name, mime: a.mime, data: files.get(a.hash)! })), cover: d.cover, name: d.source_name, file: files.get(d.file_hash)!, url: d.source_url, folder: d.folder, reading: d.reading, tags: manifest.tags.filter(t => t.document_id === d.id).map(t => t.tag),
      sync: { id: d.id, revision: d.revision, sentenceCount: d.sentence_count, title: '', author: '', tags: [], detailsAt: '', position: place?.sentence ?? 0, positionAt: time(place?.updated_at), notes: manifest.annotations.filter(a => a.document_id === d.id).map(a => ({ id: a.id, kind: a.kind, sentence: a.sentence, endSentence: a.end_sentence, note: a.note, createdAt: time(a.created_at) || first, updatedAt: time(a.created_at) || first, removed: false })) },
    })
  }
  return { books, next: at < manifest.documents.length ? at : null }
}

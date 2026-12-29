// SPDX-License-Identifier: AGPL-3.0-only
import { createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { isDocument, sha256 } from '@audre/document-format'
import { strFromU8, strToU8, unzipSync, Zip, ZipPassThrough } from 'fflate'
import { z } from 'zod'
import type { Library } from './index.ts'
import { time } from './sync.ts'

/**
 * A backup is a zip: audre-backup.json plus blobs/<sha256>. Audio is left out
 * because it can be made again, and API keys are never included.
 */
const hash = z.string().regex(/^[0-9a-f]{64}$/), id = z.uuid(), index = z.number().int().min(0)
const Manifest = z.object({
  format: z.literal('audre-backup'), version: z.literal(1), createdAt: z.string(), settings: z.record(z.string(), z.unknown()),
  documents: z.array(z.object({ id, revision: hash, title: z.string(), author: z.string(), language: z.string(), source_name: z.string(), source_url: z.string().nullable(), content_hash: hash, file_hash: hash, cover: z.string().nullable(), sentence_count: index, character_count: index, created_at: z.string(), opened_at: z.string().nullable(), folder: z.string().max(100).default('') })),
  assets: z.array(z.object({ document_id: id, name: z.string().regex(/^[\w.-]+$/), mime: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']), hash })),
  tags: z.array(z.object({ document_id: id, tag: z.string() })),
  progress: z.array(z.object({ document_id: id, sentence: index, updated_at: z.string() })),
  annotations: z.array(z.object({ id, document_id: id, kind: z.enum(['bookmark', 'highlight']), sentence: index, end_sentence: index, note: z.string(), created_at: z.string() })),
})

/** With an id, only that book. That is how a book travels to an account. */
export async function writeBackup(library: Library, path: string, only?: string): Promise<void> {
  const out = createWriteStream(path, { mode: 0o600 }), dump = library.dump(only)
  let failure: Error | undefined
  const zip = new Zip((error, chunk, final) => { if (error) failure = error; else { out.write(chunk); if (final) out.end() } })
  const add = async (name: string, data: Uint8Array) => {
    const entry = new ZipPassThrough(name); zip.add(entry); entry.push(data, true)
    if (failure) throw failure
    if (out.writableNeedDrain) await once(out, 'drain')
  }
  const { remoteProviders: _, sync: __, assistant: ___, ...settings } = library.settings()
  await add('audre-backup.json', strToU8(JSON.stringify({ format: 'audre-backup', version: 1, createdAt: new Date().toISOString(), settings: only ? {} : settings, ...dump })))
  const blobs = new Set([...dump.documents.flatMap(d => [String(d['content_hash']), String(d['file_hash'])]), ...dump.assets.map(a => String(a['hash']))])
  for (const h of blobs) await add(`blobs/${h}`, library.readBlob(h))
  zip.end()
  await finished(out)
}

export interface RestoreLimits { /** Bytes, once unpacked. */ total?: number; manifest?: number }
/** Adds what is missing. Never overwrites or deletes anything already in the library. Only what the list names is unpacked, a part at a time, so a small file cannot fill the memory. */
export async function restoreBackup(library: Library, path: string, limits: RestoreLimits = {}): Promise<{ added: number; skipped: number }> {
  const file = await open(path)
  const data = await file.readFile().finally(() => file.close())
  const { total = Math.max(2e9, data.length * 20), manifest: longest = 200e6 } = limits, bad = (cause?: unknown) => new Error('This is not a valid Audre backup.', { cause }), sizes = new Map<string, number>()
  let manifest: z.infer<typeof Manifest>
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
  const fresh = manifest.documents.filter(d => !library.get(d.id) && !library.hasRevision(d.revision)), ids = new Set(fresh.map(d => d.id)), texts = new Map(fresh.map(d => [d.content_hash, d.sentence_count]))
  const blobs = (documents: typeof fresh, assets: typeof manifest.assets) => [...documents.flatMap(d => [d.content_hash, d.file_hash]), ...assets.map(a => a.hash)]
  // Check everything first, so a damaged backup changes nothing.
  each(blobs(manifest.documents, manifest.assets), (h, bytes) => {
    const count = texts.get(h); if (count === undefined) return
    let text: unknown; try { text = JSON.parse(strFromU8(bytes)) } catch { /* refused below */ }
    if (!isDocument(text) || text.sentenceCount !== count) throw new Error('This backup is damaged: a book in it cannot be read.')
  })
  each(blobs(fresh, manifest.assets.filter(a => ids.has(a.document_id))), (_, bytes) => { library.putBlob(bytes) })
  library.transaction(() => {
    for (const d of fresh) library.insertDocument({ ...d, created_at: time(d.created_at) || new Date().toISOString(), opened_at: time(d.opened_at) || null })
    for (const a of manifest.assets) if (ids.has(a.document_id)) library.addAsset(a)
    for (const p of manifest.progress) if (ids.has(p.document_id)) library.setPosition(p.document_id, p.sentence, time(p.updated_at))
    for (const a of manifest.annotations) if (ids.has(a.document_id)) library.annotate({ id: a.id, documentId: a.document_id, kind: a.kind, sentence: a.sentence, endSentence: a.end_sentence, note: a.note, createdAt: time(a.created_at) || new Date().toISOString() })
  })
  const tags = new Map<string, string[]>(); for (const t of manifest.tags) if (ids.has(t.document_id)) tags.set(t.document_id, [...tags.get(t.document_id) ?? [], t.tag])
  for (const d of fresh) library.update(d.id, { tags: tags.get(d.id) ?? [] }, '')
  return { added: fresh.length, skipped: manifest.documents.length - fresh.length }
}

// SPDX-License-Identifier: AGPL-3.0-only
import { createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { sha256 } from '@audre/document-format'
import { strFromU8, strToU8, unzipSync, Zip, ZipPassThrough } from 'fflate'
import { z } from 'zod'
import type { Library } from './index.ts'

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

/** Adds what is missing. Never overwrites or deletes anything already in the library. */
export async function restoreBackup(library: Library, path: string): Promise<{ added: number; skipped: number }> {
  const file = await open(path)
  const data = await file.readFile().finally(() => file.close())
  let files: Record<string, Uint8Array>, manifest: z.infer<typeof Manifest>
  try {
    files = unzipSync(data, { filter: f => f.originalSize <= 1e9 && f.originalSize <= Math.max(1e7, f.size * 200) })
    manifest = Manifest.parse(JSON.parse(strFromU8(files['audre-backup.json']!)))
  } catch (cause) { throw new Error('This is not a valid Audre backup.', { cause }) }
  const blob = (h: string) => {
    const bytes = files[`blobs/${h}`]
    if (!bytes || sha256(bytes) !== h) throw new Error('This backup is damaged: a file is missing or was changed.')
    return bytes
  }
  // Check everything first, so a damaged backup changes nothing.
  for (const d of manifest.documents) { blob(d.content_hash); blob(d.file_hash) }
  for (const a of manifest.assets) blob(a.hash)
  const fresh = manifest.documents.filter(d => !library.get(d.id) && !library.hasRevision(d.revision)), ids = new Set(fresh.map(d => d.id))
  for (const d of fresh) { library.putBlob(blob(d.content_hash)); library.putBlob(blob(d.file_hash)) }
  for (const a of manifest.assets) if (ids.has(a.document_id)) library.putBlob(blob(a.hash))
  library.transaction(() => {
    for (const d of fresh) library.insertDocument(d)
    for (const a of manifest.assets) if (ids.has(a.document_id)) library.addAsset(a)
    for (const p of manifest.progress) if (ids.has(p.document_id)) library.setPosition(p.document_id, p.sentence, p.updated_at)
    for (const a of manifest.annotations) if (ids.has(a.document_id)) library.annotate({ id: a.id, documentId: a.document_id, kind: a.kind, sentence: a.sentence, endSentence: a.end_sentence, note: a.note, createdAt: a.created_at })
  })
  for (const d of fresh) library.update(d.id, { tags: manifest.tags.filter(t => t.document_id === d.id).map(t => t.tag) }, '')
  return { added: fresh.length, skipped: manifest.documents.length - fresh.length }
}

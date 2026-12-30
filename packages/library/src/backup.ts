// SPDX-License-Identifier: AGPL-3.0-only
import { createWriteStream } from 'node:fs'
import { open } from 'node:fs/promises'
import { once } from 'node:events'
import { finished } from 'node:stream/promises'
import { isDocument } from '@audre/document-format'
import { strFromU8, strToU8, Zip, ZipPassThrough } from 'fflate'
import { openBackup, type Manifest, type RestoreLimits } from './backup-file.ts'
import type { Library } from './index.ts'
import { time } from './sync.ts'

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

/** Adds what is missing. Never overwrites or deletes anything already in the library. Only what the list names is unpacked, a part at a time, so a small file cannot fill the memory. */
export async function restoreBackup(library: Library, path: string, limits: RestoreLimits = {}): Promise<{ added: number; skipped: number }> {
  const file = await open(path)
  const data = await file.readFile().finally(() => file.close())
  const { manifest, each } = openBackup(data, limits)
  const fresh = manifest.documents.filter(d => !library.get(d.id) && !library.hasRevision(d.revision)), ids = new Set(fresh.map(d => d.id)), texts = new Map(fresh.map(d => [d.content_hash, d.sentence_count]))
  const blobs = (documents: typeof fresh, assets: Manifest['assets']) => [...documents.flatMap(d => [d.content_hash, d.file_hash]), ...assets.map(a => a.hash)]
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

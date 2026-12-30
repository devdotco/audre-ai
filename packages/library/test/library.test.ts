// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { sha256, type RawDocument } from '@audre/document-format'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { Library, restoreBackup, writeBackup, newer, settled, type SyncBook } from '../src/index.ts'

const dir = () => mkdtempSync(join(tmpdir(), 'audre-lib-'))
const raw = (text = 'One. Two.'): RawDocument => ({ title: 'B', author: 'A', sections: [{ title: 'S', blocks: [{ kind: 'paragraph', text }] }], assets: [{ name: 'image-1.png', mime: 'image/png', data: new Uint8Array([1, 2]) }], cover: { name: 'cover.png', mime: 'image/png', data: new Uint8Array([3]) } })
const source = { name: 'b.txt', file: new Uint8Array([9]) }
const key = (c: string) => c.repeat(64)

test('add, reopen, edit, delete', () => {
  const at = dir(); let lib = new Library(at)
  const { summary } = lib.add(raw(), source)
  expect(lib.add(raw(), source)).toMatchObject({ existing: true, summary: { id: summary.id } })
  lib.update(summary.id, { title: 'New', tags: ['x', 'a', 'x'] }); lib.setPosition(summary.id, 1); lib.annotate({ documentId: summary.id, kind: 'highlight', sentence: 0, endSentence: 1, note: 'n' })
  lib.close(); lib = new Library(at)
  expect(lib.list()).toMatchObject([{ title: 'New', tags: ['a', 'x'], position: 1, hasCover: true, sentenceCount: 2 }])
  expect(lib.content(summary.id)!.sections[0]!.blocks[0]!.text).toBe('One. Two.')
  lib.saveAudio(key('a'), summary.id, new Uint8Array(10), 5)
  const audio = lib.audioPath(key('a'))
  expect(existsSync(audio)).toBe(true)
  lib.remove(summary.id)
  expect([lib.list(), lib.annotations(summary.id), existsSync(audio)]).toEqual([[], [], false])
  expect(readdirSync(join(at, 'blobs'), { recursive: true }).filter(f => String(f).length > 60)).toEqual([])
})
test('an older position never replaces a newer one', () => {
  const lib = new Library(dir()), { id } = lib.add(raw(), source).summary
  lib.setPosition(id, 5, '2026-02-01T00:00:00.000Z'); lib.setPosition(id, 1, '2026-01-01T00:00:00.000Z')
  expect(lib.get(id)!.position).toBe(5)
})
test('audio is trimmed oldest first and recent audio is kept', () => {
  const lib = new Library(dir()), { id } = lib.add(raw(), source).summary
  for (const [i, c] of ['a', 'b', 'c'].entries()) { lib.saveAudio(key(c), id, new Uint8Array(100), 1); lib.db.prepare('UPDATE audio SET used_at = ? WHERE key = ?').run(i, key(c)) }
  lib.trimAudio(250); expect(lib.findAudio(key('a'), id)).toBeUndefined(); expect(lib.findAudio(key('c'), id)).toBeDefined()
  lib.trimAudio(0, 0); expect(lib.audioUsage().files).toBe(2)
})
test('the spending limit cannot be passed, and refunds work', () => {
  const lib = new Library(dir())
  expect([lib.reserve('p', 60, 100), lib.reserve('p', 60, 100), lib.reserve('p', 40, 100), lib.usage('p')]).toEqual([true, false, true, 100])
  lib.refund('p', 40); expect(lib.usage('p')).toBe(60)
})
test('backup and restore: portable, repeatable, no keys, damage detected', async () => {
  const lib = new Library(dir()), { id } = lib.add(raw(), source).summary, file = join(dir(), 'b.zip')
  lib.update(id, { tags: ['t'], folder: 'Sea' }); lib.setPosition(id, 1); lib.annotate({ documentId: id, kind: 'bookmark', sentence: 1, endSentence: 1, note: 'here' })
  lib.saveSettings({ remoteProviders: [{ id: 'custom-x', name: 'x', baseUrl: 'https://secret.example/v1', model: 'm', voices: ['v'], monthlyCharacterLimit: 5, consentedAt: new Date().toISOString() }] })
  await writeBackup(lib, file)
  expect(readFileSync(file).includes('secret.example')).toBe(false)
  const other = new Library(dir())
  expect(await restoreBackup(other, file)).toEqual({ added: 1, skipped: 0 })
  expect(await restoreBackup(other, file)).toEqual({ added: 0, skipped: 1 })
  expect(other.get(id)).toMatchObject({ title: 'B', tags: ['t'], folder: 'Sea', position: 1, hasCover: true })
  expect(other.annotations(id)).toMatchObject([{ note: 'here' }]); expect(other.content(id)).toEqual(lib.content(id))
  const bytes = readFileSync(file), at = bytes.indexOf('One. Two.'); bytes[at] = 88; writeFileSync(file, bytes)
  const third = new Library(dir())
  await expect(restoreBackup(third, file)).rejects.toThrow(/damaged|not a valid/); expect(third.list()).toEqual([])
})
test('a backup made to do harm changes nothing', async () => {
  const lib = new Library(dir()), { id } = lib.add(raw(), source).summary, file = join(dir(), 'b.zip'); lib.annotate({ documentId: id, kind: 'bookmark', sentence: 0, endSentence: 0, note: 'x' }); await writeBackup(lib, file)
  const files = unzipSync(readFileSync(file)), list = JSON.parse(strFromU8(files['audre-backup.json']!)), fill = async (change: (m: typeof list, f: typeof files) => void, limits = {}) => { const m = structuredClone(list), f = { ...files }; change(m, f); f['audre-backup.json'] = strToU8(JSON.stringify(m)); const at = join(dir(), 'c.zip'); writeFileSync(at, zipSync(f)); const where = dir(), to = new Library(where); return { to, where, done: await restoreBackup(to, at, limits).then(r => r.added, (e: Error) => e.message) } }
  // A list or files larger than allowed, and a text that is not a book.
  for (const r of [await fill(() => {}, { manifest: 100 }), await fill(() => {}, { total: 5 }), await fill((m, f) => { const text = strToU8('{"sections":7}'), h = sha256(text); f[`blobs/${h}`] = text; m.documents[0].content_hash = h })]) { expect(r.done).toMatch(/not a valid|too large|damaged/); expect(r.to.list()).toEqual([]) }
  // Files nobody named are never unpacked.
  const extra = await fill((_, f) => { f['blobs/' + 'e'.repeat(64)] = new Uint8Array(50e6) }, { total: 1e6 }); expect(extra.done).toBe(1); expect(readdirSync(extra.where, { recursive: true }).join()).not.toContain('e'.repeat(64))
  // Dates that are not dates, or lie far ahead, would win every later comparison.
  const odd = await fill(m => { m.documents[0].created_at = 'zzzz'; m.progress = [{ document_id: id, sentence: 1, updated_at: '9999-01-01T00:00:00.000Z' }]; m.annotations[0].created_at = '<b>' }); expect(odd.done).toBe(1); expect(Number.isNaN(Date.parse(odd.to.get(id)!.createdAt))).toBe(false); expect(JSON.stringify([odd.to.get(id), odd.to.annotations(id)])).not.toMatch(/zzzz|9999|<b>/)
})
test('paths are never built from untrusted names', () => {
  const lib = new Library(dir())
  expect(() => lib.blobPath('../../etc/passwd')).toThrow(); expect(() => lib.audioPath('../x')).toThrow()
})

test('the newest change wins, whatever order copies report in, and a fast clock gains nothing', () => {
  const book = (over: Partial<SyncBook> = {}): SyncBook => ({ id: '11111111-1111-4111-8111-111111111111', revision: 'a'.repeat(64), sentenceCount: 10, title: 'T', author: '', tags: [], detailsAt: '', position: 0, positionAt: '', notes: [], ...over })
  const early = '2026-01-01T00:00:00.000Z', late = '2026-01-02T00:00:00.000Z', note = { id: '22222222-2222-4222-8222-222222222222', kind: 'bookmark' as const, sentence: 1, endSentence: 1, note: 'x', createdAt: early, updatedAt: early, removed: false }
  expect(newer(book({ detailsAt: early }), book({ title: 'Never edited' })).details).toBe(false); expect(newer(book(), book({ positionAt: early, position: 4 })).position).toBe(true); expect(newer(book({ positionAt: late }), book({ positionAt: early, position: 4 })).position).toBe(false)
  expect(newer(book(), book({ positionAt: late, position: 99 })).position).toBe(false); expect(newer(book(), book({ notes: [{ ...note, endSentence: 99 }] })).notes).toEqual([]); expect(newer(book({ notes: [{ ...note, updatedAt: late, removed: true }] }), book({ notes: [note] })).notes).toEqual([])
  expect(settled(book({ positionAt: '2099-01-01T00:00:00.000Z' })).positionAt <= new Date().toISOString()).toBe(true)
})

test('folders: libraries from before them open, sync moves books, and an older copy moves nothing', () => {
  const at = dir(), old = new Library(at), { id } = old.add(raw(), source).summary; old.db.exec('ALTER TABLE documents DROP COLUMN reading; ALTER TABLE documents DROP COLUMN folder; PRAGMA user_version = 2'); old.close()
  const lib = new Library(at); expect(lib.get(id)!.folder).toBe(''); lib.update(id, { folder: 'Sea' }); expect(lib.get(id)).toMatchObject({ folder: 'Sea', title: 'B' }); lib.update(id, { title: 'C' }); expect(lib.get(id)!.folder).toBe('Sea')
  const mine = lib.syncState(id)[0]!; expect(mine.folder).toBe('Sea')
  const other = new Library(dir()); other.add(raw(), source); other.mergeSync([mine]); expect(other.list()[0]).toMatchObject({ folder: 'Sea', title: 'C' })
  lib.db.exec("UPDATE documents SET details_at = '2020-01-01T00:00:00.000Z'"); const { folder: _, ...before } = mine; lib.mergeSync([{ ...before, title: 'D' }]); expect(lib.get(id)).toMatchObject({ folder: 'Sea', title: 'D' })
  lib.update(id, { folder: '' }); expect(lib.get(id)!.folder).toBe('')
})
test('a better reading takes the place of the old one, with the place and notes', () => {
  const lib = new Library(dir()), { id } = lib.add(raw('Xxx xxxx xxx xxx. Xxx xxxx xxxx. Nine came home. Xxx xxxx xx.'), source).summary, lines = 'The lamp was lit. A boat left. Then it rained. Nine came home. We went in.'
  lib.update(id, { title: 'Mine' }); lib.setPosition(id, 2); lib.annotate({ documentId: id, kind: 'highlight', sentence: 2, endSentence: 2, note: 'n' })
  // Only a book that came before Audre learned to read better is offered.
  expect(lib.get(id)!.older).toBe(false); lib.db.exec('UPDATE documents SET reading = 1'); expect(lib.get(id)!.older).toBe(true)
  expect(lib.reread(id, raw(lines))).toBe(true); expect(lib.get(id)!.older).toBe(false); lib.db.exec('UPDATE documents SET reading = 1'); expect(lib.reread(id, raw(lines))).toBe(false); expect(lib.get(id)!.older).toBe(false)
  expect(lib.get(id)).toMatchObject({ title: 'Mine', sentenceCount: 5, position: 3 }); expect(lib.content(id)!.sections[0]!.blocks[0]!.text).toBe(lines); expect(lib.annotations(id)).toMatchObject([{ sentence: 3, endSentence: 3, note: 'n' }])
  // A book read from pictures would lose its pages.
  const scan = lib.add({ ...raw('Read from a picture.'), warnings: ['Read 3 scanned pages. Some words may be wrong.'] }, { name: 's.pdf', file: new Uint8Array([8]) }).summary
  expect(lib.reread(scan.id, raw('Only this.'))).toBe(false); expect(lib.content(scan.id)!.sections[0]!.blocks[0]!.text).toBe('Read from a picture.')
})

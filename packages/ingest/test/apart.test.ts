// SPDX-License-Identifier: AGPL-3.0-only
/** Files are opened by a process that can do little else, here or behind a socket. */
import { buildDocument, sha256 } from '@audre/document-format'
import { zipSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { importFile, openBackup, readAt, serveReader } from '../src/index.ts'
import { permissions } from '../src/run.ts'
import { frames, isAnswer, pack } from '../src/wire.ts'
import { SCAN, scan } from './fixtures.ts'

const text = (s: string) => new TextEncoder().encode(s), servers: Server[] = [], windows = process.platform === 'win32'
const place = () => windows ? `\\\\.\\pipe\\audre-${crypto.randomUUID()}` : join(mkdtempSync(join(tmpdir(), 'rd-')), 's')
afterEach(() => { readAt(undefined); for (const s of servers.splice(0)) s.close() })
const behind = async () => { const at = place(); servers.push(await serveReader(at)); readAt(at) }
/** A reader that was taken over, and says what it likes. */
const lying = async (answer: Uint8Array[]) => { const at = place(), s = createServer(c => { c.on('error', () => {}); c.once('data', () => { for (const p of answer) c.write(p); c.end() }) }); servers.push(s); await new Promise<void>(r => s.listen(at, r)); readAt(at); return importFile({ data: text('x'), name: 'a.txt' }) }

test('the process that opens files cannot read others, write, or start programs', () => {
  const probe = `const f = require('node:fs'), out = {}; for (const [n, g] of Object.entries({ hosts: () => f.readFileSync(${JSON.stringify(join(import.meta.dirname, '../../../.gitignore'))}), home: () => f.readdirSync(${JSON.stringify(tmpdir())}), write: () => f.writeFileSync(${JSON.stringify(join(import.meta.dirname, 'x'))}, 'x'), run: () => require('node:child_process').execSync('ls'), code: () => new Function('return 1')(), own: () => f.readFileSync(${JSON.stringify(import.meta.filename)}) })) { try { g(); out[n] = 'allowed' } catch (e) { out[n] = 'refused' } } console.log(JSON.stringify(out))`
  expect(JSON.parse(execFileSync(process.execPath, [...permissions(), '-e', probe], { encoding: 'utf8' }))).toEqual({ hosts: 'refused', home: 'refused', write: 'refused', run: 'refused', code: 'refused', own: 'allowed' })
})
test('a reader behind a socket gives the same books, pictures, progress and refusals', async () => {
  const pages: number[][] = [], file = { data: scan(SCAN), name: 's.pdf' }, here = await importFile({ ...file, scans: true }); await behind()
  expect(await importFile({ ...file, scans: true }, { onPage: (a, b) => pages.push([a, b]) })).toEqual(here); expect(pages.at(-1)).toEqual([2, 2])
  await expect(importFile(file)).rejects.toMatchObject({ name: 'ImportError', scan: true }); await expect(importFile({ data: text('PK\\x03\\x04 broken'), name: 'a.epub' })).rejects.toMatchObject({ name: 'ImportError' })
  const stop = new AbortController(), slow = importFile({ ...file, scans: true }, { signal: stop.signal }); setTimeout(() => stop.abort(new Error('enough')), 100); await expect(slow).rejects.toThrow('enough')
  expect((await Promise.all([1, 2, 3].map(n => importFile({ data: text(`Number ${n}.`), name: 'a.txt' })))).map(d => d.sections[0]!.blocks[0]!.text)).toEqual(['Number 1.', 'Number 2.', 'Number 3.'])
}, 40_000)
test('a reader that was taken over can hand over nothing but a book', async () => {
  const book = { title: 'T', sections: [{ title: 'S', blocks: [{ kind: 'paragraph', text: 'Hi.' }] }] }
  expect(await lying(pack({ answer: book }))).toEqual(book)
  for (const answer of [{ ...book, title: 7 }, { ...book, sections: [{ title: 'S', blocks: [{ kind: 'script', text: 'x' }] }] }, { ...book, cover: { name: '../../x', mime: 'image/png', data: new Uint8Array(1) } }, { ...book, cover: { name: 'x.svg', mime: 'image/svg+xml', data: new Uint8Array(1) } }, { ...book, assets: [{ name: 'a.png', mime: 'image/png', data: 'x' }] }, null]) await expect(lying(pack({ answer }))).rejects.toThrow('could not be read')
  const huge = Buffer.alloc(8); huge.writeUInt32LE(0xffffffff, 0)
  for (const raw of [[huge], [Buffer.from('nonsense')], pack(null), pack({}), [Buffer.from([2, 0, 0, 0, 0, 0, 0, 0]), Buffer.from('{]')]]) await expect(lying(raw)).rejects.toThrow()
  expect(isAnswer({ title: 'F', url: 'https://a.example/', next: null, entries: [{ title: '', author: '', summary: '', published: null, url: 'javascript:alert(1)', kind: 'page' }] }, 'feed')).toBe(false)
})
test('no reader is a fault of ours, not of the file', async () => { readAt(place()); await expect(importFile({ data: text('x'), name: 'a.txt' })).rejects.toMatchObject({ name: 'Error', message: expect.stringContaining('cannot be reached') }) })
test('messages arrive whole, however they are cut', () => {
  const sent = { a: 1, file: Buffer.from('abc'), list: [new Uint8Array([1, 2]), new Uint8Array(0)] }, bytes = Buffer.concat([...pack(sent), ...pack('two')]), got: unknown[] = [], read = frames(v => got.push(v), () => got.push('bad'))
  for (const b of bytes) read(Buffer.from([b])); expect(got).toEqual([{ ...sent, file: new Uint8Array(sent.file) }, 'two'])
  const bad: string[] = [], json = Buffer.from('{"$file":[0,9]}'), head = Buffer.alloc(8); head.writeUInt32LE(json.length, 0); frames(() => bad.push('got'), () => bad.push('bad'))(Buffer.concat([head, json])); expect(bad).toEqual(['bad'])
})

/** A backup as the app writes it, with as many books as asked for. */
function backup(count: number, change: (m: any) => void = () => {}) {
  const files: Record<string, Uint8Array> = {}, put = (b: Uint8Array) => { files[`blobs/${sha256(b)}`] = b; return sha256(b) }, at = '2026-01-01T00:00:00.000Z', documents = [], annotations = [], progress = []
  for (let i = 0; i < count; i++) {
    const d = buildDocument({ title: `Book ${i}`, sections: [{ title: 'One', blocks: [{ kind: 'paragraph', text: `This is book ${i}. The lamp was lit.` }] }] }), id = crypto.randomUUID(), content = put(text(JSON.stringify(d)))
    documents.push({ id, revision: d.revision, title: d.title, author: '', language: 'en', source_name: 'b.txt', source_url: null, content_hash: content, file_hash: put(text(`file ${i}`)), cover: null, sentence_count: d.sentenceCount, character_count: d.characterCount, created_at: at, opened_at: null, folder: 'Sea' }); progress.push({ document_id: id, sentence: 1, updated_at: at }); annotations.push({ id: crypto.randomUUID(), document_id: id, kind: 'highlight', sentence: 0, end_sentence: 1, note: `note ${i}`, created_at: at })
  }
  const m = { format: 'audre-backup', version: 1, createdAt: at, settings: {}, documents, assets: [], tags: [{ document_id: documents[0]!.id, tag: 'old' }], progress, annotations }; change(m); return zipSync({ 'audre-backup.json': text(JSON.stringify(m)), ...files })
}
test('a backup is opened apart, a part at a time, with its notes and places', async () => {
  await behind(); const data = backup(5), books = []; let from: number | null = 0, parts = 0
  while (from !== null) { const p = await openBackup(data, from, { part: 1000 }); books.push(...p.books); from = p.next; parts++ }
  expect(parts).toBeGreaterThan(1); expect(books.map(b => b.title)).toEqual([0, 1, 2, 3, 4].map(n => `Book ${n}`)); expect(books[0]).toMatchObject({ folder: 'Sea', tags: ['old'], name: 'b.txt', sync: { position: 1, notes: [{ note: 'note 0', sentence: 0, endSentence: 1 }] } }); expect(new TextDecoder().decode(books[4]!.file)).toBe('file 4')
})
test('a damaged, false or oversized backup is refused before any of it is used', async () => {
  await behind(); const late = backup(3, m => { m.documents[2].sentence_count = 99 })
  await expect(openBackup(late, 0, { part: 1 })).rejects.toThrow('a book in it cannot be read'); await expect(openBackup(backup(2, m => { m.documents[1].file_hash = 'a'.repeat(64) }), 0, {})).rejects.toThrow('missing or was changed')
  await expect(openBackup(text('PK nope'), 0, {})).rejects.toThrow('not a valid Audre backup'); await expect(openBackup(backup(2), 0, { total: 10 })).rejects.toThrow('too large to open here')
  // A reader that was taken over cannot hand over a program in place of a picture, or a folder in place of a name.
  const book = { title: 'x', author: '', language: 'en', sections: [], warnings: [], assets: [], cover: null, name: 'n', file: new Uint8Array(), url: null, tags: [], folder: '', sync: {} }; expect(isAnswer({ books: [book], next: null }, 'backup')).toBe(true)
  for (const bad of [{ assets: [{ name: '../x', mime: 'image/png', data: new Uint8Array() }] }, { assets: [{ name: 'x', mime: 'text/html', data: new Uint8Array() }] }, { file: 'text' }, { tags: [1] }, { sync: null }, { name: 5 }]) expect(isAnswer({ books: [{ ...book, ...bad }], next: null }, 'backup')).toBe(false)
  expect(isAnswer({ books: [book], next: -1 }, 'backup')).toBe(false)
})

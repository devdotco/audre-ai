// SPDX-License-Identifier: AGPL-3.0-only
/** Files are opened by a process that can do little else, here or behind a socket. */
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer, type Server } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test } from 'vitest'
import { importFile, readAt, serveReader } from '../src/index.ts'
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

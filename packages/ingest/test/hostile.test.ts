// SPDX-License-Identifier: AGPL-3.0-only
/** Files and pages made to do harm, from the reviews of 2026-12-29. */
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { deflateSync } from 'node:zlib'
import { strToU8, zipSync } from 'fflate'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { buildDocument, splitSentences } from '@audre/document-format'
import { fetchPublic, importFile, parseFeed, readFeed, shareLookups } from '../src/index.ts'
import { isPublicAddress } from '../src/fetch.ts'
import { parseXml } from '../src/xml.ts'

let server: Server, base = '', asked: string[] = [], page = ''
beforeAll(async () => { server = createServer((q, r) => { asked.push(q.headers.host!); r.writeHead(200, { 'content-type': 'text/html' }).end(page) }).listen(0, '::'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}` })
afterAll(() => { server.closeAllConnections(); server.close() })

test('a sentence that never ends does not stop everything', () => {
  const start = performance.now()
  for (const text of ['Mr. '.repeat(250_000), 'ab, '.repeat(250_000), 'A. '.repeat(250_000)]) { const { sections: [s] } = buildDocument({ title: 't', sections: [{ title: 's', blocks: [{ kind: 'paragraph', text }] }] }); expect(s!.blocks[0]!.sentences.length).toBeGreaterThan(50) }
  expect(performance.now() - start).toBeLessThan(5000)
  expect(splitSentences('I met Mr. Lee. He waved.').length).toBe(2)
})
test('words are kept once, however deep they are', async () => {
  const bomb = `<rss><channel>${'<a>'.repeat(190)}${'x<b/>'.repeat(300_000)}`; expect(parseXml('<a>one <b>two</b> three</a>').text).toBe('one two three')
  const before = process.memoryUsage().heapUsed; parseFeed(bomb, 'https://a.example/'); expect(process.memoryUsage().heapUsed - before).toBeLessThan(600e6)
  page = bomb; await expect(readFeed(base, { lan: true })).resolves.toMatchObject({ entries: [] }); expect(() => parseXml('<b/>'.repeat(500_000))).toThrow('invalid structure')
  const start = performance.now(); parseFeed(JSON.stringify({ metadata: { title: 'x' }, navigation: Array.from({ length: 2000 }, () => ({ title: 'a', href: '{'.repeat(3990) })) }), 'https://a.example/'); expect(performance.now() - start).toBeLessThan(2000)
}, 20_000)
test('a page cannot send the feed reader to another computer on the network', async () => {
  asked = []; page = `<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="http://[::1]:${(server.address() as AddressInfo).port}/apply"></head></html>`
  await expect(readFeed(base, { lan: true })).rejects.toThrow('private network'); expect(asked).toEqual([base.slice(7)])
})
test('a small PDF that unpacks to a great deal is stopped', async () => {
  const stream = deflateSync(Buffer.concat([Buffer.from('BT /F1 12 Tf 50 700 Td (Hello there reader) Tj ET\n'), Buffer.alloc(600e6, 32)])), objects = ['<</Type/Catalog/Pages 2 0 R>>', '<</Type/Pages/Kids[3 0 R]/Count 1>>', '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>', stream, '<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'], parts = [Buffer.from('%PDF-1.4\n')], at: number[] = []; let size = 9
  objects.forEach((o, i) => { const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), ...(typeof o === 'string' ? [Buffer.from(o)] : [Buffer.from(`<</Length ${o.length}/Filter/FlateDecode>>\nstream\n`), o, Buffer.from('\nendstream')]), Buffer.from('\nendobj\n')]); at.push(size); size += b.length; parts.push(b) })
  parts.push(Buffer.from(`xref\n0 6\n0000000000 65535 f \n${at.map(x => `${String(x).padStart(10, '0')} 00000 n \n`).join('')}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${size}\n%%EOF`))
  const data = new Uint8Array(Buffer.concat(parts)); expect(data.length).toBeLessThan(1e6); await expect(importFile({ data, name: 'a.pdf' }, { megabytes: 400 })).rejects.toThrow('too much memory')
}, 60_000)
test('a Word file that lies about its size is opened only as far as it says', async () => {
  const xml = '<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Hello there.</w:t></w:r></w:p></w:body></w:document>'
  const file = (tail: number) => zipSync({ '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'), '_rels/.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'), 'word/document.xml': Buffer.concat([Buffer.from(xml), Buffer.alloc(tail, 32)]) })
  expect((await importFile({ data: file(0), name: 'a.docx' })).sections[0]!.blocks[0]!.text).toBe('Hello there.')
  // The size is written in two places: in front of the entry and in the list at the end.
  const lying = file(90e6), view = new DataView(lying.buffer, lying.byteOffset, lying.byteLength), real = xml.length + 90e6; let changed = 0; for (let i = 0; i < lying.length - 4; i++) if (view.getUint32(i, true) === real) { view.setUint32(i, xml.length, true); changed++ } expect(changed).toBeGreaterThan(0)
  const before = process.memoryUsage.rss(); await importFile({ data: lying, name: 'a.docx' }).catch(() => {}); expect(process.memoryUsage.rss() - before).toBeLessThan(200e6)
}, 30_000)
test('a shared server gives up on slow names, and never visits itself', async () => {
  shareLookups(['198.41.0.4', '2606:4700::1234']); expect(isPublicAddress('198.41.0.4')).toBe(false); expect(isPublicAddress('2606:4700::1234')).toBe(false); expect(isPublicAddress('198.41.0.5')).toBe(true)
  const start = performance.now(); await expect(fetchPublic('https://nothing.invalid/', { timeoutMs: 3000 })).rejects.toThrow('could not be found'); expect(performance.now() - start).toBeLessThan(3500)
})

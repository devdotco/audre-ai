// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import type { RawDocument } from '@audre/document-format'
import { fetchPublic, importFile, importUrl, postPublic } from '../src/index.ts'
import { resolvePath } from '../src/epub.ts'
import { isPublicAddress } from '../src/fetch.ts'
import { layoutToSections, type Line } from '../src/pdf.ts'
import { epub, pdf, type Run } from './fixtures.ts'

const texts = (d: RawDocument) => d.sections.map(s => [s.title, ...s.blocks.map(b => b.text)])
const load = (data: Uint8Array | string, name: string) => importFile({ data: typeof data === 'string' ? strToU8(data) : data, name })

describe('epub', () => {
  test('chapters, anchors, images, footnotes, and no active content', async () => {
    const doc = await load(epub({
      'one.xhtml': '<html><head><title>x</title><script>alert(1)</script></head><body><h1 id="a">One</h1><p onclick="x()">First <i>para</i>.<sup><a href="#n1">1</a></sup></p><img src="img/a.png" alt="Pic"/><img src="http://evil.example/t.png"/><h1 id="b">Two</h1><p>Second&nbsp;para.</p></body></html>',
      'three.xhtml': '<html><body><h1>Three</h1><p>Third.</p></body></html>',
    }, { nav: '<li><a href="one.xhtml#a">Ch 1</a></li><li><a href="one.xhtml#b">Ch 2</a></li><li><a href="three.xhtml">Ch 3</a></li>' }), 'x.epub')
    expect(doc).toMatchObject({ title: 'The Test & Book', author: 'A. Writer', language: 'en' })
    expect(texts(doc)).toEqual([['Ch 1', 'One', 'First para.[1]', 'Pic'], ['Ch 2', 'Two', 'Second\u00A0para.'], ['Ch 3', 'Three', 'Third.']])
    expect(doc.cover?.mime).toBe('image/png')
    expect(JSON.stringify(doc.sections)).not.toMatch(/alert|onclick|evil/)
  })
  test('DRM is refused, font obfuscation is not', async () => {
    const enc = (a: string) => ({ 'META-INF/encryption.xml': strToU8(`<encryption><EncryptedData><EncryptionMethod Algorithm="${a}"/></EncryptedData></encryption>`) })
    const chapter = { 'a.xhtml': '<p>Hi there.</p>' }
    await expect(load(epub(chapter, { extra: enc('http://www.w3.org/2001/04/xmlenc#aes128-cbc') }), 'x.epub')).rejects.toThrow('DRM')
    expect((await load(epub(chapter, { extra: enc('http://www.idpf.org/2008/embedding') }), 'x.epub')).sections).toHaveLength(1)
  })
  test('paths cannot climb out of the archive', () => {
    expect(resolvePath('OEBPS/b.opf', '../../../etc/passwd')).toBe('etc/passwd')
    expect(resolvePath('OEBPS/t/b.opf', '../c%20d.xhtml#x')).toBe('OEBPS/c d.xhtml')
  })
})

describe('hostile files', () => {
  test('archive bomb', async () => {
    const bomb = zipSync({ 'META-INF/container.xml': strToU8('x'), big: new Uint8Array(60e6) })
    expect(bomb.length).toBeLessThan(100_000)
    await expect(load(bomb, 'x.epub')).rejects.toThrow('unreasonable size')
  })
  test.each([
    ['truncated zip', epub({ 'a.xhtml': '<p>Hi</p>' }).slice(0, 300), 'x.epub', /damaged/],
    ['truncated pdf', strToU8('%PDF-1.4 nope'), 'x.pdf', /damaged/],
    ['binary', new Uint8Array(500), 'x.txt', /can open/],
    ['empty', new Uint8Array(), 'x.txt', /empty/],
    ['blank', strToU8(' \n '), 'x.txt', /empty/],
  ])('%s', async (_, data, name, message) => { await expect(load(data, name)).rejects.toThrow(message) })
  test('deep nesting does not take the process down', async () => {
    await expect(load(`<html>${'<div>'.repeat(200_000)}hi`, 'x.html')).rejects.toThrow('could not be read')
  })
  test('time limit', async () => {
    await expect(importFile({ data: strToU8('hi'), name: 'a.txt' }, { timeoutMs: 1 })).rejects.toThrow('too long')
  })
})

describe('pdf', () => {
  const column = (x: number, lines: string[], y = 640): Run[] => lines.map((text, i) => ({ x, y: y - i * 14, size: 11, text }))
  test('two columns, headers, page numbers, hyphens and page breaks', async () => {
    const chrome = (n: number): Run[] => [{ x: 250, y: 760, size: 9, text: 'Journal of Tests' }, { x: 300, y: 30, size: 9, text: String(n) }]
    const doc = await load(pdf([
      [...chrome(1), { x: 72, y: 700, size: 20, text: 'A Title Across The Whole Page Width Here' },
        ...column(60, ['The left column starts here and it is', 'long enough to be a real column of re-', 'markable text that keeps on running to', 'the bottom of the left hand side and']),
        ...column(330, ['then it continues at the top of right', 'hand column. It has several lines that', 'follow one another in the usual manner', 'and this sentence carries on to a new'])],
      [...chrome(2), ...column(60, ['page before it finally ends.'], 700)],
      [...chrome(3), ...column(60, ['A new paragraph.'], 700)],
      [],
    ]), 'paper.pdf')
    const blocks = doc.sections.flatMap(s => s.blocks)
    expect(blocks.map(b => b.text)).toEqual(['A Title Across The Whole Page Width Here',
      'The left column starts here and it is long enough to be a real column of remarkable text that keeps on running to the bottom of the left hand side and then it continues at the top of right hand column. It has several lines that follow one another in the usual manner and this sentence carries on to a new page before it finally ends.',
      'A new paragraph.'])
    expect(blocks.map(b => b.page)).toEqual([1, 1, 3])
    expect(doc.warnings).toEqual([expect.stringContaining('Skipped 6'), expect.stringContaining('page 4')])
  })
  test('a scan is reported, not imported as an empty book', async () => {
    await expect(load(pdf([[], []]), 'scan.pdf')).rejects.toThrow('probably a scan')
  })
  test('a chapter begins at its own title, even when that is printed on two lines', () => {
    const line = (text: string, y: number, size = 10): Line => ({ text, x: 50, right: 50 + text.length * 5, y, size }), body = (y: number) => line('Plain words that make up the body of the page, line after line.', y)
    const { sections } = layoutToSections([{ number: 1, width: 600, height: 800, lines: [line('ONE', 700, 14), body(660), body(648), line('[9] The end of the list. 1999.', 600), line('A LONG TITLE THAT', 540, 14), line('GOES ON', 500, 14), body(460), body(448)] }], [{ title: 'One', page: 1 }, { title: 'A long title that goes on', page: 1 }], 'T')
    expect(sections.map(s => [s.title, s.blocks[0]!.text])).toEqual([['One', 'ONE'], ['A long title that goes on', expect.stringMatching(/^A LONG TITLE THAT/)]])
  })
})

test.each([['x.epub', [1, 2, 3], 'not a readable EPUB'], ['x.pdf', [72, 105], 'not a readable PDF'], ['x.docx', [72, 105], 'not a readable Word'], ['x.txt', [72, 1, 2], 'Audre can open']] as const)('%s that is not one inside is refused', async (name, data, message) => { await expect(importFile({ data: new Uint8Array(data), name })).rejects.toThrow(message) })

test('markdown, html and text', async () => {
  expect(texts(await load('---\ntitle: x\n---\n# Book\n\n## A\n\nHi *you*.\n\n- one\n- two\n\n## B\n\n| a | b |\n|-|-|\n| 1 | 2 |\n\n<script>x</script>', 'n.md'))).toEqual([['A', 'Book', 'A', 'Hi you.', 'one', 'two'], ['B', 'B', 'a | b\n1 | 2']])
  const text = await load('Chapter 1\n\nIt was\nlate.\n\nPart of me knew.\n\nChapter 2\n\nEnd.', 't.txt')
  expect(texts(text)).toEqual([['Chapter 1', 'Chapter 1', 'It was late.', 'Part of me knew.'], ['Chapter 2', 'Chapter 2', 'End.']])
  expect(texts(await load(new Uint8Array([0x63, 0x61, 0x66, 0xe9]), 'l.txt'))[0]![1]).toBe('café')
})

describe('web import', () => {
  test.each(['127.0.0.1', '10.1.1.1', '169.254.169.254', '192.168.1.1', '172.20.0.1', '100.100.100.100', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::', 'nope'])('%s is private', a => expect(isPublicAddress(a)).toBe(false))
  test.each(['8.8.8.8', '1.1.1.1', '2606:4700::1111'])('%s is public', a => expect(isPublicAddress(a)).toBe(true))
  test.each(['http://127.0.0.1/', 'http://localhost/', 'http://[::1]/', 'http://2130706433/', 'http://0x7f.1/', 'file:///etc/passwd', 'http://u:p@example.com/', 'nope'])('refuses %s', async url => { await expect(fetchPublic(url)).rejects.toThrow(/private network|ordinary http|not a valid/) })

  test('articles, redirects to private hosts, and size caps', async () => {
    const server = createServer((req, res) => {
      if (req.url === '/to-private') return res.writeHead(302, { location: 'http://10.0.0.1/' }).end()
      if (req.url === '/loop') return res.writeHead(302, { location: '/loop' }).end()
      if (req.url === '/big') { res.writeHead(200, { 'content-type': 'text/html' }); return res.end('x'.repeat(5000)) }
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(`<html><head><title>News</title></head><body><nav>Menu Home</nav><article><h1>News</h1>${'<p>This is a long enough paragraph of real article text, with commas, to count as content.</p>'.repeat(8)}</article><footer>Ads</footer></body></html>`)
    }).listen(0, '127.0.0.1')
    await new Promise(r => server.once('listening', r))
    const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`, allow = (a: string) => a === '127.0.0.1'
    try {
      const { document } = await importUrl(`${base}/a%zz.html`, { allow })
      expect(document.title).toBe('News')
      expect(JSON.stringify(document)).not.toMatch(/Menu|Ads/)
      await expect(fetchPublic(`${base}/to-private`, { allow })).rejects.toThrow('private network')
      await expect(fetchPublic(`${base}/loop`, { allow })).rejects.toThrow('too many times')
      await expect(fetchPublic(`${base}/big`, { allow, maxBytes: 1000 })).rejects.toThrow('too large')
    } finally { server.close() }
  })
})
test('messages are never sent to a private network, without encryption, or with a password in the address', async () => {
  for (const [url, why] of [['https://127.0.0.1/', 'private network'], ['https://169.254.169.254/latest', 'private network'], ['https://localhost/', 'private network'], ['http://example.com/', 'Only https'], ['https://u:p@example.com/', 'Only https']] as const) await expect(postPublic(url, '{}', {})).rejects.toThrow(why)
})

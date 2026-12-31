// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import type { RawDocument } from '@audre/document-format'
import { fetchPublic, importFile, importUrl, postPublic } from '../src/index.ts'
import { resolvePath } from '../src/epub.ts'
import { isPublicAddress } from '../src/fetch.ts'
import { layoutToSections, toLines, type Line } from '../src/pdf.ts'
import { withNumbers } from '../src/word.ts'
import { epub, pdf, type Run } from './fixtures.ts'

const texts = (d: RawDocument) => d.sections.map(s => [s.title, ...s.blocks.map(b => b.text)])
const load = (data: Uint8Array | string, name: string) => importFile({ data: typeof data === 'string' ? strToU8(data) : data, name })

/** A small Word file: paragraphs, rules for numbers, and styles. */
function word(body: string, rules: string, styles: string): Uint8Array {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships', T = 'application/vnd.openxmlformats-officedocument.wordprocessingml'
  return zipSync({ '[Content_Types].xml': strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${T}.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="${T}.numbering+xml"/><Override PartName="/word/styles.xml" ContentType="${T}.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`), 'word/_rels/document.xml.rels': strToU8(`<Relationships xmlns="${P}"><Relationship Id="r2" Type="${R}/numbering" Target="numbering.xml"/><Relationship Id="r3" Type="${R}/styles" Target="styles.xml"/></Relationships>`),
    'word/document.xml': strToU8(`<w:document ${W}><w:body>${body}</w:body></w:document>`), 'word/numbering.xml': strToU8(`<w:numbering ${W}>${rules}</w:numbering>`), 'word/styles.xml': strToU8(`<w:styles ${W}>${styles}</w:styles>`) })
}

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
  test('footnotes and endnotes are known as notes, whatever is inside them', async () => {
    const doc = await load(epub({ 'one.xhtml': '<html xmlns:epub="http://www.idpf.org/2007/ops"><body><h1>One</h1><p>Text.<a epub:type="noteref" href="#n">1</a></p><aside epub:type="footnote" id="n"><p>1. Aside.</p><blockquote>Quoted.</blockquote></aside><p>More.</p><section role="doc-endnotes"><h2>Notes</h2><ol><li>End.</li></ol></section><ul><li>Item</li></ul></body></html>' }), 'x.epub')
    expect(doc.sections.flatMap(s => s.blocks).map(b => [b.kind, b.text])).toEqual([['heading', 'One'], ['paragraph', 'Text.[1]'], ['note', '1. Aside.'], ['note', 'Quoted.'], ['paragraph', 'More.'], ['heading', 'Notes'], ['note', 'End.'], ['listItem', 'Item']])
  })
  test('the footnotes of a Word file', async () => {
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', P = 'http://schemas.openxmlformats.org/package/2006/relationships'
    const file = zipSync({ '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>'),
      '_rels/.rels': strToU8(`<Relationships xmlns="${P}"><Relationship Id="r1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`), 'word/_rels/document.xml.rels': strToU8(`<Relationships xmlns="${P}"><Relationship Id="r2" Type="${R}/footnotes" Target="footnotes.xml"/></Relationships>`),
      'word/document.xml': strToU8(`<w:document ${W}><w:body><w:p><w:r><w:t>The lamp was lit.</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p></w:body></w:document>`), 'word/footnotes.xml': strToU8(`<w:footnotes ${W}><w:footnote w:id="2"><w:p><w:r><w:t>By Ada.</w:t></w:r></w:p></w:footnote></w:footnotes>`) })
    const blocks = (await load(file, 'x.docx')).sections.flatMap(s => s.blocks); expect(blocks.map(b => b.kind)).toEqual(['paragraph', 'note']); expect(blocks[0]!.text).toBe('The lamp was lit.[1]'); expect(blocks[1]!.text).toContain('By Ada.')
  })
  test('the numbers of a Word file are counted by its own rules', async () => {
    const level = (n: number, format: string, text: string, more = '') => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`, p = (text: string, num = '', more = '') => `<w:p><w:pPr>${num}${more}</w:pPr>${text && `<w:r><w:t>${text}</w:t></w:r>`}</w:p>`, at = (id: number, l = 0) => `<w:numPr><w:ilvl w:val="${l}"/><w:numId w:val="${id}"/></w:numPr>`
    const file = word([p('Terms', '<w:pStyle w:val="Clause"/>'), p('First', at(1, 1)), p('Between'), p('Second', at(1, 1)), p('Sub', at(1, 2)), p('', at(1, 1)), p('Fourth', at(1, 1)), p('', '<w:pStyle w:val="Clause"/>', '<w:sectPr/>'), p('Fees', '<w:pStyle w:val="Clause"/>'), p('Again', at(1, 1)), p('Restarted', at(3)), p('Dot', at(2)), p('Was one', '', `<w:pPrChange w:id="1"><w:pPr>${at(1)}</w:pPr></w:pPrChange>`), p('Off', '<w:pStyle w:val="Clause"/><w:numPr><w:numId w:val="0"/></w:numPr>')].join(''),
      `<w:abstractNum w:abstractNumId="7">${level(0, 'upperRoman', 'Article %1.', '<w:pStyle w:val="Clause"/>')}${level(1, 'decimal', '%1.%2', '<w:isLgl/>')}${level(2, 'lowerLetter', '(%3)')}</w:abstractNum><w:abstractNum w:abstractNumId="8">${level(0, 'bullet', '•')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="7"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="8"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="7"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="26"/></w:lvlOverride></w:num>`,
      '<w:style w:type="paragraph" w:styleId="Clause"><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr></w:style>')
    expect((await load(file, 'x.docx')).sections.flatMap(s => s.blocks).map(b => b.text)).toEqual(['Article I. Terms', '1.1 First', 'Between', '1.2 Second', '(a) Sub', '1.4 Fourth', 'Article II. Fees', '2.1 Again', 'Article XXVI. Restarted', 'Dot', 'Was one', 'Off'])
  })
  test('a Word file with very many paragraphs is counted quickly, from 0 when it names no start', () => {
    const n = 150_000, file = new Map(Object.entries({ 'word/document.xml': `<w:document><w:body>${'<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>a</w:t></w:r></w:p>'.repeat(n)}${'<w:p><w:pPr>'.repeat(n)}</w:body></w:document>`, 'word/numbering.xml': '<w:numbering><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>' }).map(([k, v]) => [k, strToU8(v)]))
    const t = performance.now(), out = new TextDecoder().decode(withNumbers(file)); expect(performance.now() - t).toBeLessThan(5000); expect(out).toContain('>149999. <')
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
  test('footnotes wait for the end of the paragraph around them, and numbers in the text lead to them', async () => {
    const small = (y: number, text: string, x = 60): Run => ({ x, y, size: 8, text }), mark = (x: number, y: number, n: string): Run => ({ x, y, size: 6, text: n })
    const doc = await load(pdf([
      [...column(60, ['Lamps are warm', 'and the evening is long, which is why the', 'people of the house sat down together and'], 700), mark(140, 704, '1'), small(100, '1 See the lamp book, which is long and'), small(90, 'has many pages.'), mark(60, 74, '2'), small(70, 'Not about lamps at all, but it goes', 66)],
      [...column(60, ['read aloud until the oil ran out. Then', 'they went to bed at x', 'and slept.'], 700), mark(172, 690, '2'), small(100, 'on over here.'), small(90, '3 A third.')],
      [...column(60, ['A new day.'], 700), small(300, 'Figure 1. Weights of lamps, in the units'), small(290, '4 kilograms, 5 kilograms')],
    ]), 'notes.pdf')
    expect(doc.sections.flatMap(s => s.blocks).map(b => [b.kind, b.text])).toEqual([
      ['paragraph', 'Lamps are warm[1] and the evening is long, which is why the people of the house sat down together and read aloud until the oil ran out. Then they went to bed at x² and slept.'],
      ['note', '1 See the lamp book, which is long and has many pages.'], ['note', '2 Not about lamps at all, but it goes on over here.'], ['note', '3 A third.'],
      ['paragraph', 'A new day.'], ['paragraph', 'Figure 1. Weights of lamps, in the units 4 kilograms, 5 kilograms']])
  })
  test('a scan is reported, not imported as an empty book', async () => {
    await expect(load(pdf([[], []]), 'scan.pdf')).rejects.toThrow('probably a scan')
  })
  test('formulas and the pieces of a chart stand apart, powers are kept, and sentences with mathematics stay whole', () => {
    const line = (text: string, y: number, x = 50, size = 10): Line => ({ text, x, right: x + text.length * 5, y, size }), full = 'Plain words that make up the body of the page, one line after another, in order.'
    const read = (lines: Line[]) => layoutToSections([{ number: 1, width: 600, height: 800, lines }], [], 'T').sections.flatMap(s => s.blocks).map(b => [b.kind, b.text])
    expect(read([line(full, 700), line('and so the rate is', 688), line('r = a + b (1)', 660, 200), line('where a = 1 and b is the rest, for all k ≤ n and x ∈ X. Let c = 2, d = 3', 632), line('k = 5.', 620),
      line('0.1', 590, 200, 7), line('Now we compute', 585, 50), line('0.2', 580, 200, 7), line('Loss', 570, 200, 7), line('0.3', 560, 200, 7), line(full, 530)])).toEqual([
      ['paragraph', `${full} and so the rate is`], ['formula', 'r = a + b (1)'], ['paragraph', 'where a = 1 and b is the rest, for all k ≤ n and x ∈ X. Let c = 2, d = 3 k = 5.'], ['formula', '0.1'], ['paragraph', 'Now we compute'], ['formula', '0.2 Loss 0.3'], ['paragraph', full]])
    // A story has short lines, numbers and stars, and none of them is a formula.
    expect(read([line('12', 740, 290), line('“No.”', 700, 65), line('* * *', 670, 280), line('He knew.', 640, 65), line('Oh!', 628, 65), line(full, 600)]).map(b => b[0])).not.toContain('formula')
    const item = (text: string, x: number, y = 500, size = 10) => ({ text, x, y, width: text.length * size / 2, size })
    expect(toLines([item('It took 10', 50), item('6', 100, 504, 7), item(' steps of R', 104), item('ij', 159, 498, 7), item(' and x', 166), item('−1', 196, 504, 7), item('.', 203)]).map(l => l.text)).toEqual(['It took 10⁶ steps of Rij and x⁻¹.'])
    expect(toLines([item('the square g', 50), item('t', 110, 498, 7), item('2', 114, 504, 7), item(' is', 118)]).map(l => l.text)).toEqual(['the square gt² is'])
  })
  test('a page of a million scripts is laid out quickly', () => {
    const started = Date.now(); toLines(Array.from({ length: 60_000 }, (_, i) => ({ text: 'i', x: i % 500, y: 500 - (i % 3), width: 3, size: i % 2 ? 6 : 10 }))); expect(Date.now() - started).toBeLessThan(5000)
  })
  test('a chapter begins at its own title, even when that is printed on two lines', () => {
    const line = (text: string, y: number, size = 10): Line => ({ text, x: 50, right: 50 + text.length * 5, y, size }), body = (y: number) => line('Plain words that make up the body of the page, line after line.', y)
    const { sections } = layoutToSections([{ number: 1, width: 600, height: 800, lines: [line('ONE', 700, 14), body(660), body(648), line('[9] The end of the list. 1999.', 600), line('A LONG TITLE THAT', 540, 14), line('GOES ON', 500, 14), body(460), body(448)] }], [{ title: 'One', page: 1 }, { title: 'A long title that goes on', page: 1 }], 'T')
    expect(sections.map(s => [s.title, s.blocks[0]!.text])).toEqual([['One', 'ONE'], ['A long title that goes on', expect.stringMatching(/^A LONG TITLE THAT/)]])
  })
})

test.each([['x.epub', [1, 2, 3], 'not a readable EPUB'], ['x.pdf', [72, 105], 'not a readable PDF'], ['x.docx', [72, 105], 'not a readable Word'], ['x.txt', [72, 1, 2], 'Audre can open']] as const)('%s that is not one inside is refused', async (name, data, message) => { await expect(importFile({ data: new Uint8Array(data), name })).rejects.toThrow(message) })

test('mathematics in a web page or book is kept', async () => {
  const math = (inner: string, more = '') => `<math${more}><semantics><mrow>${inner}</mrow><annotation encoding="application/x-tex">\\frac{a}{b}</annotation></semantics></math>`, square = '<msup><mi>x</mi><mn>2</mn></msup>'
  const blocks = (await load(`<h1>M</h1><p>Let ${math(square)} be 10<sup>6</sup> m<sup>2</sup>.</p>${math(`${square}<mo>=</mo><mfrac><mi>a</mi><mi>b</mi></mfrac>`, ' display="block"')}<p>Done.</p>`, 'm.html')).sections.flatMap(s => s.blocks)
  expect(blocks.map(b => [b.kind, b.text])).toEqual([['heading', 'M'], ['paragraph', 'Let x² be 10⁶ m².'], ['formula', 'x² = a/b'], ['paragraph', 'Done.']])
})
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

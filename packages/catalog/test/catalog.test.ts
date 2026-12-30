// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, zipSync } from 'fflate'
import { describe, expect, it } from 'vitest'
import { parseEpub } from '../../ingest/src/epub.ts'
import { parseFeed } from '../../ingest/src/feed.ts'
import { chaptersOf } from '../src/chapters.ts'
import type { Edition } from '../src/standard-ebooks.ts'
import { coverAllowed, importBook, latestDeath, offered, opds, readEdition, records, refusals, repository, save, toEpub, yearsIn, type BookRecord } from '../src/index.ts'

const bytes = (s: string) => new TextEncoder().encode(s), text = (b?: Uint8Array) => new TextDecoder().decode(b)
const CC0 = 'The creators of, and contributors to, this ebook dedicate their contributions to the worldwide public domain via the terms in the [CC0 1.0 Universal Public Domain Dedication](https://creativecommons.org/publicdomain/zero/1.0/).'
const page = (body: string) => `<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body>${body}</body></html>`
interface Made { people?: [name: string, roles: string[]][]; colophon?: string; license?: string }
/** A made-up book, laid out as Standard Ebooks does. */
const book = ({ people = [['Ann Writer', ['aut']], ['Bo Painter', ['art']], ['Cy Typist', ['trc', 'bkp']]], colophon = 'was published in <time>1901</time> by Ann Writer.', license = CC0 }: Made = {}) => zipSync({
  'book-abc/LICENSE.md': bytes(license), 'book-abc/images/cover.jpg': bytes('painting'), 'book-abc/src/mimetype': bytes('application/epub+zip'),
  'book-abc/src/META-INF/container.xml': bytes('<container><rootfiles><rootfile full-path="epub/content.opf"/></rootfiles></container>'),
  'book-abc/src/epub/images/cover.svg': bytes('<svg>painting</svg>'), 'book-abc/src/epub/text/colophon.xhtml': bytes(page(`<p><i>Lamp</i> ${colophon}</p><p>This ebook was produced in 2015.</p>`)),
  'book-abc/src/epub/text/titlepage.xhtml': bytes(page('<h1>Lamp</h1>')), 'book-abc/src/epub/text/chapter-1.xhtml': bytes(page('<h2>One</h2><p>The lamp was lit.</p>')), 'book-abc/src/epub/toc.xhtml': bytes(page('<nav epub:type="toc"><a href="text/titlepage.xhtml">Titlepage</a><a href="text/chapter-1.xhtml">One</a></nav>')),
  'book-abc/src/epub/content.opf': bytes(`<package><metadata xmlns:dc="x"><dc:identifier>https://standardebooks.org/ebooks/ann/lamp</dc:identifier><dc:title>Lamp</dc:title><dc:language>en-US</dc:language><meta property="schema:abstract">A lamp is lit.</meta>
    ${people.map(([name, roles], i) => `<dc:contributor id="p${i}">${name}</dc:contributor>${roles.map(r => `<meta property="role" refines="#p${i}">${r}</meta>`).join('')}<link href="https://en.wikipedia.org/wiki/${name.replace(' ', '_')}" refines="#p${i}" rel="schema:sameAs"/>`).join('')}</metadata>
    <manifest><item href="images/cover.svg" id="cover.svg" media-type="image/svg+xml" properties="cover-image"/><item href="text/titlepage.xhtml" id="t" media-type="application/xhtml+xml"/><item href="text/chapter-1.xhtml" id="c1" media-type="application/xhtml+xml"/><item href="text/colophon.xhtml" id="c" media-type="application/xhtml+xml"/><item href="toc.xhtml" id="toc" properties="nav" media-type="application/xhtml+xml"/></manifest>
    <spine><itemref idref="t"/><itemref idref="c1"/><itemref idref="c"/></spine></package>`),
})
const bring = (made: Made, died: Record<string, number | null> = {}) => importBook('ann_lamp', { on: '2026-12-30', sources: { repository: async () => ({ commit: 'a'.repeat(40), archive: book(made) }), death: async link => { const name = link!.split('/').at(-1)!; return { died: name in died ? died[name]! : 1920, source: 'https://www.wikidata.org/wiki/Q1' } } } })

describe('what keeps a book out', () => {
  it('lets a plain old book wait for a person, and never approves by itself', async () => {
    const { record, problems } = await bring({}); expect(problems).toEqual([]); expect(record).toMatchObject({ title: 'Lamp', author: 'Ann Writer', published: { first: 1901 }, approved: null, cover: { name: 'Bo Painter' }, people: [{ name: 'Ann Writer', roles: ['author'] }] })
    expect(offered(record, 2026)).toBe(false); expect(offered({ ...record, approved: { by: 'Pat', on: '2026-12-30' } }, 2026)).toBe(true); expect(offered({ ...record, approved: { by: 'Pat', on: '2026-12-30' }, removed: { on: '2026-12-31', why: 'A claim' } }, 2026)).toBe(false)
  })
  it.each<[string, Made, Record<string, number | null>, RegExp]>([
    ['an author who died in 1962', {}, { Ann_Writer: 1962 }, /Ann Writer \(author\) died in 1962/],
    ['a late translator', { people: [['Ann Writer', ['aut']], ['Di Late', ['trl']]] }, { Di_Late: 1958 }, /Di Late \(translator\)/],
    ['a modern preface', { people: [['Ann Writer', ['aut']], ['Ed New', ['wpr']]] }, { Ed_New: null }, /could say when Ed New \(preface\)/],
    ['a role we do not know', { people: [['Ann Writer', ['aut']], ['Flo Odd', ['zzz', 'trc']]] }, { Flo_Odd: null }, /unknown role zzz/],
    ['a translation from 1935', { colophon: 'was published in <time>1880</time> and translated in <time>1935</time>.' }, {}, /published in 1935/],
    ['no year at all', { colophon: 'was published long ago.' }, {}, /not known/],
    ['nobody named as its author', { people: [['Di Late', ['trl']]] }, {}, /no author/],
  ])('%s', async (_, made, died, reason) => { const { record, problems } = await bring(made, died); expect(problems.join('\n')).toMatch(reason); expect(offered({ ...record, approved: { by: 'Pat', on: '2026-12-30' } }, 2026)).toBe(false) })
  it('counts whole calendar years', () => {
    const r = (first: number, died: number) => ({ published: { first, years: [] }, people: [{ name: 'Ann', roles: ['author'], died, source: null }] })
    expect(refusals(r(1931, 1941), 2026)).toHaveLength(1); expect(refusals(r(1931, 1941), 2027)).toEqual([]); expect(refusals(r(1900, 1947), 2026)).toHaveLength(1); expect(refusals(r(1900, 1946), 2026)).toHaveLength(1); expect(refusals(r(1900, 1946), 2027)).toEqual([])
  })
  it('stops at a license it does not know', () => expect(() => readEdition(book({ license: 'All rights reserved' }))).toThrow(/license/))
  it('asks only for a repository, never another address', async () => { for (const bad of ['../other', 'a/b', 'https://x.test', '']) await expect(repository(bad)).rejects.toThrow(/name of a repository/) })
})
describe('facts', () => {
  it('reads years, old ones too, and the edition the text follows', () => {
    expect(yearsIn(page('<p>was written between <time datetime="0170">170</time> and <time>180</time>. Translated in <time>1862</time>.</p><p>based on a transcription of the <time>1870</time> edition</p>'))).toMatchObject({ first: 170, years: [170, 180, 1862, 1870], notes: [/1870/.source && 'The text follows the 1870 edition.'] })
  })
  it('takes the latest year of death anyone states, and none that is vague', () => {
    const claim = (time: string, precision = 11, rank = 'normal') => ({ rank, mainsnak: { snaktype: 'value', datavalue: { value: { time, precision } } } })
    expect(latestDeath([claim('+1851-02-01T00:00:00Z'), claim('+1852-00-00T00:00:00Z', 9)])).toBe(1852); expect(latestDeath([claim('+1900-00-00T00:00:00Z', 7)])).toBeNull(); expect(latestDeath([])).toBeNull(); expect(latestDeath([claim('+1851-01-01T00:00:00Z'), claim('+1999-01-01T00:00:00Z', 11, 'deprecated')])).toBe(1851)
    expect(latestDeath([{ rank: 'normal', mainsnak: { snaktype: 'somevalue' } }])).toBeNull()
  })
})
describe('the finished file', () => {
  it('leaves a painting out of the file when its painter died too recently', async () => {
    const { record, edition } = await bring({}, { Bo_Painter: 1981 }); expect(coverAllowed(record, 2026)).toBe(false); expect(record.notes.join()).toContain('Bo Painter died in 1981')
    for (const [name, data] of Object.entries(unzipSync(toEpub(edition, { cover: false })))) { expect(name).not.toContain('cover'); expect(text(data)).not.toMatch(/painting|cover\.svg/) }
    expect(Object.keys(unzipSync(toEpub(edition, { cover: true })))).toContain('epub/images/cover.svg')
  })
  it('is the same every time, opens in Audre, and starts with the first chapter', async () => {
    const { edition } = await bring({}), one = toEpub(edition, { cover: true }); expect(Buffer.from(toEpub(edition, { cover: true })).equals(Buffer.from(one))).toBe(true); expect(text(one.subarray(30, 58))).toBe('mimetypeapplication/epub+zip')
    expect(parseEpub(one).sections.map(s => s.title)).toEqual(['One']); expect(text(unzipSync(one)['epub/text/colophon.xhtml'])).toContain('Lamp')
  })
})
describe('chapters for the website', () => {
  const made = (files: Record<string, string>, toc: string) => {
    const names = Object.keys(files).filter(f => f.endsWith('.xhtml')).map(f => f.slice(0, -6))
    return { title: 'Lamp', files: new Map(Object.entries({
      'src/epub/content.opf': `<package><manifest>${names.map(n => `<item id="${n}" href="text/${n}.xhtml"/>`).join('')}</manifest><spine>${names.map(n => `<itemref idref="${n}"/>`).join('')}</spine></package>`, 'src/epub/toc.xhtml': page(toc),
      ...Object.fromEntries(Object.entries(files).map(([f, s]) => [f.endsWith('.xhtml') ? `src/epub/text/${f}` : `src/epub/images/${f}`, s])),
    }).map(([k, v]) => [k, bytes(v)])) } as Edition
  }
  const toc = (...links: [string, string][]) => links.map(([f, t]) => `<a href="text/${f}.xhtml">${t}</a>`).join('')
  it('names them, drops pages about the edition, and joins a part to its first chapter', () => {
    const e = made({ 'titlepage.xhtml': page('<h1>Lamp</h1>'), 'dedication.xhtml': page('<p>To Bo</p>').replace('<body>', '<body xmlns:epub="x" epub:type="frontmatter">'), 'part-1.xhtml': page('<h2>Part I</h2>'), 'chapter-1.xhtml': page('<h3>I</h3><p>Lit.</p><h5>Later</h5><p>Out.</p>'), 'colophon.xhtml': page('<p>Made</p>') }, toc(['dedication', 'Dedication'], ['part-1', 'Part I'], ['chapter-1', 'I']))
    expect(chaptersOf(e, 'lamp').chapters).toEqual([{ slug: 'dedication', title: 'Dedication', front: true, html: '<p>To Bo</p>' }, { slug: 'chapter-1', title: 'Chapter I', part: 'Part I', html: '<p>Lit.</p><h2>Later</h2><p>Out.</p>' }])
  })
  it('lets nothing through that could run or lead astray', () => {
    const bad = '<p onclick="x()" style="color:red">Hi <a href="javascript:x()">one</a> <a href="../../../etc">two</a> <a href="chapter-1.xhtml#n1">three</a> <a href="https://a.test/?q=&quot;&gt;">four</a> &lt;script&gt;</p><script>x()</script><iframe src="https://a.test"/><img src="https://a.test/i.png" onerror="x()"/><img src="../images/ok.png" alt="A &quot;lamp&quot;"/>'
    const { chapters, pictures } = chaptersOf(made({ 'chapter-1.xhtml': page(bad), 'ok.png': 'png' }, toc(['chapter-1', 'I'])), 'lamp')
    expect(chapters[0]!.html).toBe('<p>Hi <span>one</span> <span>two</span> <a href="/books/lamp/chapter-1#n1">three</a> <a href="https://a.test/?q=&quot;&gt;">four</a> &lt;script&gt;</p><img src="/library/lamp/ok.png" alt="A &quot;lamp&quot;" loading="lazy">'); expect([...pictures.keys()]).toEqual(['ok.png'])
  })
  it('refuses a drawing with a program in it', () => { for (const svg of ['<svg><script>x()</script></svg>', '<svg onload="x()"/>']) expect(() => chaptersOf(made({ 'chapter-1.xhtml': page('<p>Hi</p><img src="../images/a.svg"/>'), 'a.svg': svg }, toc(['chapter-1', 'I'])), 'lamp')).toThrow(/plain drawing/) })
})
describe('the records in this repository', () => {
  // H. G. Wells died in 1946, so his two were approved a few days before they could be shown.
  const all = records(), year = Math.max(2027, new Date().getFullYear())
  it('all pass the rules, name their sources and their exact version', () => {
    expect(all.length).toBeGreaterThan(0)
    for (const r of all) { expect(refusals(r, year), r.title).toEqual([]); expect(r.source.commit).toMatch(/^[0-9a-f]{40}$/); expect(r.source.contents).toMatch(/^[0-9a-f]{64}$/); expect(r.summary && r.words && r.hours && r.chapters, r.title).toBeTruthy(); for (const p of r.people) expect(p.source, p.name).toMatch(/^https:\/\/www\.wikidata\.org\/wiki\/Q\d+$/); if (r.approved) expect(r.approved.by.trim()).not.toBe('') }
  })
  it('cannot be written outside their folder', () => { const dir = mkdtempSync(join(tmpdir(), 'catalog-')); expect(() => save({ id: '../x' } as BookRecord, dir)).toThrow() })
})

describe('the catalog for reading apps', () => {
  it('is read back whole, whatever a title holds', () => {
    const lamp = { id: 'ann-writer-lamp', title: 'Lamp & "Oil" <or not>', author: 'Ann Writer', summary: 'A lamp\u0001 is lit.', language: 'en-US', genres: ['Fiction'], year: 1901, added: '2026-12-30', bytes: 9, cover: true }
    const made = opds([lamp, { ...lamp, id: 'old', title: 'Old', year: 170, cover: false }], 'https://example.com'), feed = parseFeed(made, 'https://example.com/books/opds.xml')
    expect(feed).toMatchObject({ title: 'Free books from Audre', next: null }); expect(feed.entries[0]).toMatchObject({ title: 'Lamp & "Oil"', author: 'Ann Writer', summary: 'A lamp is lit.', kind: 'book', url: 'https://example.com/library/ann-writer-lamp.epub' })
    // Audre drops what looks like markup in a title. The file itself keeps it, made harmless.
    expect(made).toContain('<title>Lamp &amp; &quot;Oil&quot; &lt;or not&gt;</title>'); expect(feed.entries).toHaveLength(2); expect(made.match(/image\/thumbnail/g)).toHaveLength(1); expect(made.match(/dc:issued>/g)).toHaveLength(2)
  })
})

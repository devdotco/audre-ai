// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { importUrl, parseFeed, reach, readFeed } from '../src/index.ts'
import { epub } from './fixtures.ts'

const at = 'https://site.test/feed/'
test('RSS: titles in CDATA, relative links, guids, dates and pictures with titles of their own', () => {
  const f = parseFeed(`<?xml version="1.0"?><rss version="2.0" xmlns:media="m" xmlns:dc="d"><channel><title>Harbor &amp; Sea</title><link>https://site.test</link><image><title>Logo</title></image>
    <item><media:title>a photo</media:title><title><![CDATA[Nine boats <b>left</b>]]></title><link>/boats</link><dc:creator>Ann Lee</dc:creator><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate><description>&lt;p&gt;It was &amp;amp; is late.&lt;/p&gt;&lt;script&gt;x()&lt;/script&gt;</description></item>
    <item><title>By guid</title><guid>https://site.test/2</guid></item><item><title>Not a link</title><guid isPermaLink="false">abc</guid></item><item><title>Bad</title><link>javascript:alert(1)</link></item></channel></rss>`, at)
  expect(f).toEqual({ title: 'Harbor & Sea', url: at, next: null, entries: [{ title: 'Nine boats left', author: 'Ann Lee', summary: 'It was & is late.', published: '2026-12-21T10:00:00.000Z', url: 'https://site.test/boats', kind: 'page' }, { title: 'By guid', author: '', summary: '', published: null, url: 'https://site.test/2', kind: 'page' }] })
})
test('Atom from a website is a list of pages', () => {
  expect(parseFeed('<feed xmlns="http://www.w3.org/2005/Atom"><title>Notes</title><link rel="next" href="?p=2"/><entry><title>One</title><author><name>Bo</name></author><link rel="alternate" type="text/html" href="one"/><updated>2026-12-01T00:00:00Z</updated><summary>S</summary></entry></feed>', at)).toMatchObject({ title: 'Notes', next: 'https://site.test/feed/?p=2', entries: [{ title: 'One', author: 'Bo', url: 'https://site.test/feed/one', kind: 'page' }] })
})
test('OPDS 1: shelves, the best format, formats Audre cannot open, and nothing for sale', () => {
  const A = 'http://opds-spec.org/acquisition', f = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom"><title>Shelf</title><entry><title>By author</title><link type="application/atom+xml;profile=opds-catalog" href="/authors"/></entry>
    <entry><title>Alice</title><author><name>Lewis Carroll</name></author><link rel="http://opds-spec.org/image" href="/c.jpg" type="image/jpeg"/><link rel="${A}" type="application/pdf" href="/a.pdf"/><link rel="${A}/open-access" type="application/epub+zip" href="/a.epub"/></entry>
    <entry><title>Kindle only</title><link rel="${A}" type="application/x-mobipocket-ebook" href="/k.mobi"/></entry><entry><title>For sale</title><link rel="${A}/buy" type="application/epub+zip" href="/buy"/></entry></feed>`, at)
  expect(f.entries.map(e => [e.title, e.kind, e.url])).toEqual([['By author', 'catalog', 'https://site.test/authors'], ['Alice', 'book', 'https://site.test/a.epub'], ['Kindle only', 'other', 'https://site.test/k.mobi'], ['For sale', 'other', 'https://site.test/buy']])
})
test('OPDS 2', () => {
  const f = parseFeed(JSON.stringify({ metadata: { title: 'Two' }, links: [{ rel: 'next', href: '/2' }], navigation: [{ title: 'New', href: '/new', type: 'application/opds+json' }], publications: [{ metadata: { title: { en: 'Emma' }, author: [{ name: 'Jane Austen' }] }, links: [{ rel: 'http://opds-spec.org/acquisition/open-access', href: 'emma.epub', type: 'application/epub+zip' }] }] }), at)
  expect(f).toMatchObject({ title: 'Two', next: 'https://site.test/2', entries: [{ title: 'New', kind: 'catalog' }, { title: 'Emma', author: 'Jane Austen', kind: 'book', url: 'https://site.test/feed/emma.epub' }] })
})
test('things that are not feeds are refused, quickly', () => {
  for (const s of ['', 'hello', '{"a":1}', '{broken', '<html><body>x</body></html>', '<a>'.repeat(1000)]) expect(() => parseFeed(s, at)).toThrow()
})
test('a hostile feed cannot keep the reader busy', async () => {
  const start = performance.now(), item = (text: string) => `<rss><channel><title>t</title>${`<item><title>x</title><description>${text}</description><link>https://a.test</link></item>`.repeat(20)}</channel></rss>`
  for (const s of ['&lt;', '&lt;script', '&lt;!--', '&lt;a ', ' ', '&amp;amp']) expect(parseFeed(item(s.repeat(300_000 / s.length)), at).entries).toHaveLength(20)
  await expect(readFeed(`${base}/comments`, { lan: true })).rejects.toThrow(); await expect(readFeed(`${base}/links`, { lan: true })).rejects.toThrow('does not name a feed')
  // One second on a quiet computer. Without the limits, it is minutes.
  expect(performance.now() - start).toBeLessThan(15_000)
}, 30_000)

let server: Server, base: string
beforeAll(async () => {
  const book = Buffer.from(epub({ 'one.xhtml': '<html><body><h1>One</h1><p>It begins.</p></body></html>' }))
  server = createServer((q, r) => {
    if (q.url === '/') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!DOCTYPE html><html><head><link rel="stylesheet" href="x.css"><link href="/rss?a=1&amp;b=2" type="application/rss+xml" rel="alternate"></head></html>')
    if (q.url === '/rss?a=1&b=2') return r.writeHead(200, { 'content-type': 'application/rss+xml' }).end('<rss><channel><title>Home</title><item><title>x</title><link>/x</link></item></channel></rss>')
    if (q.url === '/away') return r.writeHead(302, { location: 'http://10.0.0.1/' }).end()
    if (q.url === '/comments') return r.writeHead(200, { 'content-type': 'text/html' }).end('<!-- a -->'.repeat(50_000) + 'x')
    if (q.url === '/links') return r.writeHead(200, { 'content-type': 'text/html' }).end('<html>' + '<link rel'.repeat(50_000))
    if (q.url === '/plain') return r.writeHead(200, { 'content-type': 'text/html' }).end('<html><head></head></html>')
    r.writeHead(200, { 'content-type': 'application/epub+zip' }).end(book)
  }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}); afterAll(() => server.close())
test('a website leads to its feed, and only the named computer on a network may be private', async () => {
  expect(await readFeed(base, { lan: true })).toMatchObject({ title: 'Home', entries: [{ url: `${base}/x` }] })
  await expect(readFeed(base)).rejects.toThrow('private network'); await expect(readFeed(`${base}/away`, { lan: true })).rejects.toThrow('private network'); await expect(readFeed(`${base}/plain`, { lan: true })).rejects.toThrow('does not name a feed')
})
test('a book whose address has no file name still opens', async () => { const { document } = await importUrl(`${base}/opds/get/12/`, { allow: await reach(base) }); expect(document.sections.length).toBeGreaterThan(0) })

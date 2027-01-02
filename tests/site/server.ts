// SPDX-License-Identifier: AGPL-3.0-only
/** The built site beside a stand-in for Payload, which holds one honest article, one hidden one and one that tries to misbehave. */
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'

const PORT = 4799, picture = readFileSync(join(import.meta.dirname, '../../apps/marketing/public/og.png'))
const media = `http://127.0.0.1:${PORT}/api/media/file/desk.png?prefix=media`
const sizes = { thumbnail: { url: media.replace('desk', 'desk-400x210'), width: 400 }, hero: { url: null, width: null }, far: { url: 'https://example.com/api/media/file/desk.png', width: 800 } }
const post = (slug: string, title: string, bodyHtml: string, more = {}) => ({ title, slug, fullPath: `/blog/${slug}`, excerpt: `All about ${title.toLowerCase()}.`, bodyHtml, publishedAt: '2026-12-20T10:00:00Z', updatedAt: '2026-12-21T10:00:00Z', featuredImage: { alt: 'A desk with headphones', url: media, width: 1200, height: 630, sizes }, authors: [{ name: 'Test Writer', jobTitle: 'Editor', biography: 'Writes for tests.' }], seo: { robotsIndex: true }, ...more })
const docs = [
  post('listening-on-a-walk', 'Listening on a walk', `<style>.onsite-body{margin:0}</style><div class="onsite-body"><p>Start with <a href="https://audre.ai/voices">a voice you like</a>.</p><h2>Choose a book</h2><p>Any <a href="https://github.com/devdotco/audre-ai">source</a>.</p><figure><img src="${media}" alt="Headphones"><figcaption>On a desk</figcaption></figure>
    <h2>Numbers</h2><table><thead><tr><th scope="col">Book</th><th scope="col">Hours</th></tr></thead><tbody><tr><td data-label="Book">Alice</td><td>2.2</td></tr></tbody></table><h2>A chart</h2><figure class="c" data-chart-type="bar"><div><svg viewBox="0 0 100 40" width="100%" height="auto" role="img" aria-label="A bar"><rect x="0" y="0" width="60" height="20" fill="#0b6b73"/><text x="2" y="35" font-size="8" fill="#111111">Alice</text></svg></div></figure></div>`),
  post('hidden-from-search', 'Hidden from search', '<p>Words.</p>', { seo: { robotsIndex: false } }),
  post('misbehaving', 'Misbehaving', `<p onclick="alert(1)">Safe words.</p><script>document.title='taken'</script><iframe src="https://example.com"></iframe><a href="javascript:alert(1)">Press</a><img src="https://example.com/track.gif" alt="t"><img src=x onerror="document.title='taken'"><form action="https://example.com"><input name="password"></form>`),
]
createServer((q, r) => {
  const u = new URL(q.url!, 'http://x')
  if (/^\/api\/media\/file\/desk(-400x210)?\.png$/.test(u.pathname)) { r.writeHead(200, { 'content-type': 'image/png', 'content-length': picture.length }).end(picture); return }
  if (u.pathname === '/api/media') { r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ docs: u.searchParams.get('where[tenant][equals]') === '7' && u.searchParams.get('where[filename][in]') === 'desk.png' ? [{ filename: 'desk.png', width: 1200, height: 630, sizes }] : [] })); return }
  if (u.pathname === '/api/media/file/page.png') { r.writeHead(200, { 'content-type': 'text/html' }).end('<script>1</script>'); return }
  if (u.pathname === '/api/v1/ready') { r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, waiting: [] })); return }
  // The hosted service, with one plan on sale and the other withdrawn.
  if (u.pathname === '/api/v1/plans') { r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ plans: [{ id: 'cloud', name: 'TLK.ai Books', cents: 799, hours: 50, storageGigabytes: 5 }] })); return }
  if (u.pathname !== '/api/posts' || u.searchParams.get('where[tenant][equals]') !== '7' || u.searchParams.get('where[_status][equals]') !== 'published') { r.writeHead(404).end(); return }
  const slug = u.searchParams.get('where[or][1][slug][equals]'), all = slug ? docs.filter(d => d.slug === slug) : docs, page = Number(u.searchParams.get('page'))
  // One article a page, so that reading only the first page would show.
  r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ docs: all.slice(page - 1, page), hasNextPage: page < all.length }))
}).listen(PORT, '127.0.0.1')
Object.assign(process.env, { AUDRE_PAYLOAD_URL: `http://127.0.0.1:${PORT}`, AUDRE_PAYLOAD_TENANT: '7', AUDRE_CLOUD_URL: `http://127.0.0.1:${PORT}` })
await import('../../apps/marketing/scripts/serve.ts')

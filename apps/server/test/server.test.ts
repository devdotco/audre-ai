// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { decodeWav, type SpeechProvider } from '@audre/tts-contract'
import { Audre } from '../../../packages/client/src/index.ts'
import { SCAN, scan } from '../../../packages/ingest/test/fixtures.ts'
import { createApp, openVault, type AppOptions, type KeyStore } from '../src/index.ts'
import { ROUTES } from '../src/openapi.ts'
import { batches } from '../src/sync.ts'

const tone: SpeechProvider = { info: { id: 'tone', name: 'Tone', local: true, timestamps: 'none', streaming: false, maxInputCharacters: 500, license: 't' }, engineVersion: () => '1', health: async () => ({ ready: true }), voices: async () => [{ id: 'v', name: 'V', locale: 'en-US' }],
  synthesize: async ({ text }) => ({ samples: new Float32Array(text.length * 600).fill(0.2), sampleRate: 24000, engine: '1', characters: text.length, generationMs: 1 }) }
const opened: (() => Promise<void>)[] = []
afterEach(async () => { for (const close of opened.splice(0)) await close() })
function start(options: Partial<AppOptions> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'audre-srv-')), made = createApp({ dataDir, providers: [tone], ...options }); opened.push(made.close)
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await made.app.request(`http://localhost:4747/api/v1${path}`, { method, headers: { host: 'localhost:4747', ...headers }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }) })
    const bytes = new Uint8Array(await r.arrayBuffer()); let json: any; try { json = JSON.parse(Buffer.from(bytes).toString()) } catch { /* binary */ }
    return { status: r.status, headers: r.headers, bytes, json }
  }
  return { ...made, dataDir, call }
}
const voice = 'provider=tone&voice=v'

test('import, read, listen, resume, export, delete', async () => {
  const { call, library } = start()
  const added = await call('POST', '/documents?name=a.md', new TextEncoder().encode('# One\n\nHello there. Bye.\n\n# Two\n\n| a | b |\n|-|-|\n| 1 | 2 |\n'))
  expect(added.status).toBe(201); const { id } = added.json.document
  expect((await call('GET', `/documents/${id}`)).json.document.sections).toHaveLength(2)
  const first = await call('GET', `/documents/${id}/sentences/1/audio?${voice}`); expect(first.headers.get('x-audre-cached')).toBe('false')
  expect(decodeWav(first.bytes).samples.length).toBe(12 * 600 + 0.2 * 24000)
  expect((await call('GET', `/documents/${id}/sentences/1/audio?${voice}`)).headers.get('x-audre-cached')).toBe('true')
  expect((await call('GET', `/documents/${id}/sentences/4/audio?${voice}`)).status).toBe(204)
  expect((await call('GET', `/documents/${id}/sentences/99/audio?${voice}`)).status).toBe(404)
  expect((await call('PUT', `/documents/${id}/position`, { sentence: 2 })).status).toBe(204); expect((await call('PUT', `/documents/${id}/position`, { sentence: 99 })).status).toBe(422)
  expect((await call('GET', '/documents')).json[0].position).toBe(2)
  const job = (await call('POST', `/documents/${id}/exports`, { provider: 'tone', voice: 'v', format: 'wav' })).json.id
  while (library.export(job)!.status !== 'done') await new Promise(r => setTimeout(r, 10))
  const part = await call('GET', `/exports/${job}/file`, undefined, { range: 'bytes=0-3' }); expect([part.status, Buffer.from(part.bytes).toString()]).toEqual([206, 'RIFF'])
  expect((await call('DELETE', `/documents/${id}`)).status).toBe(204); expect((await call('GET', `/exports/${job}/file`)).status).toBe(404); expect(library.audioUsage().files).toBe(0)
})
test('backup leaves no temporary files and restores into a new library', async () => {
  const a = start(), b = start(); await a.call('POST', '/documents/text', { text: 'Some words to keep.' })
  const zip = await a.call('GET', '/backup'); await new Promise(r => setTimeout(r, 50)); expect(readdirSync(a.dataDir).filter(f => f.startsWith('backup-'))).toEqual([])
  expect((await b.call('POST', '/restore', zip.bytes)).json).toEqual({ added: 1, skipped: 0 }); expect((await b.call('POST', '/restore', new Uint8Array([1]))).json.error.code).toBe('bad_backup')
})
test('other websites and rebound hosts are refused', async () => {
  const { call } = start()
  expect((await call('GET', '/documents', undefined, { host: 'evil.example' })).status).toBe(403)
  expect((await call('POST', '/documents/text', { text: 'x' }, { origin: 'https://evil.example' })).status).toBe(403)
  expect((await call('POST', '/documents/text', { text: 'x' }, { origin: 'null' })).status).toBe(403)
  expect((await call('DELETE', '/audio', undefined, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  expect((await call('POST', '/documents/text', { text: 'x' }, { origin: 'http://localhost:4747' })).status).toBe(201)
  const h = (await call('GET', '/documents')).headers; expect(h.get('access-control-allow-origin')).toBeNull(); expect(h.get('content-security-policy')).toContain("default-src 'none'")
})
test('another website cannot make the computer work, and backups are made one at a time', async () => {
  const { call, dataDir } = start(); await call('POST', '/documents/text', { text: 'Some words to keep.' }); const from = (site: string, origin?: string) => ({ 'sec-fetch-site': site, ...(origin ? { origin } : {}) })
  for (const h of [from('cross-site'), from('same-site'), from('cross-site', 'https://evil.example')]) for (const m of ['GET', 'HEAD']) expect((await call(m, '/backup', undefined, h)).status).toBe(403)
  expect((await call('GET', '/documents', undefined, from('same-origin'))).status).toBe(200); await call('HEAD', '/backup'); expect(readdirSync(dataDir).filter(f => f.startsWith('backup-'))).toEqual([])
  expect((await Promise.all([1, 2, 3].map(() => call('GET', '/backup')))).map(r => r.status).sort()).toEqual([200, 409, 409]); await new Promise(r => setTimeout(r, 50)); expect((await call('GET', '/backup')).status).toBe(200)
})
test('the desktop app serves only its own window', async () => {
  const { call } = start({ secret: 'only-the-window-knows' })
  expect((await call('GET', '/documents')).json.error.code).toBe('other_window'); expect((await call('GET', '/documents', undefined, { cookie: 'audre_window=guess' })).status).toBe(403); expect((await call('GET', '/documents', undefined, { cookie: 'audre_window=only-the-window-knows' })).status).toBe(200)
})
test('a saved key stays with the address it was entered for', async () => {
  const seen: (string | undefined)[] = [], server = createServer((q, r) => { seen.push(q.headers.authorization); r.writeHead(500).end() }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); const port = (server.address() as AddressInfo).port
  const { call } = start(), save = (host: string, key?: string) => call('POST', '/providers', { id: 'custom-x', name: 'X', baseUrl: `http://${host}:${port}/v1`, model: 'm', voices: ['v'], monthlyCharacterLimit: 10_000, consent: true, ...(key ? { apiKey: key } : {}) }), { id } = (await call('POST', '/documents/text', { text: 'Some words to say.' })).json.document, listen = () => call('GET', `/documents/${id}/sentences/0/audio?provider=custom-x&voice=v`)
  try { expect((await save('127.0.0.1', 'sk-mine')).status).toBe(201); await listen(); await save('127.0.0.1'); await listen(); await save('localhost'); await listen(); expect(seen.slice(0, 2)).toEqual(['Bearer sk-mine', 'Bearer sk-mine']); expect(seen.slice(2).join()).not.toContain('sk-mine') } finally { server.closeAllConnections(); server.close() }
})
test('a feed cannot lead to another computer on the network, and a damaged book does not stop a search', async () => {
  const server = createServer((_, r) => { r.end('<rss><channel><title>Near</title></channel></rss>') }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/feed`, { call, library } = start()
  try {
    expect((await call('POST', '/feeds/read', { url })).json.title).toBe('Near'); expect((await call('POST', '/feeds/read', { url, from: url })).json.title).toBe('Near'); expect((await call('POST', '/feeds/read', { url, from: 'https://public.example/feed' })).status).toBe(422)
  } finally { server.closeAllConnections(); server.close() }
  for (const text of ['The lamp was lit.', 'The lamp went out.']) await call('POST', '/documents/text', { text }); const real = library.content.bind(library), broken = library.list()[0]!.id; library.content = id => { if (id === broken) throw new SyntaxError('x'); return real(id) }
  expect((await call('GET', '/search?q=lamp')).json.results).toHaveLength(1)
})
test('a long list of notes is sent to the account in parts', () => {
  const at = '2026-12-29T10:00:00.000Z', book = { id: crypto.randomUUID(), revision: 'a'.repeat(64), sentenceCount: 9, title: 'T', author: '', tags: [], detailsAt: '' as const, position: 0, positionAt: '' as const, notes: Array.from({ length: 2500 }, () => ({ id: crypto.randomUUID(), kind: 'highlight' as const, sentence: 0, endSentence: 0, note: 'n'.repeat(3000), createdAt: at, updatedAt: at, removed: false })) }
  const parts = [...batches([book, { ...book, notes: [] }])]; expect(parts.length).toBeGreaterThan(1); expect(parts.flat().reduce((n, b) => n + b.notes.length, 0)).toBe(2500); for (const p of parts) expect(JSON.stringify(p).length).toBeLessThan(5e6)
})
test('password mode', async () => {
  const { call } = start({ password: 'correct horse battery' }), net = { host: 'books.example' }
  expect((await call('GET', '/documents', undefined, net)).status).toBe(401); expect((await call('GET', '/health', undefined, net)).status).toBe(200)
  const ok = await call('POST', '/session', { password: 'correct horse battery' }, net), cookie = ok.headers.get('set-cookie')!
  expect(cookie).toMatch(/HttpOnly.*SameSite=Strict|SameSite=Strict.*HttpOnly/)
  expect((await call('GET', '/documents', undefined, { ...net, cookie: cookie.split(';')[0]! })).status).toBe(200)
  await call('DELETE', '/session', undefined, { ...net, cookie: cookie.split(';')[0]! }); expect((await call('GET', '/documents', undefined, { ...net, cookie: cookie.split(';')[0]! })).status).toBe(401)
  for (let i = 0; i < 10; i++) expect((await call('POST', '/session', { password: 'no' }, net)).status).toBe(401)
  expect((await call('POST', '/session', { password: 'correct horse battery' }, net)).status).toBe(401)
  expect((await start({ password: 'correct horse battery', allowedHosts: ['a.example'] }).call('GET', '/health', undefined, net)).status).toBe(403)
})
test('remote services need consent, and the key is never returned or world readable', async () => {
  const { call, dataDir } = start(), p = { id: 'custom-x', name: 'X', baseUrl: 'https://x.example/v1', model: 'm', voices: ['a'], apiKey: 'sk-secret' }
  expect((await call('POST', '/providers', p)).status).toBe(422); expect((await call('PATCH', '/settings', { remoteProviders: [] })).status).toBe(422)
  expect((await call('POST', '/providers', { ...p, consent: true })).status).toBe(201)
  for (const path of ['/settings', '/status', '/voices']) expect(Buffer.from((await call('GET', path)).bytes).toString()).not.toContain('sk-secret')
  if (process.platform !== 'win32') expect(statSync(join(dataDir, 'secrets.json')).mode & 0o777).toBe(0o600)
  expect((await call('GET', '/voices/sample?provider=custom-x&voice=a')).status).toBe(422)
  await call('PATCH', '/settings', { provider: 'custom-x', voice: 'a' }); await call('DELETE', '/providers/custom-x')
  expect((await call('GET', '/settings')).json.provider).toBe('kokoro-local'); expect(readFileSync(join(dataDir, 'secrets.json'), 'utf8')).toBe('{}')
})
test('bad input gets clear errors', async () => {
  const { call } = start()
  expect((await call('POST', '/documents/url', { url: 'http://169.254.169.254/latest' })).json.error.message).toContain('private network')
  expect((await call('POST', '/documents?name=x.epub', new Uint8Array([80, 75, 3, 4]))).status).toBe(422)
  // One change leaves every other setting as it was.
  const before = (await call('GET', '/settings')).json, words = [{ from: 'Audre', to: 'Aw dree' }]
  await call('PATCH', '/settings', { pronunciations: words, generationRate: 1.2, readTables: true }); await call('PATCH', '/settings', { skipUrls: false })
  expect((await call('GET', '/settings')).json).toEqual({ ...before, pronunciations: words, generationRate: 1.2, readTables: true, skipUrls: false })
  await call('PATCH', '/settings', { pronunciations: [], generationRate: 1, readTables: false, skipUrls: true }); expect((await call('GET', '/settings')).json).toEqual(before)
  expect((await call('GET', '/documents/nope')).status).toBe(404); expect((await call('PATCH', '/settings', { audioCacheMegabytes: -1 })).status).toBe(422); expect((await call('GET', '/nope')).status).toBe(404)
})
test('files outside the web folder are never served', async () => {
  const web = mkdtempSync(join(tmpdir(), 'audre-web-')); (await import('node:fs')).writeFileSync(join(web, 'index.html'), 'APP')
  const { app } = start({ webDir: web })
  for (const p of ['/..%2f..%2f..%2fetc%2fpasswd', '/%2e%2e/%2e%2e/etc/passwd', '/%zz', '/book/1']) expect(await (await app.request(`http://localhost${p}`, { headers: { host: 'localhost' } })).text()).toBe('APP')
})
test('refuses to listen on the network without a password', () => {
  const r = spawnSync(process.execPath, [join(import.meta.dirname, '../src/main.ts')], { env: { ...process.env, AUDRE_HOST: '0.0.0.0', AUDRE_PASSWORD: '', AUDRE_DATA_DIR: mkdtempSync(join(tmpdir(), 'audre-x-')) }, encoding: 'utf8' })
  expect(r.status).toBe(1); expect(r.stderr).toContain('without a password')
})
test('one copy at a time per library, and the lock ends with the app', async () => {
  const first = start(); expect(() => createApp({ dataDir: first.dataDir })).toThrow('already open')
  await opened.splice(0)[0]!(); const again = createApp({ dataDir: first.dataDir }); await again.close()
})
test('the API description covers every address, and nothing else', async () => {
  const { app, call } = start(), served = new Set(app.routes.filter(r => r.method !== 'ALL' && r.path.startsWith('/api/v1/')).map(r => `${r.method} ${r.path.slice('/api/v1'.length)}`))
  expect([...served].sort()).toEqual(Object.keys(ROUTES).sort())
  const { json } = await call('GET', '/openapi.json'); expect(json.openapi).toBe('3.1.0')
  const ids = Object.values(json.paths as Record<string, Record<string, { operationId: string }>>).flatMap(p => Object.values(p).map(o => o.operationId)); expect(new Set(ids).size).toBe(ids.length); expect(ids).toHaveLength(served.size)
  expect(json.paths['/documents/{id}/sentences/{n}/audio'].get.parameters.map((p: { name: string; required: boolean }) => [p.name, p.required])).toEqual([['id', true], ['n', true], ['provider', true], ['voice', true], ['rate', false], ['compact', false]])
  expect((await call('PUT', `/documents/${(await call('POST', '/documents/text', { text: 'One.' })).json.document.id}/position`, { sentence: 5 })).status).toBe(422)
})
test('the client library works against the real server', async () => {
  const { app } = start({ password: 'a long password' }), audre = new Audre({ password: 'a long password', fetch: async (u, i) => app.request(u, { ...i, headers: { host: 'localhost:4747', ...i?.headers as object } }) }), tone = { provider: 'tone', voice: 'v' }
  const { document: d } = await audre.addFile('a.md', new TextEncoder().encode('# One\n\nHello there. Bye.\n\n***\n\n# Two\n\nEnd.\n'))
  expect((await audre.addText('Note', 'Kettle.')).existing).toBe(false); expect(await audre.books()).toHaveLength(2)
  expect((await audre.speech(d.id, 0, tone))!.length).toBeGreaterThan(1000)
  await audre.savePlace(d.id, 2); expect((await audre.open(d.id)).summary.position).toBe(2)
  expect(await audre.annotate(d.id, { kind: 'highlight', sentence: 1, note: 'n' })).toMatchObject({ endSentence: 1, note: 'n' })
  const { name, response } = await audre.audiobook(d.id, { ...tone, format: 'wav', every: 20 }); expect(name).toMatch(/\.wav$/); expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(10_000)
  await audre.remove(d.id); await expect(audre.open(d.id)).rejects.toMatchObject({ name: 'AudreError', status: 404, code: 'not_found' })
  await expect(new Audre({ password: 'wrong', fetch: async (u, i) => app.request(u, { ...i, headers: { host: 'localhost:4747', ...i?.headers as object } }) }).books()).rejects.toMatchObject({ status: 401 })
})
test('API keys move into the system key store when there is one', async () => {
  const hex = (t: string) => Buffer.from(t).toString('hex'), store: KeyStore = { seal: async t => { await new Promise(r => setTimeout(r, 5)); return hex(t) }, open: async s => ({ text: Buffer.from(s, 'hex').toString() }) }
  const key = { id: 'custom-x', name: 'X', baseUrl: 'https://x.example/v1', model: 'm', voices: ['a'], apiKey: 'sk-secret', consent: true }
  const first = start(), { dataDir } = first, file = () => readFileSync(join(dataDir, 'secrets.sealed'), 'utf8'), end = () => opened.splice(0)[0]!(), again = async (s: KeyStore = store) => start({ dataDir, vault: await openVault(dataDir, s) })
  await first.call('POST', '/providers', key); await end()
  // If the key store refuses, the keys stay where they were.
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
  await again({ ...store, seal: async () => { throw new Error('locked') } }); await end(); expect(readdirSync(dataDir)).toContain('secrets.json')
  expect((await (await again()).call('GET', '/status')).json.keychain).toBe(true); await end(); expect(readdirSync(dataDir)).not.toContain('secrets.json'); expect(file()).toBe(hex('{"custom-x":"sk-secret"}'))
  // Two changes at once: the newest is what is kept.
  const third = await again(); await Promise.all([third.call('POST', '/providers', { ...key, id: 'custom-y', apiKey: 'sk-two' }), third.call('DELETE', '/providers/custom-x')]); expect(file()).toBe(hex('{"custom-y":"sk-two"}')); await end()
  // A key store whose own key has changed gets the keys sealed again.
  await again({ seal: async t => `new ${hex(t)}`, open: async s => ({ text: Buffer.from(s, 'hex').toString(), stale: true }) }); await end(); expect(file()).toBe(`new ${hex('{"custom-y":"sk-two"}')}`)
  const broken = await again({ ...store, open: async () => { throw new Error('locked') } }); expect((await broken.call('GET', '/health')).status).toBe(200); quiet.mockRestore()
})

test('a web page is read again from the copy that was kept, as an article, without visiting it', async () => {
  let visits = 0; const { call } = start(), words = 'The keeper counted the boats twice, as he did every night, and wrote the number in a small green book. '
  const site = createServer((_, r) => { visits++; r.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><html><head><title>Boats</title></head><body><nav><ul><li><a href="/a">Cookies and offers</a></li></ul></nav><article><h1>Boats</h1>${`<p>${words.repeat(3)}</p>`.repeat(5)}</article></body></html>`) }).listen(0, '127.0.0.1')
  await new Promise(done => site.once('listening', done)); opened.push(async () => { site.close() }); const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`
  await call('PATCH', '/settings', { feeds: [{ url: `${base}/feed`, title: 'Home' }] }); const { json } = await call('POST', '/documents/url', { url: `${base}/boats`, feed: `${base}/feed` }), text = async () => JSON.stringify((await call('GET', `/documents/${json.document.id}`)).json.document.sections), before = await text()
  expect(before).toContain('counted the boats'); expect(before).not.toContain('Cookies'); const again = await call('POST', `/documents/${json.document.id}/reread`, {}); expect(again.status).toBe(200); expect(again.json.updated).toBe(false); expect(await text()).toBe(before); expect(visits).toBe(1)
})
test('a book server on the home network works once followed, and only for that server', async () => {
  const { call } = start(), site = createServer((q, r) => q.url === '/opds' ? r.writeHead(200, { 'content-type': 'application/atom+xml' }).end('<feed xmlns="http://www.w3.org/2005/Atom"><title>Shelf</title><entry><title>Tides</title><link rel="http://opds-spec.org/acquisition" type="text/plain" href="/get/1"/></entry></feed>') : r.writeHead(200, { 'content-type': 'text/plain' }).end('The tide came in. It went out.')).listen(0, '127.0.0.1')
  await new Promise(done => site.once('listening', done)); opened.push(async () => { site.close() })
  const base = `http://127.0.0.1:${(site.address() as AddressInfo).port}`, feed = `${base}/opds`, url = `${base}/get/1`
  const read = await call('POST', '/feeds/read', { url: feed }); expect(read.json).toMatchObject({ title: 'Shelf', entries: [{ title: 'Tides', kind: 'book', url }] })
  expect((await call('POST', '/documents/url', { url, feed })).status).toBe(422)
  expect((await call('PATCH', '/settings', { feeds: [{ url: feed, title: 'Shelf' }] })).status).toBe(200)
  expect((await call('POST', '/documents/url', { url })).status).toBe(422); expect((await call('POST', '/documents/url', { url: 'http://127.0.0.1:1/get/1', feed })).status).toBe(422)
  const got = await call('POST', '/documents/url', { url, feed }); expect(got.status).toBe(201); expect(got.json.document.sourceUrl).toBe(url)
  expect((await call('POST', '/feeds/read', { url })).json.error.message).toContain('no feed'); expect((await call('POST', '/feeds/read', { url: 'file:///etc/passwd' })).status).toBeGreaterThanOrEqual(400)
})

test('a scan is read in the background, one at a time, and can be cancelled', async () => {
  const { call } = start(), file = scan(SCAN); expect((await call('POST', '/documents?name=a.pdf', file)).json.error.code).toBe('scanned')
  const begun = await call('POST', '/scans?name=a.pdf', file); expect(begun.status).toBe(202); expect(begun.json).toMatchObject({ state: 'reading', name: 'a.pdf' }); expect((await call('POST', '/scans?name=b.pdf', file)).status).toBe(409)
  const wait = async (id: string) => { for (;;) { const { json } = await call('GET', `/scans/${id}`); if (json.state !== 'reading') return json; await new Promise(r => setTimeout(r, 50)) } }
  const done = await wait(begun.json.id); expect(done).toMatchObject({ state: 'done', done: 2, total: 2, document: { title: 'a' } }); expect((await call('GET', `/documents/${done.document.id}`)).json.document.sections).toHaveLength(2)
  const next = await call('POST', '/scans?name=c.pdf', file); expect((await call('DELETE', `/scans/${next.json.id}`)).status).toBe(204); expect(await wait(next.json.id)).toMatchObject({ state: 'failed', error: 'Canceled.' }); expect((await call('GET', '/documents')).json).toHaveLength(1); expect((await call('GET', '/scans/x')).status).toBe(404)
}, 30_000)

test('a PDF with some scanned pages can be read again, picture pages included', async () => {
  const { call } = start(), text = 'The lamp was lit and the kettle was on. Nobody spoke for a long while, because there was nothing left to say. The boats had gone out before dawn.', file = scan([text, SCAN[0]!])
  const first = await call('POST', '/documents?name=mixed.pdf', file); expect(first.json).toMatchObject({ unread: 1, existing: false })
  const { json: { id } } = await call('POST', '/scans?name=mixed.pdf', file); let s: any; do { await new Promise(r => setTimeout(r, 50)); s = (await call('GET', `/scans/${id}`)).json } while (s.state === 'reading')
  expect(s.state).toBe('done'); expect(s.document.id).not.toBe(first.json.document.id); expect(s.document.characterCount).toBeGreaterThan(first.json.document.characterCount)
}, 30_000)

test('an older reading place never replaces a newer one, and a wrong clock cannot hold it', async () => {
  const { call } = start(), id = (await call('POST', '/documents/text', { text: 'One came. Two came. Three came. Four came.' })).json.document.id, place = async () => (await call('GET', `/documents/${id}`)).json.summary.position
  await call('PUT', `/documents/${id}/position`, { sentence: 2 }); await call('PUT', `/documents/${id}/position`, { sentence: 1, at: new Date(Date.now() - 60_000).toISOString() }); expect(await place()).toBe(2)
  await call('PUT', `/documents/${id}/position`, { sentence: 3, at: new Date(Date.now() + 86_400_000).toISOString() }); expect(await place()).toBe(3); await new Promise(r => setTimeout(r, 5)); await call('PUT', `/documents/${id}/position`, { sentence: 0 }); expect(await place()).toBe(0)
})
test('any text becomes speech in the shape other programs expect, and nothing is added to the library', async () => {
  const { call } = start(), say = (b: object) => call('POST', '/audio/speech', { model: 'tone', voice: 'v', ...b })
  const mp3 = await say({ input: 'The lamp was lit.\n\nThe kettle was on.' }); expect(mp3.status).toBe(200); expect(mp3.headers.get('content-type')).toBe('audio/mpeg'); expect(mp3.bytes.length).toBeGreaterThan(5000)
  for (const [format, type, start] of [['opus', 'audio/ogg', 'OggS'], ['flac', 'audio/flac', 'fLaC'], ['wav', 'audio/wav', 'RIFF'], ['aac', 'audio/aac', ''], ['pcm', 'audio/pcm', '']] as const) { const r = await say({ input: 'One.', response_format: format }); expect(r.headers.get('content-type')).toBe(type); expect(Buffer.from(r.bytes.subarray(0, 4)).toString('latin1')).toContain(start); expect(r.bytes.length, format).toBeGreaterThan(300) }
  expect((await call('GET', '/documents')).json).toEqual([]); for (let i = 0; i < 2; i++) expect((await call('GET', `/voices/sample?${voice}`)).status).toBe(200)
  for (const [b, code] of [[{ input: '' }, 'invalid_request'], [{ input: '* * *' }, 'nothing_to_say'], [{ input: 'One.', response_format: 'ogg' }, 'invalid_request'], [{ input: 'One.', model: 'gpt-4o-mini-tts', voice: 'alloy' }, 'not_ready']] as const) expect((await say(b)).json.error.code).toBe(code)
})
test('words are found inside every book', async () => {
  const { call } = start(), add = async (title: string, text: string) => (await call('POST', '/documents/text', { title, text })).json.document.id as string
  const a = await add('Boats', 'The boats left. Nine came home.'), b = await add('Lamp', `${'word '.repeat(60)}and nine lamps were lit ${'again '.repeat(60)}`), many = await add('Many', 'It was nine. '.repeat(30))
  const { results, more } = (await call('GET', '/search?q=NINE')).json; expect(more).toBe(true); expect(results.filter((r: { documentId: string }) => r.documentId === many)).toHaveLength(10)
  expect(results.find((r: { documentId: string }) => r.documentId === a)).toEqual({ documentId: a, title: 'Boats', sentence: 1, text: 'Nine came home.' }); expect(results.find((r: { documentId: string }) => r.documentId === b).text).toMatch(/^….*nine lamps.*…$/)
  expect((await call('GET', '/search?q=zebra')).json).toEqual({ results: [], more: false })
})
test('questions go to the connected service only, within its limit, and its key stays here', async () => {
  const asked: { key: string | undefined; body: any }[] = [], state = { status: 200 }, ai = createServer((q, r) => { let b = ''; q.on('data', d => { b += d }); q.on('end', () => { asked.push({ key: q.headers.authorization, body: JSON.parse(b) }); r.writeHead(state.status).end(JSON.stringify({ choices: [{ message: { content: 'Nine boats came home [1].' }, finish_reason: 'stop' }] })) }) })
  await new Promise<void>(r => ai.listen(0, '127.0.0.1', r)); opened.push(async () => { ai.closeAllConnections(); ai.close() })
  const { call, dataDir } = start(), id = (await call('POST', '/documents/text', { text: 'The boats left. Nine came home.' })).json.document.id, config = { name: 'Mine', baseUrl: `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`, model: 'm', apiKey: 'sk-secret', monthlyCharacterLimit: 3000, consent: true }
  expect((await call('POST', `/documents/${id}/questions`, { question: 'How many?' })).json.error.code).toBe('no_assistant'); expect((await call('PUT', '/assistant', { ...config, consent: false })).status).toBe(422)
  state.status = 401; expect((await call('PUT', '/assistant', config)).json.error.message).toBe('Mine rejected the API key. Nothing was saved.'); expect((await call('GET', '/settings')).json.assistant).toBeNull(); expect((await call('PATCH', '/settings', { assistant: { ...config } })).status).toBe(422)
  state.status = 200; expect((await call('PUT', '/assistant', config)).status).toBe(200); const n = asked.length, r = await call('POST', `/documents/${id}/questions`, { question: 'How many came home?' }); expect(r.json).toMatchObject({ answer: 'Nine boats came home [1].', passages: [{ n: 1, sentence: 0 }] }); expect(asked.length - n).toBe(1); expect(asked.at(-1)!.key).toBe('Bearer sk-secret')
  for (const p of ['/settings', '/status']) expect(Buffer.from((await call('GET', p)).bytes).toString()).not.toContain('sk-secret'); if (process.platform !== 'win32') expect(statSync(join(dataDir, 'secrets.json')).mode & 0o777).toBe(0o600); expect((await call('GET', '/status')).json.assistantCharacters).toBeGreaterThan(500)
  let over = r; for (let i = 0; i < 5 && over.status === 200; i++) over = await call('POST', `/documents/${id}/questions`, { question: 'And again?' }); expect(over.status).toBe(402); expect(over.json.error.message).toContain('monthly limit you set (3,000 characters)')
  expect((await call('DELETE', '/assistant')).status).toBe(204); expect(readFileSync(join(dataDir, 'secrets.json'), 'utf8')).not.toContain('sk-secret')
})
test('a port that is taken is said in plain words', async () => {
  const other = createServer().listen(0, '127.0.0.1'); await once(other, 'listening'); const dir = mkdtempSync(join(tmpdir(), 'audre-port-')), { port } = other.address() as AddressInfo
  const run = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts')], { env: { ...process.env, AUDRE_DATA_DIR: dir, AUDRE_PORT: String(port) } }); let said = ''; run.stderr.on('data', d => { said += d })
  const [code] = await once(run, 'close'); other.close(); rmSync(dir, { recursive: true, force: true })
  expect(code).toBe(1); expect(said).toContain(`Port ${port} is in use. Audre may be running already`); expect(said).not.toContain('at Server')
}, 20_000)

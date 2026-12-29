// SPDX-License-Identifier: AGPL-3.0-only
import { createHmac } from 'node:crypto'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { Library, restoreBackup, writeBackup } from '@audre/library'
import { createApp } from '@audre/server'
import { codeFor, Database, S3Store, Seal, stepAt } from '../src/index.ts'
import { havePostgres } from './postgres.ts'
import { SCAN, scan } from '../../../packages/ingest/test/fixtures.ts'
import { BOOK, PASSWORD, service } from './service.ts'

const V = 'provider=audre-cloud&voice=audre'
describe.skipIf(!havePostgres)('hosted Audre, on a real PostgreSQL', () => {
  const { setup, folder, until, closers, boss } = service()

  test('join, import, listen, take notes, make an audiobook, delete', async () => {
    const { person, files, made } = await setup(), a = await person('ann@example.com'), id = await a.add()
    expect(a.cookie()).toMatch(/^__Host-audre=/)
    const open = (await a.call('GET', `/documents/${id}`)).json; expect(open.document.sections.map((s: any) => s.title)).toEqual(['One', 'Two']); expect(open.summary.sentenceCount).toBe(5)
    const first = await a.call('GET', `/documents/${id}/sentences/1/audio?${V}`); expect(first.status).toBe(200); expect(first.headers.get('content-type')).toBe('audio/wav'); expect(first.headers.get('x-audre-cached')).toBe('false')
    expect((await a.call('GET', `/documents/${id}/sentences/1/audio?${V}`)).headers.get('x-audre-cached')).toBe('true'); expect(made).toEqual(['The boats left.'])
    const used = (await a.call('GET', '/account')).json.usage.hours, sample = await a.call('GET', `/voices/sample?${V}`); expect(sample.status).toBe(200); expect(sample.headers.get('content-type')).toBe('audio/wav'); expect((await a.call('GET', `/voices/sample?${V}`)).status).toBe(200); expect(made).toHaveLength(2); expect((await a.call('GET', '/account')).json.usage.hours).toBe(used)
    expect((await a.call('PUT', `/documents/${id}/position`, { sentence: 3 })).status).toBe(204); expect((await a.call('PUT', `/documents/${id}/position`, { sentence: 9 })).status).toBe(422)
    const n = (await a.call('POST', `/documents/${id}/annotations`, { kind: 'highlight', sentence: 1, endSentence: 2 })).json; expect((await a.call('PATCH', `/documents/${id}/annotations/${n.id}`, { note: 'mine' })).status).toBe(204)
    expect((await a.call('GET', `/documents/${id}`)).json).toMatchObject({ summary: { position: 3 }, annotations: [{ note: 'mine' }] })
    expect((await a.call('PATCH', `/documents/${id}`, { title: 'Harbor', tags: ['b', 'a', 'a'], folder: ' Sea ' })).json).toMatchObject({ title: 'Harbor', tags: ['a', 'b'], folder: 'Sea' }); expect((await a.call('PATCH', `/documents/${id}`, { author: 'Me' })).json.folder).toBe('Sea')
    const job = (await a.call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'wav' })).json.id
    await until(async () => (await a.call('GET', '/exports')).json[0].status === 'done'); expect((await a.call('GET', '/exports')).json[0]).toMatchObject({ file: 'Harbor.wav', done: 5, total: 5 })
    const file = await a.call('GET', `/exports/${job}/file`); expect(Buffer.from(file.bytes.subarray(0, 4)).toString()).toBe('RIFF'); expect(file.headers.get('content-disposition')).toContain('Harbor.wav')
    expect((await a.call('GET', '/account')).json.usage.bytes).toBeGreaterThan(file.bytes.length)
    expect((await a.call('POST', '/documents/text', { text: 'Kettle on.' })).status).toBe(201); expect((await a.call('POST', '/documents/text', { text: 'Kettle on.' })).status).toBe(200)
    expect((await a.call('POST', '/documents?name=x.epub', new Uint8Array([1, 2, 3]))).json.error.code).toBe('import_failed')
    expect(existsSync(join(files, 'a', a.id, 'd', id))).toBe(true); expect((await a.call('DELETE', `/documents/${id}`)).status).toBe(204)
    expect((await a.call('GET', `/documents/${id}`)).status).toBe(404); await until(() => !existsSync(join(files, 'a', a.id, 'd', id)))
  }, 30_000)

  test('scanned pages are read within a monthly limit, and nobody else can see the scan', async () => {
    const { person, db } = await setup({ scanPages: 3, allow: { hours: 1, storageGigabytes: 1 } }), a = await person('ann@example.com'), b = await person('bob@example.com'), file = scan(SCAN)
    const wait = async (id: string) => { for (;;) { const { json } = await a.call('GET', `/scans/${id}`); if (json.state !== 'reading') return json; await new Promise(r => setTimeout(r, 100)) } }
    expect((await a.call('POST', '/documents?name=a.pdf', file)).json.error.code).toBe('scanned')
    const begun = await a.call('POST', '/scans?name=a.pdf', file); expect(begun.status).toBe(202); expect((await b.call('GET', `/scans/${begun.json.id}`)).status).toBe(404); expect((await b.call('DELETE', `/scans/${begun.json.id}`)).status).toBe(404); expect((await a.call('POST', '/scans?name=b.pdf', file)).status).toBe(429)
    const done = await wait(begun.json.id); expect(done).toMatchObject({ state: 'done', done: 2, total: 2, document: { title: 'a' } })
    const pages = async () => (await db.as(a.id, q => q.query('SELECT coalesce(sum(pages), 0)::int AS n FROM scan_pages'))).rows[0].n; expect(await pages()).toBe(2)
    // Two of three pages are used, so two more are refused before any work, and nothing is counted.
    const over = await wait((await a.call('POST', '/scans?name=c.pdf', scan([...SCAN].reverse()))).json.id); expect(over.state).toBe('failed'); expect(over.error).toContain('You have 1 left'); expect(await pages()).toBe(2)
    expect((await db.as(b.id, q => q.query('SELECT * FROM scan_pages'))).rowCount).toBe(0)
  }, 60_000)

  test('speech can be sent as a small file, with its words’ times, and is counted once', async () => {
    const { person, made } = await setup(), a = await person('ann@example.com'), id = await a.add(), at = `/documents/${id}/sentences/1/audio?${V}`
    const wav = await a.call('GET', at), mp3 = await a.call('GET', `${at}&compact=1`); expect(mp3.headers.get('content-type')).toBe('audio/mpeg'); expect(mp3.headers.get('x-audre-words')).toBe(''); expect(mp3.headers.get('x-audre-cached')).toBe('true'); expect(mp3.bytes.length).toBeLessThan(wav.bytes.length / 4); expect(made).toHaveLength(1)
  })

  test('any text becomes speech while it is being made, counted, and kept nowhere', async () => {
    const { person, ledger, files, made, db, engineState, app } = await setup({ allow: { hours: 0.01, storageGigabytes: 1 } }), a = await person('ann@example.com'), say = (b: object) => a.call('POST', '/audio/speech', b)
    const mp3 = await say({ model: 'tts-1', voice: 'af_heart', input: 'The lamp was lit. The kettle was on.' }); expect(mp3.status, JSON.stringify(mp3.json)).toBe(200); expect(mp3.headers.get('content-type')).toBe('audio/mpeg'); expect(mp3.bytes.length).toBeGreaterThan(5000); expect(made).toEqual(['The lamp was lit.', 'The kettle was on.'])
    // Two seconds of tone, and the pause between the sentences, which is not counted.
    const pcm = await say({ input: 'The lamp was lit. The kettle was on.', response_format: 'pcm' }); expect(pcm.bytes.length / 48_000).toBeCloseTo(2.2, 1); expect(await ledger.usedMs(a.id)).toBeGreaterThan(3000); expect(await ledger.usedMs(a.id)).toBeLessThanOrEqual(4000)
    const wav = await say({ input: 'One.', response_format: 'wav' }); expect(wav.bytes.subarray(0, 4)).toEqual(new Uint8Array([82, 73, 70, 70]))
    for (const [b, code] of [[{ input: ' ' }, 'invalid_request'], [{ input: 'a'.repeat(4097) }, 'invalid_request'], [{ input: 'One.', voice: 'nobody' }, 'unknown_voice'], [{ input: '***' }, 'nothing_to_say'], [{ input: 'a '.repeat(600), response_format: 'wav' }, 'too_long'], [{ input: 'a word '.repeat(400) }, 'allowance_used']] as const) { const r = await say(b); expect(r.json?.error.code, JSON.stringify(b).slice(0, 60)).toBe(code) }
    const used = await ledger.usedMs(a.id); engineState.fail = 1; expect((await say({ input: 'It works the second time.', response_format: 'pcm' })).status).toBe(200); expect(await ledger.usedMs(a.id)).toBeGreaterThan(used)
    // Leaving half way stops the work.
    engineState.slow = 150; const before = made.length, gone = new AbortController(), r = await app.request('https://app.test/api/v1/audio/speech', { method: 'POST', signal: gone.signal, headers: { host: 'app.test', cookie: a.cookie() }, body: JSON.stringify({ input: 'One went. Two went. Three went. Four went. Five went. Six went.', response_format: 'pcm' }) })
    const reader = r.body!.getReader(); await reader.read(); await reader.cancel(); gone.abort(); await until(async () => (await db.system(q => q.query("SELECT count(*)::int AS n FROM jobs WHERE kind = 'say' AND status IN ('queued','running')"))).rows[0].n === 0); await new Promise(r => setTimeout(r, 400)); expect(made.length - before).toBeLessThan(5)
    // The text and the sound are gone, and the text was never in a job.
    await until(() => folder(files, a.id) === 0); expect(JSON.stringify((await db.system(q => q.query('SELECT * FROM jobs'))).rows)).not.toContain('lamp')
  }, 30_000)

  test('words are found in every book, and only in one’s own', async () => {
    const { person } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add()
    expect((await a.call('GET', '/search?q=NINE%20came')).json).toEqual({ results: [{ documentId: id, title: expect.any(String), sentence: 2, text: 'Nine came home.' }], more: false })
    expect((await b.call('GET', '/search?q=nine')).json.results).toEqual([]); expect((await a.call('GET', '/search?q=n')).status).toBe(422)
  })

  test('a person’s own server is told when an audiobook is done, with a signature it can check', async () => {
    const got: { headers: Record<string, unknown>; body: string }[] = []; let answer = 500
    const server = createServer((q, r) => { let body = ''; q.on('data', d => { body += d }); q.on('end', () => { got.push({ headers: q.headers, body }); r.writeHead(answer).end(); answer = 200 }) }); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); closers.push(async () => { server.close() })
    const { person, db } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), url = `http://127.0.0.1:${(server.address() as { port: number }).port}/audre`
    const hook = await a.call('POST', '/hooks', { url }); expect(hook.status).toBe(201); expect(hook.json.secret).toMatch(/^whsec_/); expect(JSON.stringify((await a.call('GET', '/hooks')).json)).not.toContain('secret')
    expect((await b.call('GET', '/hooks')).json).toEqual([]); expect((await b.call('DELETE', `/hooks/${hook.json.id}`)).status).toBe(404); expect((await b.call('POST', `/hooks/${hook.json.id}/test`)).status).toBe(404)
    const job = await a.call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'af_heart', format: 'wav' }); expect(job.status).toBe(202); await until(() => got.length === 2)
    // Refused once, so it came again with the same number.
    const { headers: h, body } = got[1]!; expect(got[0]!.headers['webhook-id']).toBe(h['webhook-id']); expect(JSON.parse(body)).toEqual({ type: 'export.done', timestamp: expect.any(String), data: { id: job.json.id, documentId: id, format: 'wav' } })
    const mac = createHmac('sha256', Buffer.from(hook.json.secret.slice(6), 'base64')).update(`${h['webhook-id']}.${h['webhook-timestamp']}.${body}`).digest('base64'); expect(h['webhook-signature']).toBe(`v1,${mac}`); expect(Math.abs(Number(h['webhook-timestamp']) - Date.now() / 1000)).toBeLessThan(5)
    await until(async () => (await a.call('GET', '/hooks')).json[0].lastStatus === 200); expect((await db.as(a.id, q => q.query('SELECT secret FROM hooks'))).rows[0].secret).not.toContain(hook.json.secret.slice(6))
    expect((await a.call('POST', `/hooks/${hook.json.id}/test`)).status).toBe(202); await until(() => got.length === 3); expect(JSON.parse(got[2]!.body).type).toBe('test')
    for (let i = 0; i < 4; i++) expect((await a.call('POST', '/hooks', { url })).status).toBe(201); expect((await a.call('POST', '/hooks', { url })).status).toBe(409)
    expect((await a.call('DELETE', `/hooks/${hook.json.id}`)).status).toBe(204)
  }, 30_000)

  test('the hosted API describes itself', async () => {
    const { app } = await setup({ worker: false }), d = await (await app.request('https://app.test/api/v1/openapi.json', { headers: { host: 'app.test' } })).json() as any
    expect(d.servers).toEqual([{ url: 'https://app.test/api/v1' }]); for (const p of ['/audio/speech', '/hooks', '/documents/{id}/exports', '/search']) expect(d.paths[p], p).toBeTruthy(); for (const p of ['/model', '/providers', '/sync/x']) expect(d.paths[p], p).toBeUndefined()
  })

  test('feeds are read for people who signed in, and never from a private network', async () => {
    const { person, app } = await setup() as any, a = await person('ann@example.com')
    for (const url of ['http://127.0.0.1:1/opds', 'http://192.168.1.1/', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/']) { const r = await a.call('POST', '/feeds/read', { url }); expect(r.status).toBe(422); expect(r.json.error.message).toContain('private network') }
    expect((await a.call('PATCH', '/settings', { feeds: [{ url: 'https://a.test/feed', title: 'A' }] })).status).toBe(200); expect((await a.call('GET', '/settings')).json.feeds).toHaveLength(1)
    if (app) expect((await app.request('/api/v1/feeds/read', { method: 'POST', body: '{}' })).status).toBeGreaterThanOrEqual(400)
  })

  test('one person can never reach another person’s things', async () => {
    const { person, db, store } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), own = await b.add()
    await a.call('GET', `/documents/${id}/sentences/1/audio?${V}`)
    const n = (await a.call('POST', `/documents/${id}/annotations`, { kind: 'bookmark', sentence: 1, endSentence: 1 })).json.id, job = (await a.call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'wav' })).json.id
    const tries: [string, string, unknown?][] = [['GET', `/documents/${id}`], ['PATCH', `/documents/${id}`, { title: 'x' }], ['DELETE', `/documents/${id}`], ['GET', `/documents/${id}/original`], ['GET', `/documents/${id}/cover`], ['GET', `/documents/${id}/assets/x`], ['PUT', `/documents/${id}/position`, { sentence: 1 }], ['POST', `/documents/${id}/annotations`, { kind: 'bookmark', sentence: 0, endSentence: 0 }],
      ['PATCH', `/documents/${id}/annotations/${n}`, { note: 'x' }], ['PATCH', `/documents/${own}/annotations/${n}`, { note: 'x' }], ['DELETE', `/documents/${own}/annotations/${n}`], ['GET', `/documents/${id}/sentences/1/audio?${V}`], ['POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'wav' }], ['GET', `/exports/${job}/file`], ['POST', `/exports/${job}/cancel`], ['POST', `/exports/${job}/retry`], ['DELETE', `/exports/${job}`]]
    for (const [method, path, body] of tries) expect((await b.call(method, path, body)).status, `${method} ${path}`).toBe(404)
    expect((await b.call('GET', '/documents')).json).toHaveLength(1); expect((await b.call('GET', '/exports')).json).toEqual([])
    expect((await a.call('GET', `/documents/${id}`)).json).toMatchObject({ summary: { title: 'harbor' }, annotations: [{ note: '' }] })
    // Even a query with no filter at all sees one account, and a connection that names no account sees nothing.
    for (const table of ['documents', 'annotations', 'audio', 'ledger', 'jobs']) {
      expect((await db.pool.query(`SELECT * FROM ${table}`)).rows, table).toEqual([])
      expect((await db.as(b.id, q => q.query(`SELECT DISTINCT account_id FROM ${table}`))).rows.filter(r => r.account_id !== b.id), table).toEqual([])
      expect((await db.as(a.id, q => q.query(`SELECT 1 FROM ${table}`))).rowCount, table).toBeGreaterThan(0)
    }
    expect((await db.system(q => q.query('SELECT * FROM documents'))).rows).toEqual([])
    await expect(db.as(b.id, q => q.query("INSERT INTO documents (account_id, id, revision, file_hash, title, author, language, source_name, sentence_count, character_count, bytes) VALUES ($1, gen_random_uuid(), 'r', 'f', '', '', '', '', 0, 0, 0)", [a.id]))).rejects.toThrow(/row-level security/)
    for (const bad of ['a/../../etc/passwd', `a/${a.id}/../${b.id}/x`, 'x', `a/${a.id}`]) await expect(store.objects.get(bad), bad).rejects.toThrow('Invalid object name')
    await expect(new Database(boss(), 2).migrate()).rejects.toThrow('row level security')
  }, 30_000)

  test('signing in, limits, resets and requests from elsewhere', async () => {
    const { person, accounts, app } = await setup({ worker: false }), a = await person('ann@example.com')
    expect((await a.call('POST', '/account', { invite: a.invite, email: 'eve@example.com', password: PASSWORD })).json.error.code).toBe('invalid_invite')
    expect((await a.call('POST', '/account', { invite: await accounts.invite('bob@example.com', 1, 1), email: 'eve@example.com', password: PASSWORD })).status).toBe(403)
    expect((await a.call('POST', '/account', { invite: await accounts.invite(null, 1, 1), email: 'ann@example.com', password: PASSWORD })).status).toBe(409); expect((await a.call('POST', '/account', { invite: 'x', email: 'e@example.com', password: 'short' })).status).toBe(422)
    const other = async (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => app.request(`https://app.test/api/v1${path}`, { ...init, headers: { host: 'app.test', ...init.headers } })
    expect((await other('/documents')).status).toBe(401); expect((await app.request('https://evil.test/api/v1/documents', { headers: { host: 'evil.test' } })).status).toBe(403)
    expect((await a.call('PATCH', '/settings', { skipUrls: false }, { origin: 'https://evil.test' })).status).toBe(403); expect((await a.call('PATCH', '/settings', { skipUrls: false }, { origin: 'https://app.test' })).json.skipUrls).toBe(false)
    const cookie = (await a.call('POST', '/session', { email: ' ANN@example.com ', password: PASSWORD })).headers.get('set-cookie')!; expect(cookie).toMatch(/HttpOnly/i); expect(cookie).toMatch(/Secure/i); expect(cookie).toMatch(/SameSite=Strict/i)
    const { token } = (await a.call('POST', '/account/tokens', { name: 'script', password: PASSWORD })).json, bearer = { headers: { authorization: `Bearer ${token}` } }; expect((await other('/documents', bearer)).status).toBe(200)
    expect((await a.call('GET', '/account')).json.sessions).toHaveLength(3)
    const link = await accounts.resetLink('ann@example.com'); expect((await a.call('POST', '/account/reset', { link, password: 'a brand new password' })).status).toBe(200); expect((await other('/documents', bearer)).status).toBe(401); expect((await a.call('GET', '/account')).json.sessions).toHaveLength(1)
    expect((await a.call('POST', '/account/reset', { link, password: 'a brand new password' })).status).toBe(403); expect((await a.call('POST', '/account/password', { current: PASSWORD, password: 'something else entirely' })).status).toBe(403)
    const wrong = await a.call('POST', '/session', { email: 'ann@example.com', password: 'nope' }), unknown = await a.call('POST', '/session', { email: 'nobody@example.com', password: 'nope' }); expect(wrong.status).toBe(401); expect(unknown.json).toEqual(wrong.json)
    for (let i = 0; i < 9; i++) await other('/session', { method: 'POST', body: JSON.stringify({ email: 'ann@example.com', password: 'nope' }), headers: { 'x-forwarded-for': `1.1.1.${i}` } })
    expect((await a.call('POST', '/session', { email: 'ann@example.com', password: 'a brand new password' })).status).toBe(429)
    await accounts.disable('ann@example.com', true); expect((await a.call('GET', '/documents')).status).toBe(401)
  }, 30_000)

  test('two-step sign-in: codes work once, recovery codes work once, and a reset does not get around it', async () => {
    const { person, accounts, db } = await setup({ worker: false }), a = await person('ann@example.com'), signIn = (code?: string) => a.call('POST', '/session', { email: 'ann@example.com', password: PASSWORD, ...(code ? { code } : {}) })
    const { token } = (await a.call('POST', '/account/tokens', { name: 'script', password: PASSWORD })).json; expect((await a.call('POST', '/account/two-step', { password: 'wrong' })).status).toBe(403)
    const { secret, link } = (await a.call('POST', '/account/two-step', { password: PASSWORD })).json; expect(link).toContain(`secret=${secret}`); expect((await signIn()).status).toBe(200)
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret as string].map(l => letters.indexOf(l).toString(2).padStart(5, '0')).join(''), raw = Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)), step = stepAt(), /* Fixed, or a used code could turn into a new one when the clock moves on. */ code = (ahead = 0) => codeFor(raw, step + ahead)
    expect((await a.call('PUT', '/account/two-step', { code: '000000' })).status).toBe(422); const on = await a.call('PUT', '/account/two-step', { code: code() }); expect(on.json.recoveryCodes).toHaveLength(8); expect((await a.call('GET', '/account')).json).toMatchObject({ twoStep: { on: true }, sessions: [{ current: true }] }); expect(await accounts.who(token)).toBeUndefined()
    expect(JSON.stringify((await db.pool.query('SELECT * FROM accounts')).rows)).not.toMatch(new RegExp(`${secret}|${on.json.recoveryCodes[0]}`))
    expect((await signIn()).json.error.code).toBe('code_needed'); expect((await signIn(code())).json.error.code).toBe('wrong_code')
    const twice = await Promise.all([signIn(code(1)), signIn(code(1))]); expect(twice.map(r => r.status).sort()).toEqual([200, 401])
    const spare = on.json.recoveryCodes[0] as string; expect((await signIn(spare.toUpperCase().replaceAll('-', ' '))).status).toBe(200); expect((await signIn(spare)).status).toBe(401)
    expect((await a.call('POST', '/account/reset', { link: await accounts.resetLink('ann@example.com'), password: PASSWORD })).json).toEqual({ signedIn: false }); expect((await a.call('GET', '/account')).status).toBe(401); expect((await signIn()).json.error.code).toBe('code_needed')
    expect((await signIn(on.json.recoveryCodes[1])).status).toBe(200); expect((await a.call('DELETE', '/account/two-step', { password: PASSWORD, code: '000000' })).status).toBe(403); expect((await a.call('DELETE', '/account/two-step', { password: PASSWORD, code: on.json.recoveryCodes[2] })).status).toBe(204); expect((await signIn()).status).toBe(200)
  }, 30_000)

  test('speech is counted once, never past the allowance, and given back when it fails', async () => {
    const { person, ledger, engineState, made, db, store } = await setup({ allow: { hours: 4 / 3600, storageGigabytes: 0.01 } }), a = await person('ann@example.com'), id = await a.add(), listen = (n: number) => a.call('GET', `/documents/${id}/sentences/${n}/audio?${V}`)
    engineState.fail = 2; expect((await listen(1)).status).toBe(200); expect(made).toHaveLength(1); const one = await ledger.usedMs(a.id); expect(one).toBeGreaterThan(900); expect(one).toBeLessThan(1100)
    expect((await Promise.all([listen(2), listen(2), listen(2)])).map(r => r.status)).toEqual([200, 200, 200]); expect(made).toHaveLength(2)
    // The saved audio is gone, as after a month. Making it again is not charged again.
    await db.as(a.id, q => q.query("UPDATE audio SET used_at = now() - interval '40 days'")); await store.sweep(); expect((await listen(1)).headers.get('x-audre-cached')).toBe('false'); expect(await ledger.usedMs(a.id)).toBeLessThan(2 * one + 100)
    await listen(4); await listen(0); const refused = await a.call('GET', `/documents/${id}/sentences/3/audio?provider=audre-cloud&voice=af_heart`); expect(refused.json.error.code).toBe('allowance_used'); expect((await listen(1)).status).toBe(200)
    engineState.fail = 99; const before = await ledger.usedMs(a.id); await db.as(a.id, q => q.query('DELETE FROM ledger WHERE ms > 0')); expect((await a.call('GET', `/documents/${id}/sentences/3/audio?provider=audre-cloud&voice=am_puck`)).status).toBe(500); expect(before).toBeGreaterThan(0); expect(await ledger.usedMs(a.id)).toBe(0)
  }, 40_000)

  test('many holds at once cannot pass the limit', async () => {
    const { person, ledger } = await setup({ worker: false }), a = await person('ann@example.com')
    const tries = await Promise.allSettled(Array.from({ length: 30 }, (_, i) => ledger.hold(a.id, `k${i}`, 1000, 10, 10_000))); expect(tries.filter(t => t.status === 'fulfilled')).toHaveLength(10); expect(await ledger.usedMs(a.id)).toBe(10_000)
    await ledger.use(a.id, 'late', 500, 5); await ledger.release(a.id, 'late'); expect(await ledger.usedMs(a.id)).toBe(10_500)
  })

  test('the queue takes turns, survives a lost worker, and lets go of abandoned work', async () => {
    const { person, jobs, db } = await setup({ worker: false }), a = await person('ann@example.com'), b = await person('bob@example.com')
    for (let i = 0; i < 3; i++) await jobs.add(a.id, 'export', { i }); await jobs.add(b.id, 'export', { i: 'b' })
    const first = (await jobs.take(['export']))!, second = (await jobs.take(['export']))!; expect([first.input.i, second.input.i]).toEqual([0, 'b']); await jobs.finish(second, {})
    const taken = await Promise.all(Array.from({ length: 5 }, () => jobs.take(['export']))); expect(taken.filter(Boolean).map(j => j!.input.i).sort()).toEqual([1, 2])
    // The first worker went silent. Someone else takes over, and the late answer is ignored.
    await db.system(q => q.query("UPDATE jobs SET locked_until = now() - interval '1 second' WHERE id = $1", [first.id])); const again = (await jobs.take(['export']))!; expect(again).toMatchObject({ id: first.id, attempts: 2 })
    expect(await jobs.finish(first, { late: true })).toBe(false); expect(await jobs.keep(first)).toBe(false); expect(await jobs.finish(again, { ok: true })).toBe(true); expect((await jobs.get(a.id, first.id))!.result).toEqual({ ok: true })
    const x = await jobs.add(a.id, 'speech', {}, { same: 'k' }), y = await jobs.add(a.id, 'speech', {}, { same: 'k' }); expect(y.id).toBe(x.id)
    const stop = new AbortController(), left = jobs.wait(a.id, x.id, { seconds: 5, signal: stop.signal, drop: true }); stop.abort(); await expect(left).rejects.toMatchObject({ code: 'cancelled' }); await until(async () => (await jobs.get(a.id, x.id))!.status === 'cancelled')
    for (let i = 0; i < 12; i++) await jobs.add(b.id, 'speech', {}, { same: `s${i}` }); await expect(jobs.add(b.id, 'speech', {}, { same: 'more' })).rejects.toMatchObject({ status: 429 })
    const z = (await jobs.take(['speech']))!; await jobs.giveBack(z); expect(await jobs.get(b.id, z.id)).toMatchObject({ status: 'queued', attempts: 0 })
  }, 20_000)

  test('a worker that stops mid-book hands it on, and deleting an account leaves nothing', async () => {
    const { person, startWorker, engineState, files, db, jobs, made } = await setup({ worker: false }), a = await person('ann@example.com'), b = await person('bob@example.com')
    let w = startWorker(); const id = await a.add(); await b.add(); engineState.slow = 100
    const job = (await a.call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'wav' })).json.id
    await until(() => made.length >= 2); await w.close(); expect(await jobs.get(a.id, job)).toMatchObject({ status: 'queued', attempts: 0 }); const before = made.length
    w = startWorker(); await until(async () => (await jobs.get(a.id, job))!.status === 'done'); expect(made.length).toBeLessThanOrEqual(5 + 1); expect(before).toBeGreaterThanOrEqual(2)
    expect((await a.call('DELETE', '/account', { password: 'wrong' })).status).toBe(403); expect(folder(files, a.id)).toBeGreaterThan(3)
    expect((await a.call('DELETE', '/account', { password: PASSWORD })).status).toBe(204); expect((await a.call('GET', '/documents')).status).toBe(401)
    await until(() => folder(files, a.id) === 0); expect(folder(files, b.id)).toBeGreaterThan(0); await w.close()
    const { rows } = await db.as(a.id, q => q.query('SELECT (SELECT count(*) FROM documents) + (SELECT count(*) FROM audio) + (SELECT count(*) FROM ledger) + (SELECT count(*) FROM jobs) AS n')); expect(Number(rows[0].n)).toBe(0)
  }, 40_000)

  test('two computers and an account stay in step, and only what was agreed is sent', async () => {
    const { person, app, store } = await setup(), a = await person('ann@example.com'), key = (await a.call('POST', '/account/tokens', { name: 'app', password: PASSWORD })).json.token as string, sent: string[] = []
    const reach = async (url: string, init: RequestInit = {}) => { if (init.method === 'POST') sent.push(init.body instanceof Blob ? 'a book' : String(init.body)); return app.request(url, { ...init, headers: { ...init.headers as Record<string, string>, host: 'app.test' } }) }
    const computer = () => { const made = createApp({ dataDir: mkdtempSync(join(tmpdir(), 'audre-sync-')), sync: { fetch: reach, every: 1e9 } }); closers.push(made.close); const call = async (method: string, path: string, body?: unknown) => { const r = await made.app.request(`http://localhost:4747/api/v1${path}`, { method, headers: { host: 'localhost:4747' }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }) }); return { status: r.status, json: r.status === 204 ? null : await r.json() as any } }; return { ...made, call } }
    const one = computer(), two = computer(), add = async (c: { call: (m: string, p: string, b?: unknown) => Promise<{ json: any }> }, text: string, name: string) => (await c.call('POST', `/documents?name=${name}`, new TextEncoder().encode(text))).json.document.id as string
    const shared = await a.add(), own = await add(one, BOOK, 'harbor.md'), secret = await add(one, 'My private diary. Nobody knows.', 'diary.txt')
    expect((await one.call('PUT', '/sync', { url: 'http://app.test', key, include: 'places', consent: true })).json.error.message).toContain('https://'); expect((await one.call('PUT', '/sync', { url: 'https://app.test', key: 'wrong', include: 'places', consent: true })).json.error.message).toContain('does not work'); expect((await one.call('PUT', '/sync', { url: 'https://app.test', key, include: 'places' })).status).toBe(422)
    expect((await one.call('PUT', '/sync', { url: 'https://app.test/', key, include: 'places', consent: true })).json).toMatchObject({ url: 'https://app.test' })
    // Places only: the shared book follows, and the diary is never mentioned.
    await one.call('PUT', `/documents/${own}/position`, { sentence: 3 }); const mark = (await one.call('POST', `/documents/${own}/annotations`, { kind: 'highlight', sentence: 1, endSentence: 2, note: 'first' })).json.id; await one.call('POST', '/sync')
    expect((await a.call('GET', `/documents/${shared}`)).json).toMatchObject({ summary: { position: 3 }, annotations: [{ id: mark, note: 'first' }] }); expect(sent.join()).not.toMatch(/diary|private|a book|boats/i); expect(await store.list(a.id)).toHaveLength(1)
    await a.call('PATCH', `/documents/${shared}/annotations/${mark}`, { note: 'second' }); await a.call('PATCH', `/documents/${shared}`, { title: 'Harbor lights', tags: ['sea'] }); const before = sent.length; await one.call('POST', '/sync'); expect((await one.call('GET', `/documents/${own}`)).json).toMatchObject({ summary: { title: 'Harbor lights', tags: ['sea'] }, annotations: [{ note: 'second' }] }); expect(sent.length).toBe(before)
    // Whole books: a second computer receives everything, and an old place does not undo a new one.
    await one.call('PATCH', '/sync', { include: 'books', consent: true }); await one.call('POST', '/sync'); expect((await one.call('GET', '/sync')).json.error).toBeNull(); expect(await store.list(a.id)).toHaveLength(2)
    await two.call('PUT', '/sync', { url: 'https://app.test', key, include: 'books', consent: true }); await two.call('POST', '/sync'); const theirs = (await two.call('GET', '/documents')).json as { id: string; title: string; position: number }[]; expect(theirs.map(d => d.title).sort()).toEqual(['Harbor lights', 'diary']); const copy = theirs.find(d => d.title === 'Harbor lights')!; expect(copy.position).toBe(3)
    expect((await two.call('GET', `/documents/${copy.id}`)).json.annotations).toMatchObject([{ id: mark, note: 'second' }])
    await one.call('PUT', `/documents/${own}/position`, { sentence: 1 }); await new Promise(r => setTimeout(r, 5)); await two.call('PUT', `/documents/${copy.id}/position`, { sentence: 4 }); await two.call('POST', '/sync'); await one.call('POST', '/sync'); await two.call('POST', '/sync'); for (const [c, id] of [[one, own], [two, copy.id]] as const) expect((await c.call('GET', `/documents/${id}`)).json.summary.position).toBe(4)
    // A deleted note stays deleted everywhere. A deleted book is gone only where it was deleted, and does not come back.
    await two.call('DELETE', `/documents/${copy.id}/annotations/${mark}`); await two.call('POST', '/sync'); await one.call('POST', '/sync'); expect((await one.call('GET', `/documents/${own}`)).json.annotations).toEqual([]); expect((await a.call('GET', `/documents/${shared}`)).json.annotations).toEqual([])
    await one.call('DELETE', `/documents/${secret}`); await one.call('POST', '/sync'); expect((await one.call('GET', '/documents')).json).toHaveLength(1); expect(await store.list(a.id)).toHaveLength(2); await a.call('DELETE', `/documents/${shared}`); await one.call('POST', '/sync'); expect(await store.list(a.id)).toHaveLength(1); expect((await one.call('GET', '/documents')).json).toHaveLength(1)
    // Ending the key stops it, with a reason. Disconnecting forgets the key and keeps the books.
    await a.call('POST', '/account/password', { current: PASSWORD, password: 'something else entirely' }); await one.call('POST', '/sync'); expect((await one.call('GET', '/sync')).json.error).toContain('no longer works'); expect((await one.call('DELETE', '/sync')).status).toBe(204); expect((await one.call('GET', '/sync')).json).toBeNull(); expect((await one.call('GET', '/documents')).json).toHaveLength(1)
  }, 40_000)

  test('someone still paying is asked to cancel first, and storage has a limit', async () => {
    const { person } = await setup({ allow: { hours: 1, storageGigabytes: 0.000002 }, options: { paying: async () => true } }), a = await person('ann@example.com')
    expect((await a.call('DELETE', '/account', { password: PASSWORD })).json.error.code).toBe('has_plan'); expect((await a.call('POST', '/documents?name=a.txt', new TextEncoder().encode('Word. '.repeat(1000)))).json.error.code).toBe('storage_full')
  }, 20_000)

  test('a library moves between here and a person’s own computer', async () => {
    const { person } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add()
    await a.call('PUT', `/documents/${id}/position`, { sentence: 2 }); await a.call('PATCH', `/documents/${id}`, { title: 'Harbor', tags: ['sea'] }); await a.call('POST', `/documents/${id}/annotations`, { kind: 'highlight', sentence: 1, endSentence: 2, note: 'mine' })
    const backup = await a.call('GET', '/backup'); expect(backup.status).toBe(200)
    const dir = mkdtempSync(join(tmpdir(), 'audre-move-')), path = join(dir, 'b.zip'); writeFileSync(path, backup.bytes)
    const local = new Library(join(dir, 'lib')); expect(await restoreBackup(local, path)).toMatchObject({ added: 1 }); const [d] = local.list(); expect(d).toMatchObject({ title: 'Harbor', position: 2, tags: ['sea'] }); expect(local.annotations(d!.id)).toMatchObject([{ note: 'mine' }])
    const out = join(dir, 'out.zip'); await writeBackup(local, out); local.close()
    const { readFileSync } = await import('node:fs'); expect((await b.call('POST', '/restore', new Uint8Array(readFileSync(out)))).json).toEqual({ added: 1, skipped: 0 }); expect((await b.call('POST', '/restore', new Uint8Array(readFileSync(out)))).json).toEqual({ added: 0, skipped: 1 })
    const [moved] = (await b.call('GET', '/documents')).json; expect(moved).toMatchObject({ title: 'Harbor', position: 2, tags: ['sea'] }); expect((await b.call('GET', `/documents/${moved.id}`)).json.annotations).toMatchObject([{ note: 'mine', sentence: 1 }])
    expect((await b.call('POST', '/restore', new Uint8Array([1, 2, 3]))).json.error.code).toBe('bad_backup')
  }, 30_000)
})

test('codes match the published examples of RFC 6238', () => { const secret = Buffer.from('12345678901234567890'); for (const [seconds, code] of [[59, '287082'], [1111111109, '081804'], [20000000000, '353130']] as const) expect(codeFor(secret, stepAt(seconds * 1000))).toBe(code); expect(() => new Seal('y'.repeat(32)).open(new Seal('x'.repeat(32)).close(secret, 'a'), 'a')).toThrow(); expect(() => new Seal('x'.repeat(32)).open(new Seal('x'.repeat(32)).close(secret, 'a'), 'b')).toThrow() })

test('S3 storage signs every request, and its links expire', async () => {
  const kept = new Map<string, Buffer>(), unsigned: string[] = []
  const s3 = createServer(async (q, r) => {
    const url = new URL(q.url!, 'http://x'), chunks: Buffer[] = []; for await (const c of q) chunks.push(c as Buffer)
    if (!/^AWS4-HMAC-SHA256 Credential=key\//.test(q.headers.authorization ?? '')) unsigned.push(q.url!)
    if (url.searchParams.has('list-type')) { r.end(`<ListBucketResult>${[...kept.keys()].filter(k => k.startsWith(url.searchParams.get('prefix')!)).slice(0, 2).map(k => `<Key>${k}</Key>`).join('')}</ListBucketResult>`); return }
    const name = url.pathname.slice('/bucket/'.length)
    if (q.method === 'PUT') { kept.set(name, Buffer.concat(chunks)); r.end() } else if (q.method === 'DELETE') { kept.delete(name); r.writeHead(204).end() } else if (kept.has(name)) r.end(kept.get(name)); else r.writeHead(404).end()
  }).listen(0, '127.0.0.1'); await new Promise(r => s3.once('listening', r))
  const id = '11111111-1111-4111-8111-111111111111', store = new S3Store({ endpoint: `http://127.0.0.1:${(s3.address() as AddressInfo).port}`, bucket: 'bucket', region: 'auto', accessKeyId: 'key', secretAccessKey: 'secret' })
  for (const n of ['x', 'y', 'z']) await store.put(`a/${id}/d/${n}`, new TextEncoder().encode(n)); await store.put(`a/${id}/other`, new Uint8Array([1]))
  expect((await store.get(`a/${id}/d/x`))!.toString()).toBe('x'); expect(await store.get(`a/${id}/d/none`)).toBeUndefined()
  const link = new URL(await store.link(`a/${id}/d/x`, 'My book.m4b', 300)); expect(link.searchParams.get('X-Amz-Expires')).toBe('300'); expect(link.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/); expect(link.search).not.toContain('secret')
  await store.removeAll(`a/${id}/d/`); expect([...kept.keys()]).toEqual([`a/${id}/other`]); expect(unsigned).toEqual([]); s3.close()
})

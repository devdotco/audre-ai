// SPDX-License-Identifier: AGPL-3.0-only
/** One test for each problem the reviews of 2026-12-29 found in the hosted service, so that none comes back. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import type { Mail } from '../src/index.ts'
import { visitor } from '../src/index.ts'
import { codeFor, stepAt } from '../src/two-step.ts'
import { Device } from './device.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

const bytes = (secret: string) => { const bits = [...secret].map(l => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(l).toString(2).padStart(5, '0')).join(''); return Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)) }
const png = new Uint8Array(5000); png.set(Buffer.from('89504e470d0a1a0a', 'hex'))

test('one IPv6 connection is one visitor', () => {
  expect(visitor('2001:db8:1:2:aaaa::1')).toBe(visitor('2001:db8:1:2:bbbb:0:0:9')); expect(visitor('2001:db8:1:3::1')).not.toBe(visitor('2001:db8:1:2::1')); expect(visitor('2001:db8::1')).toBe('2001:db8:0:0::/64')
  expect(visitor('::ffff:9.8.7.6')).toBe('9.8.7.6'); expect(visitor('9.8.7.6')).toBe('9.8.7.6'); expect(visitor('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
})

describe.skipIf(!havePostgres)('what the reviews found', () => {
  const { setup, folder, until } = service()

  test('an access key and the password together do not get past two-step sign-in', async () => {
    const sent: Mail[] = [], { person, accounts } = await setup({ worker: false, options: { mail: async m => { sent.push(m) } } }), a = await person('ann@example.com'); await accounts.setAdmin('ann@example.com', true)
    const { secret } = (await a.call('POST', '/account/two-step', { password: PASSWORD })).json; expect((await a.call('PUT', '/account/two-step', { code: codeFor(bytes(secret), stepAt()) })).status).toBe(200); await until(() => sent.some(m => m.subject.includes('turned on')))
    const key = (await a.call('POST', '/account/tokens', { name: 'k', password: PASSWORD })).json.token, by = { cookie: '', authorization: `Bearer ${key}` }, id = (await a.call('GET', '/account')).json.sessions.find((s: { current: boolean }) => s.current).id
    for (const [method, path, body] of [['POST', '/account/password', { current: PASSWORD, password: PASSWORD }], ['POST', '/account/email', { email: 'x@example.com', password: PASSWORD }], ['POST', '/account/two-step', { password: PASSWORD }], ['PUT', '/account/two-step', { code: '1' }], ['DELETE', '/account/two-step', { password: PASSWORD, code: '1' }], ['POST', '/account/tokens', { name: 'x', password: PASSWORD }], ['DELETE', `/account/sessions/${id}`, undefined], ['DELETE', '/account', { password: PASSWORD }]] as const) {
      const r = await a.call(method, path, body, by); expect([path, r.json?.error.code]).toEqual([path, 'password_only']); expect(r.headers.get('set-cookie')).toBeNull()
    }
    expect((await a.call('GET', '/admin')).status).toBe(200); expect((await a.call('POST', '/account/password', { current: PASSWORD, password: PASSWORD })).status).toBe(204); expect((await a.call('GET', '/admin')).status).toBe(200)
  }, 30_000)

  test('someone with only the password cannot add a way in beside a passkey', async () => {
    const { person, accounts, db } = await setup({ worker: false }), a = await person('ann@example.com'), phone = new Device(); await accounts.setAdmin('ann@example.com', true)
    expect((await a.call('POST', '/account/passkeys', { name: 'Phone', response: phone.create((await a.call('POST', '/account/passkeys/question', { password: PASSWORD })).json) })).status).toBe(201)
    const signIn = await a.call('POST', '/session', { email: 'ann@example.com', password: PASSWORD }); expect(signIn.status).toBe(200)
    for (const [method, path, body] of [['POST', '/account/two-step', { password: PASSWORD }], ['POST', '/account/passkeys/question', { password: PASSWORD }], ['POST', '/account/email', { email: 'x@example.com', password: PASSWORD }], ['DELETE', '/account/passkeys/x', undefined]] as const) expect((await a.call(method, path, body)).json.error.code).toBe('passkey_first')
    expect((await a.call('GET', '/admin')).status).toBe(403)
    await a.call('POST', '/session/passkey', phone.get((await a.call('POST', '/session/passkey/question')).json)); expect((await a.call('GET', '/admin')).status).toBe(200); expect((await a.call('POST', '/account/two-step', { password: PASSWORD })).status).toBe(200)
    // A password link goes to an email address, and that alone must not lead to the admin page.
    await a.call('POST', '/account/reset', { link: await accounts.resetLink('ann@example.com'), password: PASSWORD }); expect((await db.pool.query('SELECT admin FROM accounts')).rows).toEqual([{ admin: false }])
  }, 30_000)

  test('a sign-in with the old password does not outlive a change of password', async () => {
    const { person, accounts } = await setup({ worker: false }), a = await person('ann@example.com')
    for (let i = 0; i < 6; i++) {
      const [now, next] = i % 2 ? [`${PASSWORD} 2`, PASSWORD] : [PASSWORD, `${PASSWORD} 2`], changing = new Promise(r => setTimeout(r, i * 25)).then(() => accounts.setPassword(a.id, next)), old = await accounts.signIn('ann@example.com', now, `1.1.1.${i}`).catch(() => undefined); await changing
      expect(await accounts.who(old)).toBeUndefined()
    }
  }, 30_000)

  test('made-up addresses cannot use up everyone’s password links', async () => {
    const sent: Mail[] = [], { person, app } = await setup({ worker: false, options: { mail: async m => { sent.push(m) } } }); await person('ann@example.com')
    const forgot = (email: string, from: string) => app.request('https://app.test/api/v1/account/forgot', { method: 'POST', headers: { host: 'app.test', 'x-forwarded-for': from }, body: JSON.stringify({ email }) })
    for (let i = 0; i < 310; i++) expect((await forgot(`none${i}@example.com`, `10.0.${i}.1`)).status).toBe(204)
    expect((await forgot('ann@example.com', '2001:db8::1')).status).toBe(204); await until(() => sent.length === 1)
    for (let i = 0; i < 9; i++) await forgot(`more${i}@example.com`, `2001:db8::${i}`); expect((await forgot('last@example.com', '2001:db8::ffff')).status).toBe(429)
  }, 30_000)

  test('what is refused or fails leaves no files, and unfinished uploads count', async () => {
    const { person, files, store, startWorker, jobs } = await setup({ worker: false }), a = await person('ann@example.com'), file = new Uint8Array(4e6).fill(65)
    const tries = await Promise.all(Array.from({ length: 8 }, () => a.call('POST', '/scans?name=a.pdf', file))); expect(tries.map(r => r.status).filter(s => s === 202)).toHaveLength(1); expect(folder(files, a.id)).toBe(1); expect(await store.storage(a.id)).toBe(4e6)
    const full = await a.call('POST', '/restore', new Uint8Array(7e6)); expect(full.json.error.code).toBe('storage_full'); expect(folder(files, a.id)).toBe(1)
    const worker = startWorker(); try { await until(async () => (await jobs.list(a.id, 'scan'))[0]!.status === 'failed'); await until(() => folder(files, a.id) === 0); expect(await store.storage(a.id)).toBe(0) } finally { await worker.close() }
  }, 30_000)

  test('only the newest copy of a backup is kept', async () => {
    const { person, files, db } = await setup(), a = await person('ann@example.com'); await a.add(); const before = folder(files, a.id)
    for (let i = 0; i < 3; i++) expect((await a.call('GET', '/backup')).status).toBe(200)
    await until(async () => folder(files, a.id) === before + 1 && (await db.pool.query("SELECT created_at < now() + interval '61 minutes' AS soon FROM deletions WHERE prefix LIKE '%/in/%' AND NOT again")).rows.map(r => r.soon).join() === 'true')
  }, 30_000)

  test('a file written while its folder was being deleted goes too, and the list of deletions empties', async () => {
    const { person, files, db, store } = await setup({ worker: false }), a = await person('ann@example.com'), id = crypto.randomUUID(); await store.objects.put(`${store.folder(a.id, id)}text`, new Uint8Array([1])); await db.pool.query('INSERT INTO deletions (prefix) VALUES ($1)', [store.folder(a.id, id)]); await store.sweep(); expect(folder(files, a.id)).toBe(0)
    const late = `${store.folder(a.id, id)}late`; await store.objects.put(late, new Uint8Array([1])); await store.sweep(); expect(folder(files, a.id)).toBe(1)
    await db.pool.query('UPDATE deletions SET created_at = now()'); await store.sweep(); expect(folder(files, a.id)).toBe(0); expect((await db.pool.query('SELECT 1 FROM deletions')).rowCount).toBe(0)
  })

  test('notes, covers and repeated audiobooks have limits that hold at the same moment', async () => {
    const { person, db, store } = await setup({ worker: true, allow: { hours: 1, storageGigabytes: 0.00002 } }), a = await person('ann@example.com'), id = await a.add()
    const covers = await Promise.all(Array.from({ length: 8 }, () => a.call('PUT', `/documents/${id}/cover`, png))); expect(covers.filter(r => r.status === 204).length).toBeLessThan(5); expect(await store.storage(a.id)).toBeLessThanOrEqual(20_000)
    const [book] = (await a.call('GET', '/sync')).json.books, at = '2026-12-29T10:00:00.000Z', notes = (n: number, text: string) => Array.from({ length: n }, () => ({ id: crypto.randomUUID(), kind: 'highlight', sentence: 0, endSentence: 0, note: text, createdAt: at, updatedAt: at, removed: false }))
    expect((await a.call('POST', '/sync', { books: [{ ...book, notes: notes(550, 'x'.repeat(19_000)) }] })).json.error.code).toBe('notes_full'); expect((await store.annotations(a.id, id))).toHaveLength(0)
    expect((await a.call('POST', '/sync', { books: [{ ...book, notes: notes(300, 'x'.repeat(19_000)) }] })).status).toBe(204)
    await db.as(a.id, q => q.query("INSERT INTO jobs (account_id, document_id, kind, status, input) SELECT $1, $2, 'export', 'failed', '{\"outside\": true}' FROM generate_series(1, 15)", [a.id, id]))
    const again = await Promise.all((await a.call('GET', '/exports')).json.map((e: { id: string }) => a.call('POST', `/exports/${e.id}/retry`))); expect((again as { status: number }[]).filter(r => r.status === 429)).toHaveLength(5)
  }, 30_000)

  test('a list made to fill the memory is refused before it is unpacked', async () => {
    const { person } = await setup({ worker: false }), a = await person('ann@example.com')
    expect((await a.call('POST', '/sync', new TextEncoder().encode(`{"books":[${'[],'.repeat(4.5e6)}[]]}`))).json.error.code).toBe('too_large'); expect((await a.call('POST', '/sync', { books: [[]] })).status).toBe(422)
  })

  test('a missing file is not answered with the app', async () => {
    const webDir = mkdtempSync(join(tmpdir(), 'audre-web-')); mkdirSync(join(webDir, 'assets')); writeFileSync(join(webDir, 'index.html'), '<p>app</p>'); writeFileSync(join(webDir, 'assets/a.js'), '1')
    const { app } = await setup({ worker: false, options: { webDir } }), get = (path: string) => app.request(`https://app.test${path}`, { headers: { host: 'app.test' } })
    for (const path of ['/assets/nothing.js', '/assets/nothing', '/old.css']) { const r = await get(path); expect(r.status).toBe(404); expect(r.headers.get('cache-control')).toBe('no-store') }
    expect((await get('/assets/a.js')).status).toBe(200); expect(await (await get('/anything')).text()).toContain('app')
  })
})

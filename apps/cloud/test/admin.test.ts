// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import type { Mail } from '../src/index.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

describe.skipIf(!havePostgres)('the admin page', () => {
  const { setup } = service()
  const paths = [['GET', '/admin'], ['GET', '/admin/accounts'], ['PATCH', '/admin/accounts/x'], ['POST', '/admin/accounts/x/reset'], ['POST', '/admin/invitations']] as const
  async function admins(mail?: Mail[], worker = false) {
    const s = await setup({ worker, options: mail ? { mail: async m => { mail.push(m) } } : {} }), boss = await s.person('boss@example.com'), ann = await s.person('ann@example.com')
    await s.accounts.setAdmin('boss@example.com', true); const on = () => s.db.pool.query("WITH a AS (UPDATE accounts SET totp = 'on' WHERE admin RETURNING id) UPDATE sessions SET strong = true WHERE name IS NULL AND account_id IN (SELECT id FROM a)"); return { ...s, boss, ann, on }
  }
  test('does not exist for others, for access keys, or without two-step sign-in', async () => {
    const { boss, ann, on, app } = await admins()
    for (const [method, path] of paths) { const r = await ann.call(method, path, method === 'GET' ? undefined : {}); expect([r.status, r.json.error.code]).toEqual([404, 'not_found']); expect((await app.request(`https://app.test/api/v1${path}`, { method, headers: { host: 'app.test' } })).status).toBe(401) }
    for (const [method, path] of paths) expect((await boss.call(method, path, method === 'GET' ? undefined : {})).json.error.code).toBe('two_step')
    const key = (await boss.call('POST', '/account/tokens', { name: 'k', password: PASSWORD })).json.token; await on(); expect((await boss.call('GET', '/admin')).status).toBe(200); expect((await boss.call('GET', '/status')).json.hosted.admin).toBe(true); expect((await ann.call('GET', '/status')).json.hosted.admin).toBe(false)
    for (const [method, path] of paths) expect((await boss.call(method, path, method === 'GET' ? undefined : {}, { cookie: '', authorization: `Bearer ${key}` })).status).toBe(404)
  })
  test('totals and addresses, but nothing anyone reads', async () => {
    const { boss, ann, on, db } = await admins(); await on(); await db.as(ann.id, q => q.query("INSERT INTO documents (account_id, id, revision, file_hash, title, author, language, source_name, sentence_count, character_count, bytes) VALUES ($1, gen_random_uuid(), 'r', 'f', 'Secret diary', 'Ann', 'en', 'diary.txt', 1, 1, 1)", [ann.id])); await db.as(ann.id, q => q.query("INSERT INTO ledger VALUES ($1, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM'), 'k', 1800000, 5, 'used')", [ann.id]))
    const all = await boss.call('GET', '/admin/accounts'), one = await boss.call('GET', '/admin/accounts?q=ANN@'); expect(all.json.total).toBe(2); expect(one.json.accounts).toMatchObject([{ email: 'ann@example.com', usedHours: 0.5, disabled: false, admin: false }]); expect((await boss.call('GET', '/admin/accounts?q=%25')).json.accounts).toEqual([])
    const o = await boss.call('GET', '/admin'); expect(o.json.stats).toMatchObject({ accounts: 2, signedInThisWeek: 2, speechThisMonth: { hours: 0.5 } }); for (const r of [all, one, o]) expect(Buffer.from(r.bytes).toString()).not.toMatch(/diary|scrypt/i)
  })
  test('limits, locking, invitations and links, all written down', async () => {
    const { boss, ann, on, accounts } = await admins(); await on()
    expect((await boss.call('PATCH', `/admin/accounts/${ann.id}`, { hours: 9, storageGigabytes: 3 })).status).toBe(200); expect((await boss.call('PATCH', `/admin/accounts/${ann.id}`, { hours: -1 })).status).toBe(422); expect((await boss.call('PATCH', `/admin/accounts/${ann.id}`, { admin: true })).status).toBe(422)
    expect((await boss.call('GET', '/admin/accounts?q=ann')).json.accounts[0]).toMatchObject({ hours: 9, storageGigabytes: 3 })
    expect((await boss.call('PATCH', `/admin/accounts/${ann.id}`, { disabled: true })).status).toBe(200); expect((await ann.call('GET', '/documents')).status).toBe(401); await boss.call('PATCH', `/admin/accounts/${ann.id}`, { disabled: false }); expect((await ann.call('POST', '/session', { email: 'ann@example.com', password: PASSWORD })).status).toBe(200)
    const { link } = (await boss.call('POST', `/admin/accounts/${ann.id}/reset`, {})).json; expect((await ann.call('POST', '/account/reset', { link: link.split('/').at(-1), password: 'another long password' })).status).toBe(200)
    const made = await boss.call('POST', '/admin/invitations', { hours: 2, storageGigabytes: 1 }); expect((await ann.call('POST', '/account', { invite: made.json.link.split('/').at(-1), email: 'new@example.com', password: PASSWORD })).status).toBe(201); expect((await boss.call('POST', '/admin/invitations', { email: 'ANN@example.com', hours: 2, storageGigabytes: 1 })).status).toBe(409)
    const log = (await boss.call('GET', '/admin')).json.log; expect(log.map((l: any) => [l.admin, l.action, l.target, l.detail])).toEqual([['boss@example.com', 'invited', null, '2 h, 1 GB'], ['boss@example.com', 'reset', 'ann@example.com', ''], ['boss@example.com', 'unlocked', 'ann@example.com', ''], ['boss@example.com', 'locked', 'ann@example.com', ''], ['boss@example.com', 'limits', 'ann@example.com', '9 h, 3 GB']])
    await accounts.remove(ann.id); expect(Buffer.from((await boss.call('GET', '/admin')).bytes).toString()).not.toContain('ann@example.com')
  })
  test('one admin cannot act on another, or on what is not there', async () => {
    const { boss, ann, on, accounts } = await admins(); await accounts.setAdmin('ann@example.com', true); await on()
    for (const id of [ann.id, boss.id]) { expect((await boss.call('PATCH', `/admin/accounts/${id}`, { disabled: true })).status).toBe(403); expect((await boss.call('POST', `/admin/accounts/${id}/reset`, {})).status).toBe(403) }
    for (const id of ['x', '11111111-1111-4111-8111-111111111111']) expect((await boss.call('PATCH', `/admin/accounts/${id}`, { disabled: true })).status).toBe(404)
    await accounts.setAdmin('boss@example.com', false); expect((await boss.call('GET', '/admin')).status).toBe(404); await expect(accounts.setAdmin('nobody@example.com', true)).rejects.toThrow('No account')
  })
  test('with email, links go to their owner and never to the admin', async () => {
    const sent: Mail[] = [], { boss, ann, on } = await admins(sent); await on()
    const reset = await boss.call('POST', `/admin/accounts/${ann.id}/reset`, {}), invited = await boss.call('POST', '/admin/invitations', { email: 'new@example.com', hours: 1, storageGigabytes: 1 }); expect([reset.json, invited.json]).toEqual([{}, {}])
    expect(sent.map(m => [m.to, m.subject, /#\/(reset|join)\/[\w-]{43}/.test(m.text)])).toEqual([['ann@example.com', 'Choose a new Audre password', true], ['new@example.com', 'Your invitation to Audre', true]])
  })

  test('daily totals say how the service does, and hold nothing that belongs to anyone', async () => {
    const { boss, ann, on, db, figures } = await admins(undefined, true); await on(); const id = await ann.add(), at = `/documents/${id}/sentences/1/audio?provider=audre-cloud&voice=audre`
    await ann.call('POST', '/documents?name=harbor.md', new TextEncoder().encode('# One\n\nThe boats left. Nine came home.\n\n# Two\n\nThe lamp was lit.\n')); await ann.call('POST', '/documents?name=a.pdf', new TextEncoder().encode('not a pdf'))
    for (let i = 0; i < 4; i++) expect((await ann.call('GET', at)).status).toBe(200); await figures.count(0); await figures.save()
    const { stats } = (await boss.call('GET', '/admin')).json; expect(stats.last30).toMatchObject({ books: 1, booksAdded: 1, importsFailed: 1, speechPlayed: 4, kept: 0.75, questions: 0 }); expect(stats.last30.bytes).toBeGreaterThan(100); expect(stats.last30.usualWait).toBeGreaterThan(0); expect(stats.last30.longWait).toBeLessThanOrEqual(64); expect(stats.room.free).toBeGreaterThan(0); expect(stats).toMatchObject({ sells: false, plans: null })
    expect(JSON.stringify((await db.pool.query('SELECT * FROM daily')).rows)).not.toMatch(/harbor|ann|@|[0-9a-f]{8}-/)
  }, 30_000)
})

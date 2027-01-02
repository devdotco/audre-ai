// SPDX-License-Identifier: AGPL-3.0-only
/** Joining, email and plans. */
import { createHmac } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, test } from 'vitest'
import { Allowances, createCloud, smtp, type CloudOptions } from '../src/index.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'
import { startMail, type Received } from './smtp.ts'

describe.skipIf(!havePostgres)('accounts on the hosted Audre', () => {
  const { setup, until, closers } = service()
  const LEGAL = { terms: 'https://t.test/terms', privacy: 'https://t.test/privacy', version: 'v1' }
  /** A service with a real mail connection, and a way to act as someone who is not signed in. */
  async function mailing(options: Partial<CloudOptions> = {}) {
    const box: Received[] = [], mail = await startMail(m => box.push(m)); closers.push(mail.stop)
    const s = await setup({ worker: false, options: { mail: smtp(mail.url, 'Audre <hello@app.test>'), legal: LEGAL, signUp: { hours: 0, storageGigabytes: 0 }, ...options } })
    const post = (path: string, body: object, from = '1.1.1.1') => s.app.request(`https://app.test/api/v1${path}`, { method: 'POST', headers: { host: 'app.test', 'x-forwarded-for': from }, body: JSON.stringify(body) })
    const letter = async (n: number) => { await until(() => box.length >= n); return box[n - 1]! }, secret = (m: Received) => /#\/\w+\/(\S+)/.exec(m.text)![1]!
    return { ...s, box, post, letter, secret }
  }
  test('TLK.ai can vouch for an address: once, for that browser, and never past a lock or two-step sign-in', async () => {
    const secret = 'only-for-these-tests-0123456789abcdef', { post, accounts, call } = await mailing({ passSecret: secret, partOf: 'tlk', signUp: { hours: 0, storageGigabytes: 0 } }) as Awaited<ReturnType<typeof mailing>> & { call?: unknown }; void call
    const state = 's'.repeat(32), pass = (email: string) => { const b = Buffer.from(JSON.stringify({ email, state, id: crypto.randomUUID(), to: 'https://app.test', until: Date.now() + 60_000 })).toString('base64url'); return `${b}.${createHmac('sha256', secret).update(`tlk-books-pass.${b}`).digest('base64url')}` }
    const code = async (r: Response) => (await r.json() as { error?: { code: string } }).error?.code, one = pass('new@example.com')
    expect(await code(await post('/session/pass', { pass: one, state: 'x'.repeat(32) }))).toBe('invalid_pass')
    expect(await code(await post('/session/pass', { pass: one, state }))).toBe('terms'); expect(await accounts.has('new@example.com')).toBe(false)
    expect(await code(await post('/session/pass', { pass: one, state, terms: 'v0' }))).toBe('terms')
    const made = await post('/session/pass', { pass: one, state, terms: 'v1' }); expect(made.status).toBe(201); expect(made.headers.get('set-cookie')).toContain('HttpOnly')
    expect(await code(await post('/session/pass', { pass: one, state }))).toBe('slow_down')
    expect((await post('/session/pass', { pass: pass('new@example.com'), state })).status).toBe(200)
    await accounts.disable('new@example.com', true); expect(await code(await post('/session/pass', { pass: pass('new@example.com'), state }))).toBe('locked')
    const shut = await mailing(); expect(await code(await shut.post('/session/pass', { pass: pass('new@example.com'), state }))).toBe('invalid_pass')
  })
  test('anyone can join with a link sent to their address, after accepting the terms', async () => {
    const { post, letter, secret, box, db, accounts } = await mailing()
    expect((await post('/account/sign-up', { email: 'Ann@Example.com' })).status).toBe(204); const m = await letter(1); expect(m).toMatchObject({ to: 'ann@example.com', subject: 'Create your Audre account' }); expect(m.text).toContain('https://app.test/#/start/')
    const join = (more: object) => post('/account', { invite: secret(m), password: PASSWORD, ...more })
    expect((await (await join({})).json()).error.code).toBe('terms'); expect((await join({ terms: 'v0' })).status).toBe(422); expect((await join({ terms: 'v1', email: 'eve@example.com' })).status).toBe(403)
    const joined = await join({ terms: 'v1' }); expect(joined.status).toBe(201); expect((await join({ terms: 'v1' })).status).toBe(403)
    expect((await db.pool.query('SELECT email, hours, storage_gb, terms, terms_at IS NOT NULL AS dated FROM accounts')).rows).toEqual([{ email: 'ann@example.com', hours: 0, storage_gb: 0, terms: 'v1', dated: true }])
    // Asking again gives the same answer, and only the owner of the address learns that there is an account.
    expect((await post('/account/sign-up', { email: 'ann@example.com' })).status).toBe(204); expect(await letter(2)).toMatchObject({ subject: 'You already have an Audre account' }); expect(box[1]!.text).not.toContain('#/start')
    expect(await accounts.signIn('ann@example.com', PASSWORD, 'x')).toBeTruthy()
  }, 20_000)
  test('sign-up stays shut unless opened, and cannot be used to flood anyone', async () => {
    const shut = await mailing({ signUp: undefined }); expect((await shut.post('/account/sign-up', { email: 'a@example.com' })).status).toBe(403)
    expect(() => createCloud({ signUp: { hours: 0, storageGigabytes: 0 }, origin: 'https://app.test' } as CloudOptions)).toThrow(/needs a mail/)
    const { post, box, letter } = await mailing(); const tries = []; for (let i = 0; i < 4; i++) tries.push((await post('/account/sign-up', { email: 'bob@example.com' }, `2.2.2.${i}`)).status); expect(tries).toEqual([204, 204, 204, 429])
    const many = []; for (let i = 0; i < 11; i++) many.push((await post('/account/sign-up', { email: `p${i}@example.com` }, '3.3.3.3')).status); expect(many.filter(x => x === 429)).toHaveLength(1); await letter(13); expect(box).toHaveLength(13)
  }, 20_000)
  test('a forgotten password and a new address are settled by email', async () => {
    const { post, letter, secret, box, person, accounts } = await mailing({ legal: undefined, signUp: undefined }), a = await person('ann@example.com')
    expect((await post('/account/forgot', { email: 'nobody@example.com' })).status).toBe(204); expect((await post('/account/forgot', { email: 'ann@example.com' })).status).toBe(204)
    const reset = await letter(1); expect(reset.to).toBe('ann@example.com'); expect(box).toHaveLength(1); expect((await post('/account/reset', { link: secret(reset), password: 'another good password' })).status).toBe(200); expect((await a.call('GET', '/account')).status).toBe(401)
    expect((await a.call('POST', '/session', { email: 'ann@example.com', password: 'another good password' })).status).toBe(200); await letter(3); expect(box.slice(1).map(m => m.subject).sort()).toEqual(['New sign-in to your Audre account', 'Your Audre password was changed']); expect((await a.call('POST', '/account/email', { email: 'new@example.com', password: 'wrong' })).status).toBe(403)
    expect((await a.call('POST', '/account/email', { email: 'new@example.com', password: 'another good password' })).status).toBe(204); const confirm = await letter(4); expect(confirm.to).toBe('new@example.com'); expect((await a.call('GET', '/account')).json.email).toBe('ann@example.com')
    // A reset link that is still in the old inbox stops working with the change.
    const stale = await accounts.resetLink('ann@example.com'); expect((await post('/account/email/confirm', { link: secret(confirm) })).status).toBe(204); expect((await a.call('GET', '/account')).json.email).toBe('new@example.com'); expect(await letter(5)).toMatchObject({ to: 'ann@example.com', subject: 'Your Audre email address was changed' }); expect((await post('/account/reset', { link: stale, password: PASSWORD })).status).toBe(403)
    // Nobody can take an address that is in use.
    await person('bob@example.com'); expect((await a.call('POST', '/account/email', { email: 'bob@example.com', password: 'another good password' })).status).toBe(204); expect((await post('/account/email/confirm', { link: secret(await letter(6)) })).status).toBe(409)
  }, 20_000)
  test('plans are bought through the billing service, never with an access key, and people hear about their payments', async () => {
    const asked: string[] = [], plan = { plan: 'cloud', name: 'TLK.ai Books', cents: 799, seller: 'Our Company', hours: 50, storageGigabytes: 5, status: 'active', endsAt: '2027-01-28T00:00:00.000Z', renews: true }, state = { mine: { plan: null, hours: 0, storageGigabytes: 0, status: 'none', endsAt: null, renews: false } as object, notices: [] as { id: number; account: string; kind: string }[], down: false }
    const billing = createServer(async (q, r) => { let text = ''; for await (const c of q) text += c; asked.push(`${q.method} ${q.url} ${q.headers.authorization} ${text}`); const answer = (b: unknown, status = 200) => r.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(b))
      if (state.down) return answer({ error: { message: 'secret detail' } }, 500); if (q.url === '/v1/plans') return answer([{ id: 'cloud', name: 'TLK.ai Books', cents: 799, hours: 50, storageGigabytes: 5 }]); if (q.url === '/v1/notices') return answer(state.notices)
      if (q.method === 'DELETE') { state.notices = state.notices.filter(n => `/v1/notices/${n.id}` !== q.url); return r.writeHead(204).end() } if (q.url === '/v1/checkout') return answer({ url: 'https://pay.test/1' }); if (q.url === '/v1/leave') return answer({ paying: true }); if (q.url === '/v1/portal') return answer({ error: { message: 'This account has never had a plan.' } }, 404); answer(state.mine) }).listen(0, '127.0.0.1')
    await new Promise(r => billing.once('listening', r)); closers.push(async () => { billing.closeAllConnections(); await new Promise(r => billing.close(r)) })
    let allowances!: Allowances; const s = await mailing({ legal: undefined, signUp: undefined, billing: new Proxy({} as Allowances, { get: (_, k) => { const v = allowances[k as keyof Allowances]; return typeof v === 'function' ? (v as () => unknown).bind(allowances) : v } }) }); allowances = new Allowances(s.db, { url: `http://127.0.0.1:${(billing.address() as AddressInfo).port}`, token: 'service-token' })
    // The website may ask what is for sale without signing in. While nobody can join, nothing is.
    expect(await allowances.shown()).toMatchObject([{ id: 'cloud', cents: 799 }]); await allowances.shown(); expect(asked.filter(x => x.startsWith('GET /v1/plans'))).toHaveLength(1)
    const a = await s.person('ann@example.com'); expect((await a.call('GET', '/plans', undefined, { cookie: '' })).json).toEqual({ plans: [] }); expect((await a.call('GET', '/account/plan')).json).toMatchObject({ plans: [{ id: 'cloud', cents: 799 }], current: { plan: null } })
    expect((await a.call('POST', '/account/plan/checkout', { plan: 'cloud' })).json).toEqual({ url: 'https://pay.test/1' }); expect(asked.at(-1)).toBe(`POST /v1/checkout Bearer service-token ${JSON.stringify({ account: a.id, email: 'ann@example.com', plan: 'cloud' })}`); expect((await a.call('POST', '/account/plan/portal')).status).toBe(404)
    const key = (await a.call('POST', '/account/tokens', { name: 'laptop', password: PASSWORD })).json.token; expect((await a.call('POST', '/account/plan/portal', undefined, { cookie: '', authorization: `Bearer ${key}` })).status).toBe(403)
    expect(await allowances.of(a.id)).toEqual({ hours: 1, storageGigabytes: 1 }); state.mine = plan; expect((await a.call('POST', '/account/plan/refresh')).json).toMatchObject({ plan: 'cloud' }); expect(await allowances.of(a.id)).toEqual({ hours: 50, storageGigabytes: 5 }); expect(await allowances.paying(a.id)).toBe(true)
    state.notices = [{ id: 1, account: a.id, kind: 'started' }, { id: 2, account: '00000000-0000-4000-8000-000000000000', kind: 'failed' }, { id: 3, account: a.id, kind: 'canceled' }]
    const failing = async () => { throw new Error('mail is down') }; await expect(allowances.deliver(failing, 'https://app.test')).rejects.toThrow(); expect(state.notices).toHaveLength(3)
    const sent: Received[] = [], send = async (m: Received) => { sent.push(m) }; const both = await Promise.all([allowances.deliver(send, 'https://app.test'), allowances.deliver(send, 'https://app.test')]); expect(both.sort()).toEqual([0, 2]); expect(state.notices).toEqual([])
    expect(sent.map(m => m.subject)).toEqual(['Your TLK.ai Books plan has started', 'Your Audre plan will not renew']); expect(sent[0]!.text).toContain('$7.99 a month'); expect(sent[0]!.text).toContain('the name Our Company'); expect(sent[1]!.text).toContain('January 28, 2027')
    state.down = true; const hidden = await a.call('POST', '/account/plan/checkout', { plan: 'cloud' }); expect(hidden.status).toBe(503); expect(JSON.stringify(hidden.json)).not.toContain('secret detail'); expect(await allowances.of(a.id)).toEqual({ hours: 50, storageGigabytes: 5 })
  }, 20_000)
})

// SPDX-License-Identifier: AGPL-3.0-only
/** Whether people can notice that someone else got in. */
import { createHash } from 'node:crypto'
import { describe, expect, test, vi } from 'vitest'
import { deviceName, leakedPasswords, sweepSafety, type Mail } from '../src/index.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

const FIREFOX = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
test('browsers are named by family only', () => {
  expect(deviceName(FIREFOX)).toBe('Firefox on Windows')
  expect(deviceName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15')).toBe('Safari on a Mac')
  expect(deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0 Mobile/15E148 Safari/604.1')).toBe('Chrome on an iPhone')
  expect(deviceName('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36')).toBe('Chrome on Android')
  expect(deviceName('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Edge on Windows')
  expect(deviceName('curl/8 <script>')).toBe('An app or a script'); expect(deviceName()).toBe('An app or a script')
})
test('only five characters of a scrambled password leave, and silence lets it pass', async () => {
  const full = createHash('sha1').update('password1234').digest('hex').toUpperCase(), asked: string[] = []
  const list = (text: string, status = 200) => leakedPasswords((async (url: string) => { asked.push(url); return new Response(text, { status }) }) as unknown as typeof fetch)
  expect(await list(`${'A'.repeat(35)}:4\r\n${full.slice(5)}:12`)('password1234')).toBe(true); expect(asked).toEqual([`https://api.pwnedpasswords.com/range/${full.slice(0, 5)}`])
  expect(await list(`${full.slice(5)}:0`)('password1234')).toBe(false); expect(await list('')('password1234')).toBe(false)
  const said = vi.spyOn(console, 'error').mockImplementation(() => {}); expect(await list('', 503)('password1234')).toBe(false); expect(JSON.stringify(said.mock.calls)).not.toMatch(/password1234|[0-9A-F]{5}/); said.mockRestore()
})

describe.skipIf(!havePostgres)('noticing someone else', () => {
  const { setup, until } = service()
  async function mailing(leaked?: (p: string) => Promise<boolean>) { const box: Mail[] = [], s = await setup({ worker: false, options: { mail: async m => { box.push(m) }, leaked } }); return { ...s, box, subjects: () => box.map(m => m.subject) } }
  const signIn = { email: 'ann@example.com', password: PASSWORD }, seen = (r: { json: { kind: string; detail: string; device: string }[] }) => r.json.map(h => [h.kind, h.detail, h.device])

  test('a browser that is new to the account is announced once, and a known one never', async () => {
    const { person, box, subjects, db } = await mailing(), a = await person('ann@example.com')
    // Joining made this browser known, and signing out does not change that.
    await a.call('DELETE', '/session'); expect((await a.call('POST', '/session', signIn)).status).toBe(200)
    a.forget(); expect((await a.call('POST', '/session', signIn, { 'user-agent': FIREFOX })).status).toBe(200); await until(() => box.length === 1)
    expect(box[0]).toMatchObject({ to: 'ann@example.com', subject: 'New sign-in to your Audre account' }); expect(box[0]!.text).toContain('Firefox on Windows'); expect(box[0]!.text).not.toContain('9.9.9.9')
    await a.call('DELETE', '/session'); await a.call('POST', '/session', signIn, { 'user-agent': FIREFOX }); await new Promise(r => setTimeout(r, 100)); expect(subjects()).toHaveLength(1)
    // The list names it, and the database holds no address and no full browser line.
    const { sessions } = (await a.call('GET', '/account')).json; expect(sessions.find((s: { current: boolean }) => s.current).device).toBe('Firefox on Windows')
    expect(seen(await a.call('GET', '/account/activity') as never)).toEqual([['signed_in', 'password', 'Firefox on Windows'], ['signed_in', 'password', 'Firefox on Windows'], ['signed_in', 'password', 'An app or a script'], ['joined', '', 'An app or a script']])
    const kept = JSON.stringify([(await db.as(a.id, q => q.query('SELECT * FROM activity'))).rows, (await db.as(a.id, q => q.query('SELECT * FROM devices'))).rows]); expect(kept).not.toMatch(/9\.9\.9\.9|Gecko/); expect(kept).not.toContain(a.cookie().split('browser=')[1]!)
  }, 20_000)
  test('a second person in the same browser is still new to their account', async () => {
    const { person, box } = await mailing(), a = await person('ann@example.com'), b = await person('bob@example.com')
    await b.call('POST', '/session', signIn); await until(() => box.length === 1); expect(box[0]!.to).toBe('ann@example.com')
    expect((await b.call('GET', '/account')).json.email).toBe('ann@example.com'); expect((await a.call('GET', '/account/activity')).json).toHaveLength(2)
  }, 20_000)
  test('changes to the ways in are listed and announced, and a new password forgets every other browser', async () => {
    const { person, box, subjects, accounts } = await mailing(), a = await person('ann@example.com')
    await a.call('POST', '/account/tokens', { name: 'Laptop', password: PASSWORD }); expect((await a.call('POST', '/account/password', { current: PASSWORD, password: 'another good password' })).status).toBe(204)
    await until(() => box.length === 2); expect(subjects().sort()).toEqual(['An access key was created for your Audre account', 'Your Audre password was changed'])
    // The browser that made the change stays known.
    await a.call('POST', '/session', { ...signIn, password: 'another good password' }); await new Promise(r => setTimeout(r, 100)); expect(box).toHaveLength(2)
    const other = await person('bob@example.com'); expect((await other.call('POST', '/account/reset', { link: await accounts.resetLink('ann@example.com'), password: PASSWORD })).status).toBe(200); await until(() => box.length === 3); expect(box[2]!.subject).toBe('Your Audre password was changed')
    await a.call('POST', '/session', signIn); await until(() => box.length === 4); expect(box[3]!.subject).toBe('New sign-in to your Audre account')
    expect(seen(await a.call('GET', '/account/activity') as never).map(h => h.slice(0, 2))).toEqual([['signed_in', 'password'], ['password_reset', ''], ['signed_in', 'password'], ['password_changed', ''], ['key_created', 'Laptop'], ['joined', '']])
  }, 20_000)
  test('the list belongs to its owner in person, and old entries go', async () => {
    const { person, db } = await mailing(), a = await person('ann@example.com'), b = await person('bob@example.com')
    const key = (await a.call('POST', '/account/tokens', { name: 'Laptop', password: PASSWORD })).json.token; expect((await b.call('GET', '/account/activity', undefined, { cookie: '', authorization: `Bearer ${key}` })).status).toBe(403)
    expect((await b.call('GET', '/account/activity')).json).toHaveLength(1); expect((await db.pool.query('SELECT * FROM activity')).rows).toEqual([]); expect((await db.pool.query('SELECT * FROM devices')).rows).toEqual([])
    await db.as(a.id, q => q.query("UPDATE activity SET at = now() - interval '91 days' WHERE kind = 'joined'")); await db.as(a.id, q => q.query("UPDATE devices SET seen_at = now() - interval '401 days'")); await sweepSafety(db)
    expect((await a.call('GET', '/account/activity')).json.map((h: { kind: string }) => h.kind)).toEqual(['key_created']); expect((await db.as(a.id, q => q.query('SELECT * FROM devices'))).rows).toEqual([]); expect((await db.as(b.id, q => q.query('SELECT * FROM devices'))).rows).toHaveLength(1)
    expect((await b.call('DELETE', '/account', { password: PASSWORD })).status).toBe(204); expect((await db.system(q => q.query('SELECT * FROM activity WHERE account_id = $1', [b.id]))).rows).toEqual([])
  }, 20_000)
  test('a leaked password is refused everywhere one is chosen, without using up the link', async () => {
    const { person, accounts, app } = await mailing(async p => p === 'leaked password 1'), a = await person('ann@example.com')
    expect((await a.call('POST', '/account/password', { current: PASSWORD, password: 'leaked password 1' })).json.error.code).toBe('leaked_password'); expect((await a.call('GET', '/account')).status).toBe(200)
    const post = (path: string, body: object) => app.request(`https://app.test/api/v1${path}`, { method: 'POST', headers: { host: 'app.test', 'x-forwarded-for': '4.4.4.4' }, body: JSON.stringify(body) }), invite = await accounts.invite(null, 1, 1), link = await accounts.resetLink('ann@example.com')
    expect((await post('/account', { invite, email: 'cat@example.com', password: 'leaked password 1' })).status).toBe(422); expect((await post('/account', { invite, email: 'cat@example.com', password: PASSWORD })).status).toBe(201)
    expect((await post('/account/reset', { link, password: 'leaked password 1' })).status).toBe(422); expect((await post('/account/reset', { link, password: 'a better password' })).status).toBe(200)
  }, 20_000)
})

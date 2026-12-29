// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes } from 'node:crypto'
import { describe, expect, test } from 'vitest'
import { Connections, sweepConnections } from '../src/index.ts'
import type { Mail } from '../src/mail.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

const CLAUDE = 'https://claude.example/client.json', BACK = 'https://claude.example/callback', RESOURCE = 'https://app.test/api/v1/mcp'
describe.skipIf(!havePostgres)('an assistant that asks for access on our page', () => {
  const { setup, until } = service()
  async function ready(documents: Record<string, unknown> = {}) {
    const sent: Mail[] = [], fetched: string[] = [], pages: Record<string, unknown> = { [CLAUDE]: { client_id: CLAUDE, client_name: 'Claude', redirect_uris: [BACK, 'http://localhost/callback'] }, ...documents }
    const s = await setup({ options: { mail: async m => { sent.push(m) } } }), read = (async (url: string) => { fetched.push(url); if (!(url in pages)) throw new Error('404'); return { url, data: new TextEncoder().encode(JSON.stringify(pages[url])), type: 'application/json' } }) as never
    // The same service, with documents that are not really on the internet.
    const { createCloud } = await import('../src/index.ts'), app = createCloud({ accounts: s.accounts, store: s.store, jobs: s.jobs, ledger: s.ledger, limits: async () => s.allow, engine: 'e1', origin: 'https://app.test', version: 't', source: 's', trustProxy: true, mail: async m => { sent.push(m) }, connections: new Connections(s.db, 'https://app.test', read) })
    const ann = await s.person('ann@example.com'), id = await ann.add()
    const web = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => { const r = await app.request(`https://app.test${path}`, { method, headers: { host: 'app.test', 'x-forwarded-for': '8.8.4.4', ...headers }, ...(body === undefined ? {} : { body: body instanceof URLSearchParams ? body : JSON.stringify(body) }) }), text = await r.text(); let json: any; try { json = JSON.parse(text) } catch { /* a page */ } return { status: r.status, json, headers: r.headers } }
    const verifier = randomBytes(32).toString('base64url'), ask = (change: object = {}) => ({ response_type: 'code', client_id: CLAUDE, redirect_uri: BACK, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 'st&te', resource: RESOURCE, ...change }) as Record<string, string>
    const say = (asked: object, allow = true, cookie = ann.cookie()) => web('POST', '/api/v1/connect', { asked, allow }, { cookie }), token = (f: Record<string, string>) => web('POST', '/oauth/token', new URLSearchParams(f))
    const code = async (change: object = {}) => new URL((await say(ask(change))).json.go).searchParams.get('code')!, trade = (c: string, change: object = {}) => token({ grant_type: 'authorization_code', code: c, client_id: CLAUDE, redirect_uri: BACK, code_verifier: verifier, resource: RESOURCE, ...change })
    const renew = (t: string, change: object = {}) => token({ grant_type: 'refresh_token', refresh_token: t, client_id: CLAUDE, ...change })
    const mcp = (t: string, name = 'list_books', args: object = {}) => web('POST', '/api/v1/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { authorization: `Bearer ${t}` })
    return { ...s, ann, id, sent, fetched, pages, web, ask, say, token, code, trade, renew, mcp, verifier }
  }

  test('finds the way, is let in, reads, renews and is shown the door', async () => {
    const { web, ask, say, trade, renew, mcp, ann, id, sent, person } = await ready(), closed = await web('POST', '/api/v1/mcp', {})
    expect(closed.status).toBe(401); const meta = /resource_metadata="https:\/\/app\.test([^"]+)"/.exec(closed.headers.get('www-authenticate')!)![1]!, about = (await web('GET', meta)).json; expect(about).toMatchObject({ resource: RESOURCE, authorization_servers: ['https://app.test'] })
    const server = (await web('GET', '/.well-known/oauth-authorization-server')).json; expect(server).toMatchObject({ issuer: 'https://app.test', code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true })
    for (const p of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server/api/v1/mcp']) expect((await web('GET', p)).status).toBe(404)
    expect((await web('GET', `/api/v1/connect?${new URLSearchParams(ask())}`, undefined, { cookie: ann.cookie() })).json).toEqual({ name: 'Claude', host: 'claude.example', local: false })
    const go = new URL((await say(ask())).json.go); expect(go.origin + go.pathname).toBe(BACK); expect(go.searchParams.get('state')).toBe('st&te'); expect(go.searchParams.get('iss')).toBe('https://app.test'); await until(() => sent.length === 1); expect(sent[0]!.text).toContain('claude.example')
    const got = await trade(go.searchParams.get('code')!); expect(got.status).toBe(200); expect(got.headers.get('cache-control')).toBe('no-store'); const { access_token: a, refresh_token: r } = got.json
    const ben = await person('ben@example.com'), other = await ben.add('# Secret\n\nBen was here.\n'); expect(JSON.parse((await mcp(a)).json.result.content[0].text).map((b: { id: string }) => b.id)).toEqual([id]); expect((await mcp(a, 'read_passage', { book: other })).json.result.isError).toBe(true)
    for (const path of ['/documents', '/account', '/backup', '/connect']) expect((await web('GET', `/api/v1${path}`, undefined, { authorization: `Bearer ${a}` })).status).toBe(401); expect((await mcp(r)).status).toBe(401)
    const next = (await renew(r)).json; expect((await mcp(next.access_token)).status).toBe(200)
    const mine = (await ann.call('GET', '/account')).json.sessions.find((s: { reading: boolean }) => s.reading); expect(mine.name).toBe('Claude (claude.example)'); expect((await ben.call('DELETE', `/account/sessions/${mine.id}`)).status).toBe(404); expect((await ann.call('DELETE', `/account/sessions/${mine.id}`)).status).toBe(204)
    expect((await mcp(next.access_token)).status).toBe(401); expect((await renew(next.refresh_token)).json.error).toBe('invalid_grant')
  }, 30_000)

  test('nobody is sent to an address that was not named, or let in without a yes', async () => {
    const { web, ask, say, ann, db, pages, fetched } = await ready(), code = async (change: object, cookie = ann.cookie()) => { const r = await say(ask(change), true, cookie); expect(r.json.go).toBeUndefined(); return r.json.error.code as string }
    for (const redirect_uri of ['https://evil.example/callback', `${BACK}/x`, `${BACK}?x=1`, 'https://claude.example.evil.example/callback', 'http://claude.example/callback', 'http://localhost/other', 'https://localhost/callback', 'javascript:alert(1)', 'https://user@claude.example/callback', `${BACK}#x`]) expect(['wrong_return', 'invalid_request'], redirect_uri).toContain(await code({ redirect_uri }))
    expect((await say(ask({ redirect_uri: 'http://localhost:51234/callback' }))).json.go).toMatch(/^http:\/\/localhost:51234\/callback\?code=/)
    for (const c of [{ code_challenge_method: 'plain' }, { code_challenge: 'short' }, { response_type: 'token' }]) expect(await code(c)).toBe('invalid_request'); expect(await code({ resource: 'https://other.example/mcp' })).toBe('other_server')
    pages['https://liar.example/c'] = { client_id: CLAUDE, client_name: 'Claude', redirect_uris: ['https://liar.example/x'] }; for (const client_id of ['https://liar.example/c', 'https://nobody.example/c', 'https://claude.example/', 'http://claude.example/client.json', 'c_made-up']) expect(await code({ client_id })).toBe('unknown_client')
    const n = fetched.length; expect((await say(ask(), true, '')).status).toBe(401); expect((await web('GET', `/api/v1/connect?${new URLSearchParams(ask())}`)).status).toBe(401); expect(fetched).toHaveLength(n)
    expect((await web('POST', '/api/v1/connect', { asked: ask(), allow: true }, { cookie: ann.cookie(), origin: 'https://evil.example' })).status).toBe(403)
    const { token } = (await ann.call('POST', '/account/tokens', { name: 'script', password: PASSWORD })).json; expect((await web('POST', '/api/v1/connect', { asked: ask(), allow: true }, { authorization: `Bearer ${token}` })).status).toBe(403)
    const no = new URL((await say(ask(), false)).json.go); expect(no.searchParams.get('error')).toBe('access_denied'); expect(no.searchParams.get('code')).toBeNull(); expect((await db.pool.query('SELECT 1 FROM connections WHERE NOT started')).rowCount).toBe(1)
  }, 30_000)

  test('a code works once, for its asker, in time. A copied code or pass ends everything', async () => {
    const { code, trade, renew, mcp, db, verifier, token } = await ready(), refused = async (c: string, change: object) => { const r = await trade(c, change); expect(r.status).toBe(400); return r.json.error as string }
    for (const change of [{ code_verifier: 'x'.repeat(43) }, { client_id: 'c_other' }, { redirect_uri: 'https://evil.example/' }]) { const c = await code(); expect(await refused(c, change)).toBe('invalid_grant'); expect(await refused(c, {})).toBe('invalid_grant') }
    expect(await refused('nope', {})).toBe('invalid_grant'); expect(await refused(await code(), { resource: 'https://other.example' })).toBe('invalid_target'); expect(await refused('', {})).toBe('invalid_request'); expect((await token({ grant_type: 'password' })).json.error).toBe('unsupported_grant_type')
    expect((await token(new URLSearchParams([['grant_type', 'authorization_code'], ['code', 'a'], ['code', 'b']]) as never)).json.error).toBe('invalid_request')
    const slow = await code(); await db.pool.query("UPDATE connections SET code_until = now() - interval '1 second' WHERE NOT started"); expect(await refused(slow, {})).toBe('invalid_grant')
    const both = await code(), two = await Promise.all([trade(both), trade(both)]); expect(two.filter(r => r.status === 200).length).toBeLessThan(2); for (const r of two) if (r.status === 200) expect((await mcp(r.json.access_token)).status).toBe(401)
    const first = (await trade(await code())).json, again = await Promise.all([renew(first.refresh_token), renew(first.refresh_token)]); expect(again.map(r => r.status)).toEqual([200, 200]); expect((await renew(first.refresh_token, { client_id: 'c_other' })).status).toBe(400)
    expect((await mcp(again[1]!.json.access_token)).status).toBe(200); await db.pool.query("UPDATE passes SET spent_at = spent_at - interval '3 minutes'"); expect((await renew(first.refresh_token)).json.error).toBe('invalid_grant'); expect((await mcp(again[1]!.json.access_token)).status).toBe(401); expect((await renew(again[0]!.json.refresh_token)).json.error).toBe('invalid_grant')
    expect(verifier.length).toBe(43); expect(JSON.stringify([(await db.pool.query('SELECT * FROM connections')).rows, (await db.pool.query('SELECT * FROM passes')).rows])).not.toContain(first.access_token)
  }, 30_000)

  test('a client that registers itself, a new password, a lock, giving it back, and cleaning up', async () => {
    const { web, ask, say, ann, trade, mcp, db, accounts, person, id } = await ready(), add = (b: unknown) => web('POST', '/oauth/register', b)
    for (const b of [undefined, {}, { redirect_uris: [] }, { redirect_uris: ['http://evil.example/x'] }, { redirect_uris: ['cursor://x'] }, { redirect_uris: ['https://a.example/#x'] }]) expect((await add(b)).status).toBe(400)
    const c = await add({ client_name: 'Good\u202E\u0000 one', redirect_uris: ['https://good.example/cb'], token_endpoint_auth_method: 'client_secret_post' }); expect(c.status).toBe(201); expect(c.json).toMatchObject({ client_name: 'Good one', token_endpoint_auth_method: 'none' }); expect(c.json.client_secret).toBeUndefined()
    const mine = { client_id: c.json.client_id, redirect_uri: 'https://good.example/cb' }, join = async (cookie = ann.cookie()) => (await trade(new URL((await say(ask(mine), true, cookie)).json.go).searchParams.get('code')!, mine)).json.access_token as string
    const back = await join(); expect((await mcp(back)).status).toBe(200); expect((await web('POST', '/oauth/revoke', new URLSearchParams({ token: back }))).status).toBe(200); expect((await mcp(back)).status).toBe(401)
    const old = await join(); await ann.call('POST', '/account/password', { current: PASSWORD, password: `${PASSWORD} new` }); expect((await mcp(old)).status).toBe(401); const ben = await person('ben@example.com'), his = await join(ben.cookie()); await accounts.disable('ben@example.com', true); expect((await mcp(his)).status).toBe(401)
    await say(ask(mine)); const live = await join(); await db.pool.query("UPDATE connections SET code_until = now() - interval '1 hour'; UPDATE clients SET used_at = now() - interval '40 days'"); await sweepConnections(db); expect((await db.pool.query('SELECT started FROM connections')).rows).toEqual([{ started: true }]); expect((await mcp(live, 'read_passage', { book: id })).status).toBe(200)
    await db.pool.query("UPDATE connections SET used_at = now() - interval '2 days'; UPDATE passes SET expires_at = now()"); await sweepConnections(db); await sweepConnections(db); for (const t of ['connections', 'passes', 'clients']) expect((await db.pool.query(`SELECT 1 FROM ${t}`)).rowCount, t).toBe(0)
  }, 30_000)
})

// SPDX-License-Identifier: AGPL-3.0-only
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, test } from 'vitest'
import { encodeWav } from '@audre/tts-contract'
import type { Mail } from '../src/index.ts'
import { Device } from './device.ts'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

describe.skipIf(!havePostgres)('passkeys and voices of one’s own', () => {
  const { setup, until, closers } = service()

  test('a passkey signs in without a password or a code, and only as it should', async () => {
    const sent: Mail[] = [], { person, app, db, accounts } = await setup({ worker: false, options: { mail: async m => { sent.push(m) } } }), a = await person('ann@example.com'), b = await person('bob@example.com'), phone = new Device()
    const plain = async (path: string, body?: unknown) => { const r = await app.request(`https://app.test/api/v1${path}`, { method: 'POST', headers: { host: 'app.test' }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json() as any, cookie: r.headers.get('set-cookie')?.split(';')[0] ?? '' } }, ask = async () => (await plain('/session/passkey/question')).json
    expect((await a.call('POST', '/account/passkeys/question', { password: 'not my password' })).status).toBe(403)
    const q = await a.call('POST', '/account/passkeys/question', { password: PASSWORD }); expect(q.json).toMatchObject({ rp: { id: 'app.test' }, user: { name: 'ann@example.com' }, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })
    const made = phone.create(q.json); expect((await b.call('POST', '/account/passkeys', { name: 'Stolen', response: made })).status).toBe(400); expect((await a.call('POST', '/account/passkeys', { name: 'Fake', response: phone.create(q.json, { origin: 'https://evil.test' }) })).status).toBe(400)
    const added = await a.call('POST', '/account/passkeys', { name: 'Phone', response: phone.create((await a.call('POST', '/account/passkeys/question', { password: PASSWORD })).json) }); expect(added.status, JSON.stringify(added.json)).toBe(201); expect(added.json).toMatchObject([{ name: 'Phone', usedAt: null }]); await until(() => sent.some(m => m.to === 'ann@example.com' && m.subject.includes('passkey was added')))
    // Even with two-step sign-in on, the passkey is enough, and it opens what admins need two steps for.
    await accounts.setAdmin('ann@example.com', true); expect((await a.call('GET', '/admin')).status).toBe(403)
    const good = phone.get(await ask()), inside = await plain('/session/passkey', good); expect(inside.status, JSON.stringify(inside.json)).toBe(200)
    const as = (cookie: string, path: string) => app.request(`https://app.test/api/v1${path}`, { headers: { host: 'app.test', cookie } }); expect(await (await as(inside.cookie, '/account')).json()).toMatchObject({ email: 'ann@example.com' }); expect((await as(inside.cookie, '/admin')).status).toBe(200); expect((await a.call('GET', '/admin')).status).toBe(403)
    // The same answer again, another site, no fingerprint, someone else's name, an old count, a made-up question and an unknown key.
    expect((await plain('/session/passkey', good)).status).toBe(400)
    for (const bad of [phone.get(await ask(), { origin: 'https://app.test.evil.com' }), phone.get(await ask(), { site: 'evil.test' }), phone.get(await ask(), { checked: false }), phone.get(await ask(), { user: Buffer.from(b.id).toString('base64url') }), phone.get({ challenge: 'AAAA' })]) expect((await plain('/session/passkey', bad)).status).toBe(400)
    phone.count = 0; expect((await plain('/session/passkey', phone.get(await ask()))).status).toBe(400); phone.count = 50; expect((await plain('/session/passkey', new Device().get(await ask()))).status).toBe(401)
    await db.pool.query("UPDATE challenges SET expires_at = now() - interval '1 second'"); const late = await ask(); await db.pool.query("UPDATE challenges SET expires_at = now() - interval '1 second'"); expect((await plain('/session/passkey', phone.get(late))).status).toBe(400)
    // Others cannot see or remove it, an access key cannot add one, and a locked account stays locked.
    const id = added.json[0].id; expect((await b.call('GET', '/account/passkeys')).json).toEqual([]); expect((await b.call('DELETE', `/account/passkeys/${id}`)).status).toBe(404)
    const key = (await a.call('POST', '/account/tokens', { name: 'k', password: PASSWORD })).json.token; expect((await app.request('https://app.test/api/v1/account/passkeys/question', { method: 'POST', headers: { host: 'app.test', authorization: `Bearer ${key}` }, body: JSON.stringify({ password: PASSWORD }) })).status).toBe(403)
    await accounts.disable('ann@example.com', true); expect((await plain('/session/passkey', phone.get(await ask()))).status).toBe(401); await accounts.disable('ann@example.com', false); expect((await plain('/session/passkey', phone.get(await ask()))).status).toBe(200)
    // A password reset takes every passkey away.
    expect((await plain('/account/reset', { link: await accounts.resetLink('ann@example.com'), password: 'another long password' })).status).toBe(200); expect((await plain('/session/passkey', phone.get(await ask()))).status).toBe(401)
  }, 30_000)

  async function voices() {
    const asked: { key: string | undefined; body: { input: string; voice: string; model: string } }[] = [], state = { status: 200, slow: 0 }, server = createServer((q, r) => { let body = ''; q.on('data', d => { body += d }); q.on('end', () => { asked.push({ key: q.headers.authorization, body: JSON.parse(body) }); setTimeout(() => { if (state.status !== 200) { r.writeHead(state.status).end(body); return } r.end(encodeWav(new Float32Array(16000).fill(0.2), 16000)) }, state.slow) }) })
    await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); closers.push(async () => { server.closeAllConnections(); server.close() })
    const config = { id: 'custom-mine', name: 'Mine', baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, model: 'm1', voices: ['sol', 'luna'], monthlyCharacterLimit: 100, apiKey: 'sk-very-secret', consent: true }
    return { asked, state, config }
  }
  test('a person’s own voice is asked with their key, up to their limit, without using their hours', async () => {
    const { person, db, ledger, made, until: _ } = { ...await setup(), until }, { asked, state, config } = await voices(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), at = (n: number, voice = 'sol') => `/documents/${id}/sentences/${n}/audio?provider=custom-mine&voice=${voice}`
    expect((await a.call('POST', '/providers', { ...config, consent: false })).status).toBe(422); state.status = 401; const wrong = await a.call('POST', '/providers', config); expect(wrong.status).toBe(422); expect(wrong.json.error.message).toBe('Mine rejected the API key. Nothing was saved.'); expect((await a.call('GET', '/settings')).json.remoteProviders).toEqual([])
    state.status = 200; const added = await a.call('POST', '/providers', config); expect(added.status, JSON.stringify(added.json)).toBe(201); expect(asked.at(-1)).toMatchObject({ key: 'Bearer sk-very-secret', body: { input: 'Hello.', voice: 'sol', model: 'm1' } })
    // The key is never given back, and is sealed where it is kept.
    for (const p of ['/settings', '/status', '/voices']) expect(JSON.stringify((await a.call('GET', p)).json), p).not.toContain('sk-very'); expect(JSON.stringify((await db.as(a.id, q => q.query('SELECT * FROM services'))).rows)).not.toContain('sk-very'); expect((await db.pool.query('SELECT * FROM services')).rows).toEqual([]); expect((await db.as(b.id, q => q.query('SELECT * FROM services'))).rows).toEqual([])
    expect((await a.call('GET', '/voices')).json[1]).toMatchObject({ provider: { id: 'custom-mine' }, voices: [{ id: 'sol' }, { id: 'luna' }] }); expect((await b.call('GET', at(1).replace(id, await b.add()))).status).toBe(422)
    const chosen = await a.call('PATCH', '/settings', { provider: 'custom-mine', voice: 'sol' }); expect(chosen.json).toMatchObject({ provider: 'custom-mine', voice: 'sol' }); const before = asked.length
    expect((await a.call('GET', at(1))).status).toBe(200); expect((await a.call('GET', at(1))).headers.get('x-audre-cached')).toBe('true'); expect(asked.length - before).toBe(1); expect(made).toEqual([]); expect(await ledger.usedMs(a.id)).toBe(0); expect((await a.call('GET', at(1, 'nobody'))).status).toBe(422); expect((await a.call('GET', '/voices/sample?provider=custom-mine&voice=sol')).status).toBe(422)
    // A failure is told, not repeated, and the text that comes back in it is not.
    state.status = 500; const n = asked.length, failed = await a.call('GET', at(2)); expect(failed.status).toBe(502); expect(failed.json.error.message).toBe('Mine answered with an error (500).'); await new Promise(r => setTimeout(r, 400)); expect(asked.length - n).toBe(1); state.status = 200
    // Loose text only goes there when it is named.
    const said = await a.call('POST', '/audio/speech', { model: 'custom-mine', input: 'Hi there.', response_format: 'pcm' }); expect(said.status, JSON.stringify(said.json)).toBe(200); expect(said.bytes.length).toBeGreaterThan(30_000); expect(asked.at(-1)!.body.input).toBe('Hi there.'); const m = asked.length; expect((await a.call('POST', '/audio/speech', { input: 'Ours.' })).status).toBe(200); expect(asked.length).toBe(m)
    // An audiobook stops at the limit, and taking the service away and adding it again does not start over.
    const book = await a.add('# Long\n\n' + 'This is one more sentence of the book. '.repeat(1) + 'And here is another one that is longer than the rest of it.', 'long.md'), job = (await a.call('POST', `/documents/${book}/exports`, { provider: 'custom-mine', voice: 'sol', format: 'wav' })).json.id
    await until(async () => (await a.call('GET', '/exports')).json.find((e: any) => e.id === job).status === 'failed'); expect((await a.call('GET', '/exports')).json[0].error).toContain('monthly limit you set (100 characters)')
    expect((await a.call('GET', '/status')).json.providers[1].charactersThisMonth).toBeGreaterThan(50); expect((await a.call('DELETE', '/providers/custom-mine')).status).toBe(204); expect((await a.call('GET', '/settings')).json).toMatchObject({ provider: 'audre-cloud', voice: 'af_heart', remoteProviders: [] }); expect((await a.call('GET', at(1))).status).toBe(422)
    expect((await a.call('POST', '/providers', { ...config, monthlyCharacterLimit: 20 })).status).toBe(402)
  }, 30_000)

  test('a slow service holds up only its owner, and an address may not be private, plain or our own', async () => {
    const { person, services } = await setup(), { state, config } = await voices(), a = await person('ann@example.com'), b = await person('bob@example.com'), slow = await a.add(), own = await b.add(); expect((await a.call('POST', '/providers', { ...config, monthlyCharacterLimit: 5000 })).status).toBe(201)
    state.slow = 1500; const waiting = [1, 2].map(n => a.call('GET', `/documents/${slow}/sentences/${n}/audio?provider=custom-mine&voice=sol`)); await new Promise(r => setTimeout(r, 200)); const started = Date.now(); expect((await b.call('GET', `/documents/${own}/sentences/1/audio?provider=audre-cloud&voice=audre`)).status).toBe(200); expect(Date.now() - started).toBeLessThan(1000); expect((await Promise.all(waiting)).map(r => r.status)).toEqual([200, 200])
    const { Services } = await import('../src/index.ts'), strict = new Services((services as any).db, (services as any).seal), base = { ...config, consentedAt: new Date().toISOString() }
    for (const [baseUrl, code] of [['http://example.com/v1', 'https_only'], ['https://app.test/api/v1', 'own_address']] as const) await expect(strict.add(a.id, { ...base, baseUrl }, 'k', 'app.test')).rejects.toMatchObject({ code })
  }, 30_000)

  test('questions about a book use the person’s own service, and only their own books', async () => {
    const asked: { key: string | undefined; body: any }[] = [], ai = createServer((q, r) => { let b = ''; q.on('data', d => { b += d }); q.on('end', () => { asked.push({ key: q.headers.authorization, body: JSON.parse(b) }); r.end(JSON.stringify({ choices: [{ message: { content: 'Nine [1].' }, finish_reason: 'stop' }] })) }) })
    await new Promise<void>(r => ai.listen(0, '127.0.0.1', r)); closers.push(async () => { ai.closeAllConnections(); ai.close() })
    const { person, db, figures, services } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), config = { name: 'Mine', baseUrl: `http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`, model: 'm', apiKey: 'sk-very-secret', monthlyCharacterLimit: 5000, consent: true }
    expect((await a.call('POST', `/documents/${id}/questions`, { question: 'How many?' })).json.error.code).toBe('no_assistant'); expect((await a.call('PUT', '/assistant', config)).status).toBe(200)
    const r = await a.call('POST', `/documents/${id}/questions`, { question: 'How many came home?' }); expect(r.json).toMatchObject({ answer: 'Nine [1].', passages: [{ n: 1 }] }); expect(asked.at(-1)!.key).toBe('Bearer sk-very-secret')
    // It is not a voice, survives a change of settings, and belongs to one account.
    expect((await a.call('PATCH', '/settings', { skipUrls: false })).json).toMatchObject({ assistant: { name: 'Mine' }, remoteProviders: [] }); expect((await a.call('GET', '/voices')).json).toHaveLength(1); for (const p of ['/settings', '/status']) expect(Buffer.from((await a.call('GET', p)).bytes).toString()).not.toContain('sk-very')
    expect((await db.as(a.id, q => q.query('SELECT key FROM services'))).rows[0].key).not.toContain('sk-very'); expect((await db.pool.query('SELECT settings::text FROM accounts')).rows.map(x => x.settings).join()).not.toContain('127.0.0.1')
    const n = asked.length; expect((await b.call('PUT', '/assistant', { ...config, apiKey: 'bob' })).status).toBe(200); expect((await b.call('POST', `/documents/${id}/questions`, { question: 'How many?' })).status).toBe(404); expect((await b.call('GET', '/settings')).json.assistant.name).toBe('Mine'); expect(asked.length - n).toBe(1)
    let last = r; for (let i = 0; i < 6 && last.status === 200; i++) last = await a.call('POST', `/documents/${id}/questions`, { question: 'And now?' }); expect(last.status).toBe(402)
    await figures.save(); expect((await db.pool.query("SELECT n::int FROM daily WHERE name = 'question'")).rows[0].n).toBeGreaterThan(1)
    const { Services } = await import('../src/index.ts'), strict = new Services((services as any).db, (services as any).seal), base = { ...config, consentedAt: new Date().toISOString() }; for (const [baseUrl, code] of [['http://example.com/v1', 'https_only'], ['https://app.test/api/v1', 'own_address'], ['https://127.0.0.1/v1', 'cannot_connect']] as const) await expect(strict.connect(b.id, { ...base, baseUrl }, 'k', 'app.test')).rejects.toMatchObject({ code })
    expect((await a.call('DELETE', '/assistant')).status).toBe(204); expect((await a.call('GET', '/settings')).json.assistant).toBeNull(); expect((await b.call('GET', '/settings')).json.assistant).not.toBeNull()
  }, 30_000)
})

// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { havePostgres } from './postgres.ts'
import { PASSWORD, service } from './service.ts'

describe.skipIf(!havePostgres)('an assistant with a key of its own', () => {
  const { setup } = service()
  async function connected() {
    const s = await setup(), ann = await s.person('ann@example.com'), id = await ann.add(), { token } = (await ann.call('POST', '/account/tokens', { name: 'Claude', password: PASSWORD, reading: true })).json as { token: string }
    const ask = async (message: unknown, key = token, extra: Record<string, string> = {}, method = 'POST') => { const r = await s.app.request('https://app.test/api/v1/mcp', { method, headers: { host: 'app.test', authorization: `Bearer ${key}`, ...extra }, ...(method === 'POST' ? { body: JSON.stringify(message) } : {}) }), text = await r.text(); return { status: r.status, json: text ? JSON.parse(text) : undefined } }
    const tool = async (name: string, args: object = {}) => { const r = (await ask({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })).json.result; return { error: !!r.isError, text: r.content[0].text as string } }
    return { ...s, ann, id, token, ask, tool }
  }

  test('reads the books of its own person, and only those', async () => {
    const { ann, id, ask, tool, person } = await connected(), ben = await person('ben@example.com'), other = await ben.add('# Secret\n\nBen was here.\n')
    expect((await ask({ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2025-11-25' } })).json).toMatchObject({ id: 0, result: { protocolVersion: '2025-11-25' } }); expect((await ask({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    await ann.call('POST', `/documents/${id}/annotations`, { kind: 'highlight', sentence: 1, endSentence: 1, note: 'nine' })
    expect(JSON.parse((await tool('list_books')).text).map((b: { id: string }) => b.id)).toEqual([id]); expect((await tool('read_passage', { book: id, count: 3 })).text).toContain('Nine came home.'); expect((await tool('search_books', { words: 'LAMP' })).text).toContain('The lamp was lit.'); expect((await tool('list_notes', { book: id })).text).toContain('nine')
    for (const book of [other, 'nope', "' OR 1=1", crypto.randomUUID()]) for (const name of ['read_passage', 'get_contents', 'list_notes', 'estimate_narration']) expect(await tool(name, { book })).toEqual({ error: true, text: 'No book has that id. Use list_books to see the ids.' }); expect((await tool('search_books', { words: 'Ben' })).text).toBe('{"found":[],"more":false}')
  })
  test('can change nothing and open nothing else', async () => {
    const { app, token, ask, tool, ann, id } = await connected(), names = (await ask({ jsonrpc: '2.0', id: 1, method: 'tools/list' })).json.result.tools.map((t: { name: string }) => t.name)
    expect(names).toEqual(['list_books', 'get_contents', 'read_passage', 'search_books', 'list_notes', 'estimate_narration']); for (const [n, a] of [['add_text', { title: 'x', text: 'x' }], ['add_web_page', { url: 'https://a.example/' }], ['add_note', { book: id, sentence: 0 }]] as const) expect((await tool(n, a)).error).toBe(true)
    for (const [method, path] of [['GET', '/documents'], ['GET', '/account'], ['GET', '/backup'], ['GET', `/documents/${id}/file`], ['DELETE', `/documents/${id}`], ['POST', '/account/tokens'], ['GET', '/sync'], ['GET', '/admin']] as const) for (const headers of [{ authorization: `Bearer ${token}` }, { cookie: ann.cookie().replace(/=.*/, `=${token}`) }] as Record<string, string>[]) expect((await app.request(`https://app.test/api/v1${path}`, { method, headers: { host: 'app.test', ...headers }, ...(method === 'POST' ? { body: '{}' } : {}) })).status, path).toBe(401)
    expect((await (await app.request('https://app.test/api/v1/session', { headers: { host: 'app.test', authorization: `Bearer ${token}` } })).json() as { signedIn: boolean }).signedIn).toBe(false)
  })
  test('needs its own kind of key, which ends when the person says so', async () => {
    const { ann, ask, token, app } = await connected(), hello = { jsonrpc: '2.0', id: 1, method: 'ping' }, full = (await ann.call('POST', '/account/tokens', { name: 'script', password: PASSWORD })).json.token as string
    expect((await ask(hello, full)).status).toBe(401); expect((await ask(hello, 'guess')).status).toBe(401); expect((await app.request('https://app.test/api/v1/mcp', { method: 'POST', headers: { host: 'app.test', cookie: ann.cookie() }, body: JSON.stringify(hello) })).status).toBe(401)
    expect((await ask(hello, token, { origin: 'https://evil.example' })).status).toBe(403); expect((await ask(null, token, {}, 'GET')).status).toBe(405); for (const bad of [[hello], 'x', { id: 1 }, { jsonrpc: '2.0', id: {}, method: 'ping' }]) expect((await ask(bad)).status).toBe(422)
    expect((await ask(hello)).json).toEqual({ jsonrpc: '2.0', id: 1, result: {} }); const { sessions } = (await ann.call('GET', '/account')).json, mine = sessions.find((s: { reading: boolean }) => s.reading); expect(mine.name).toBe('Claude'); await ann.call('DELETE', `/account/sessions/${mine.id}`); expect((await ask(hello)).status).toBe(401)
  })
})

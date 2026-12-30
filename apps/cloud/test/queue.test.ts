// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test } from 'vitest'
import { Library, restoreBackup, writeBackup } from '@audre/library'
import { createApp } from '@audre/server'
import { havePostgres } from './postgres.ts'
import { BOOK, PASSWORD, service } from './service.ts'

const V = 'provider=audre-cloud&voice=audre'
describe.skipIf(!havePostgres)('work, limits and moving a library, on a real PostgreSQL', () => {
  const { setup, folder, until, closers } = service()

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
    expect((await b.call('POST', '/restore', new Uint8Array(readFileSync(out)))).json).toEqual({ added: 1, skipped: 0 }); expect((await b.call('POST', '/restore', new Uint8Array(readFileSync(out)))).json).toEqual({ added: 0, skipped: 1 })
    const [moved] = (await b.call('GET', '/documents')).json; expect(moved).toMatchObject({ title: 'Harbor', position: 2, tags: ['sea'] }); expect((await b.call('GET', `/documents/${moved.id}`)).json.annotations).toMatchObject([{ note: 'mine', sentence: 1 }])
    expect((await b.call('POST', '/restore', new Uint8Array([1, 2, 3]))).json.error.code).toBe('bad_backup')
  }, 30_000)

  test('a restored book may claim to come from the web, and from nowhere else', async () => {
    const { person } = await setup(), b = await person('bob@example.com'), dir = mkdtempSync(join(tmpdir(), 'audre-from-')), local = createApp({ dataDir: join(dir, 'lib') }), path = join(dir, 'b.zip')
    for (const [name, url] of [['one', 'https://example.com/a'], ['two', 'javascript:alert(1)']] as const) { const r = await local.app.request(`http://localhost:4747/api/v1/documents?name=${name}.txt`, { method: 'POST', headers: { host: 'localhost:4747' }, body: `Book ${name} is here.` }); local.library.db.prepare('UPDATE documents SET source_url = ? WHERE id = ?').run(url, (await r.json() as any).document.id) }
    await writeBackup(local.library, path); await local.close(); expect((await b.call('POST', '/restore', new Uint8Array(readFileSync(path)))).json).toEqual({ added: 2, skipped: 0 })
    expect(((await b.call('GET', '/documents')).json as { sourceUrl: string | null }[]).map(d => d.sourceUrl).toSorted()).toEqual(['https://example.com/a', null])
  }, 30_000)

  test('a blocked book is out of reach everywhere until it is allowed again', async () => {
    const { person, store, db, accounts, files } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), kept = await a.add('Another book. It stays.', 'other.md'), theirs = await b.add(), text = new TextEncoder().encode(BOOK)
    await a.call('PUT', `/documents/${id}/position`, { sentence: 2 }); await a.call('POST', `/documents/${id}/annotations`, { kind: 'highlight', sentence: 1, endSentence: 1, note: 'mine' }); await a.call('GET', `/documents/${id}/sentences/1/audio?${V}`)
    const job = (await a.call('POST', `/documents/${id}/exports`, { provider: 'audre-cloud', voice: 'audre', format: 'm4b' })).json.id, whole = await a.call('GET', '/backup')
    for (let i = 0; (await a.call('GET', '/exports')).json[0].status !== 'done' && i < 200; i++) await new Promise(r => setTimeout(r, 50)); expect((await a.call('GET', `/exports/${job}/file`)).status).toBe(200)
    expect(await store.block(b.id, id, true)).toBe(false); expect(await store.block(a.id, 'x', true)).toBe(false); expect(await store.block(a.id, id, true)).toBe(true); expect(await store.block(a.id, id, true)).toBe(false)
    for (const [method, path, body] of [['GET', ''], ['GET', '/original'], ['GET', '/cover'], ['GET', '/assets/x.png'], ['GET', `/sentences/1/audio?${V}`], ['PATCH', '', { title: 'x' }], ['DELETE', ''], ['POST', '/reread', {}], ['PUT', '/position', { sentence: 0 }], ['POST', '/annotations', { kind: 'bookmark', sentence: 0, endSentence: 0, note: '' }], ['POST', '/exports', { provider: 'audre-cloud', voice: 'audre', format: 'm4b' }]] as [string, string, unknown?][])
      expect([method, path, (await a.call(method, `/documents/${id}${path}`, body)).status]).toEqual([method, path, 404])
    expect((await a.call('GET', `/exports/${job}/file`)).status).toBe(404); expect((await a.call('GET', `/backup?book=${id}`)).status).toBe(404)
    expect((await a.call('GET', '/documents')).json.map((d: any) => d.id)).toEqual([kept]); expect((await a.call('GET', '/sync')).json.books).toHaveLength(1); expect((await a.call('GET', '/search?q=boats')).json.results).toEqual([])
    // Adding it again does not get around it, and one blocked book does not hold up a whole restore.
    expect((await a.call('POST', '/documents?name=again.md', text)).json.error.code).toBe('blocked'); await a.call('DELETE', `/documents/${kept}`); expect((await a.call('POST', '/restore', whole.bytes)).json).toEqual({ added: 1, skipped: 1 })
    expect((await a.call('GET', '/account')).json.blocked).toMatchObject([{ id }]); expect((await b.call('GET', '/account')).json.blocked).toEqual([]); expect((await b.call('GET', `/documents/${theirs}`)).status).toBe(200)
    expect(await store.block(a.id, id, false)).toBe(true); const back = (await a.call('GET', `/documents/${id}`)).json; expect(back.summary.position).toBe(2); expect(back.annotations).toMatchObject([{ note: 'mine' }])
    // Deleting the account takes a blocked book with it.
    await store.block(a.id, id, true); await accounts.remove(a.id); await store.sweep(); expect(folder(files, a.id)).toBe(0); expect((await db.as(a.id, async q => { await q.query("SELECT set_config('audre.blocked', 'on', true)"); return q.query('SELECT 1 FROM documents') })).rowCount).toBe(0)
  }, 40_000)

  test('speech is dropped sooner when the disk is filling up', async () => {
    const { person, db, store } = await setup(), a = await person('ann@example.com'), id = await a.add(), left = async (free: number, days: number) => {
      await a.call('GET', `/documents/${id}/sentences/1/audio?${V}`); store.objects.room = async () => ({ free, all: 100 })
      await db.as(a.id, q => q.query('UPDATE audio SET used_at = now() - make_interval(days => $1)', [days])); await store.sweep(); return db.as(a.id, async q => (await q.query('SELECT 1 FROM audio')).rowCount)
    }
    expect([await left(50, 29), await left(50, 31), await left(15, 6), await left(15, 8), await left(5, 0), await left(5, 2)]).toEqual([1, 0, 1, 0, 1, 0])
  }, 30_000)

  test('a book that was read badly is read again, from the same upload or from the file we kept', async () => {
    const { person, store, db } = await setup(), a = await person('ann@example.com'), b = await person('bob@example.com'), id = await a.add(), good = (await a.call('GET', `/documents/${id}`)).json.document
    const spoil = async () => {
      const bad = structuredClone(good); bad.revision = 'f'.repeat(64); for (const s of bad.sections) for (const k of s.blocks) k.text = k.text.replace(/[a-z]/g, 'x')
      await store.objects.put(`${store.folder(a.id, id)}text`, Buffer.from(JSON.stringify(bad))); await db.as(a.id, q => q.query('UPDATE documents SET revision = $2, reading = 1 WHERE id = $1', [id, bad.revision]))
    }
    await a.call('PATCH', `/documents/${id}`, { title: 'Mine' }); await a.call('PUT', `/documents/${id}/position`, { sentence: 2 }); const room = await store.storage(a.id)
    await spoil(); expect((await b.call('POST', `/documents/${id}/reread`, {})).status).toBe(404); const same = await a.call('POST', '/documents?name=harbor.md', new TextEncoder().encode(BOOK)); expect(same.status).toBe(200); expect(same.json).toMatchObject({ existing: true, updated: true, document: { id, title: 'Mine', position: 2, revision: good.revision } })
    expect((await a.call('GET', `/documents/${id}`)).json.document.sections).toEqual(good.sections); expect((await a.call('GET', '/documents')).json[0].older).toBe(false); await spoil(); expect((await a.call('GET', '/documents')).json[0].older).toBe(true)
    const r = await a.call('POST', `/documents/${id}/reread`, {}); expect(r.status, JSON.stringify(r.json)).toBe(200); expect(r.json).toMatchObject({ updated: true, document: { id, title: 'Mine' } }); expect((await a.call('GET', `/documents/${id}`)).json.document.sections).toEqual(good.sections)
    expect((await a.call('GET', '/documents')).json[0].older).toBe(false); expect((await a.call('POST', `/documents/${id}/reread`, {})).json.updated).toBe(false); expect(await store.storage(a.id)).toBe(room)
    // One that came from an address, such as a free book from our website, has its file here too.
    await db.as(a.id, q => q.query("UPDATE documents SET source_url = 'https://a.example/harbor.md' WHERE id = $1", [id])); await spoil(); expect((await a.call('GET', '/documents')).json[0].older).toBe(true); expect((await a.call('POST', `/documents/${id}/reread`, {})).json.updated).toBe(true)
    const pasted = (await a.call('POST', '/documents/text', { text: 'A line.' })).json.document.id; expect((await a.call('POST', `/documents/${pasted}/reread`, {})).status).toBe(409)
  }, 30_000)
})

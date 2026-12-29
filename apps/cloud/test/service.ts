// SPDX-License-Identifier: AGPL-3.0-only
/** The hosted service with its own database, files and worker, for one test file. */
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect } from 'vitest'
import type { SpeechProvider } from '@audre/tts-contract'
import { Accounts, createCloud, Database, Figures, FileStore, Hooks, Jobs, Ledger, Seal, Services, Store, Worker, type CloudOptions, type Limits } from '../src/index.ts'
import { startPostgres } from './postgres.ts'

export const PASSWORD = 'correct horse battery', BOOK = '# One\n\nThe boats left. Nine came home.\n\n# Two\n\nThe lamp was lit.\n'
export function service() {
  let server: Awaited<ReturnType<typeof startPostgres>>
  beforeAll(async () => { server = await startPostgres() }, 60_000); afterAll(() => server?.stop())
  const closers: (() => Promise<void>)[] = []
  afterEach(async () => { for (const c of closers.splice(0).reverse()) await c() })

  async function setup({ worker = true, allow = { hours: 1, storageGigabytes: 0.01 }, options = {}, scanPages }: { worker?: boolean; scanPages?: number; allow?: Limits; options?: Partial<CloudOptions> } = {}) {
    const db = new Database(await server.database(), 10); await db.migrate()
    const files = mkdtempSync(join(tmpdir(), 'audre-cloud-')), store = new Store(db, new FileStore(files)), jobs = new Jobs(db, 0.1), ledger = new Ledger(db), figures = new Figures(db, 50), seal = new Seal('x'.repeat(32)), accounts = new Accounts(db, seal), hooks = new Hooks(db, seal, { allow: () => true, plain: true }), services = new Services(db, seal, { allow: () => true, plain: true }), made: string[] = [], engineState = { fail: 0, slow: 0 }
    const engine: SpeechProvider = { info: { id: 'tone', name: 'Tone', local: true, timestamps: 'none', streaming: false, maxInputCharacters: 500, license: 't' }, engineVersion: () => 'e1', health: async () => ({ ready: true }), voices: async () => [],
      synthesize: async ({ text, signal }) => { if (engineState.slow) await new Promise(r => setTimeout(r, engineState.slow)); signal?.throwIfAborted(); if (engineState.fail-- > 0) throw new Error('engine trouble'); made.push(text); return { samples: new Float32Array(24000).fill(0.2), sampleRate: 24000, engine: 'e1', characters: text.length, generationMs: 1 } } }
    const startWorker = () => { const w = new Worker({ figures, store, jobs, ledger, engine, hooks, services, limits: async () => allow, sweepEvery: 200, ...(scanPages ? { scanPages } : {}) }); w.start(); return w }
    const running = worker ? startWorker() : undefined
    closers.push(async () => { await running?.close(); await jobs.close(); await db.close() })
    const app = createCloud({ figures, hooks, services, accounts, store, jobs, ledger, limits: async () => allow, engine: 'e1', origin: 'https://app.test', version: 't', source: 's', trustProxy: true, ...options })
    const person = async (email: string) => {
      const jar = new Map<string, string>(), cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
      const call = async (method: string, path: string, body?: unknown, extra: Record<string, string> = {}) => {
        const r = await app.request(`https://app.test/api/v1${path}`, { method, headers: { host: 'app.test', cookie: cookie(), 'x-forwarded-for': '9.9.9.9', ...extra }, ...(body === undefined ? {} : { body: body instanceof Uint8Array ? body as Uint8Array<ArrayBuffer> : JSON.stringify(body) }) })
        for (const set of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(set)!; if (v) jar.set(k!, v); else jar.delete(k!) }
        const bytes = new Uint8Array(await r.arrayBuffer()); let json: any; try { json = JSON.parse(Buffer.from(bytes).toString()) } catch { /* not JSON */ }
        return { status: r.status, headers: r.headers, bytes, json }
      }
      const invite = await accounts.invite(null, 1, 1), joined = await call('POST', '/account', { invite, email, password: PASSWORD }); expect(joined.status).toBe(201)
      const id = (await db.pool.query('SELECT id FROM accounts WHERE email = $1', [email])).rows[0].id as string
      return { id, call, invite, cookie, forget: () => jar.clear(), add: async (text = BOOK, name = 'harbor.md') => { const r = await call('POST', `/documents?name=${name}`, new TextEncoder().encode(text)); expect(r.status, JSON.stringify(r.json)).toBe(201); return r.json.document.id as string } }
    }
    return { figures, services: { db, seal }, db, files, store, jobs, ledger, accounts, app, person, made, engineState, startWorker, allow }
  }
  const folder = (files: string, account: string) => existsSync(join(files, 'a', account)) ? readdirSync(join(files, 'a', account), { recursive: true, withFileTypes: true }).filter(f => f.isFile()).length : 0
  const until = async (check: () => Promise<boolean> | boolean) => { for (let i = 0; i < 100; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 50)) } throw new Error('It did not happen in time.') }
  return { setup, folder, until, closers, boss: () => server.boss }
}

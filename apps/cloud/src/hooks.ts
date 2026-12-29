// SPDX-License-Identifier: AGPL-3.0-only
/** Tells a person's own server when an audiobook is ready. Messages carry numbers, never titles or text, and are signed the way standardwebhooks.com describes. */
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { ImportError, postPublic } from '@audre/ingest'
import { CloudError } from './accounts.ts'
import type { Database } from './db.ts'
import type { Job } from './jobs.ts'
import type { Seal } from './two-step.ts'

export interface Hook { id: string; url: string; createdAt: string; lastStatus: number | null; lastAt: string | null }
const MOST = 5, shown = (r: any): Hook => ({ id: r.id, url: r.url, createdAt: r.created_at.toISOString(), lastStatus: r.last_status, lastAt: r.last_at?.toISOString() ?? null })
export const sign = (secret: Uint8Array, id: string, seconds: number, body: string) => `v1,${createHmac('sha256', secret).update(`${id}.${seconds}.${body}`).digest('base64')}`

export class Hooks {
  readonly #db: Database; readonly #seal: Seal; readonly #reach: { allow?: (address: string) => boolean; plain?: boolean }
  constructor(db: Database, seal: Seal, /** For tests. */ reach: { allow?: (address: string) => boolean; plain?: boolean } = {}) { this.#db = db; this.#seal = seal; this.#reach = reach }
  list(account: string): Promise<Hook[]> { return this.#db.as(account, async q => (await q.query('SELECT * FROM hooks ORDER BY created_at')).rows.map(shown)) }
  /** The secret is given once. It is kept sealed, because it is needed for every message. */
  async add(account: string, url: string): Promise<Hook & { secret: string }> {
    if (new URL(url).protocol !== 'https:' && !this.#reach.plain) throw new CloudError(422, 'https_only', 'Use an address that starts with https://.')
    const id = randomUUID(), secret = randomBytes(32)
    return this.#db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 6))', [account])
      if (Number((await q.query('SELECT count(*) AS n FROM hooks')).rows[0].n) >= MOST) throw new CloudError(409, 'too_many', `You can have ${MOST} addresses. Remove one first.`)
      const { rows: [r] } = await q.query('INSERT INTO hooks (account_id, id, url, secret) VALUES ($1,$2,$3,$4) RETURNING *', [account, id, url, this.#seal.close(secret, `hook ${id}`)])
      return { ...shown(r), secret: `whsec_${secret.toString('base64')}` }
    })
  }
  async remove(account: string, id: string): Promise<boolean> { return UUID.test(id) && !!(await this.#db.as(account, q => q.query('DELETE FROM hooks WHERE id = $1', [id]))).rowCount }
  async has(account: string, id: string): Promise<boolean> { return UUID.test(id) && !!(await this.#db.as(account, q => q.query('SELECT 1 FROM hooks WHERE id = $1', [id]))).rowCount }
  /** Sends one message. The job's number is the message's number, so a repeat can be recognized. */
  async deliver(job: Job): Promise<void> {
    const { hook, event, data } = job.input as { hook: string; event: string; data: object }, { rows: [h] } = await this.#db.as(job.accountId, q => q.query('SELECT * FROM hooks WHERE id = $1', [hook])); if (!h) return
    const body = JSON.stringify({ type: event, timestamp: job.createdAt, data }), at = Math.floor(Date.now() / 1000)
    const status = (await postPublic(h.url, body, { 'webhook-id': job.id, 'webhook-timestamp': String(at), 'webhook-signature': sign(this.#seal.open(h.secret, `hook ${hook}`), job.id, at, body) }, this.#reach).catch(e => { if (e instanceof ImportError) return { status: 0 }; throw e })).status
    await this.#db.as(job.accountId, q => q.query('UPDATE hooks SET last_status = $2, last_at = now() WHERE id = $1', [hook, status]))
    if (status < 200 || status > 299) throw new NotTaken()
  }
}
/** Expected now and then, so it is tried again without a word in the log. */
export class NotTaken extends Error {}
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

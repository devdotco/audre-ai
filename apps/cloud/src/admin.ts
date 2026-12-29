// SPDX-License-Identifier: AGPL-3.0-only
/** What the people who run the service can see and do. Addresses, limits and totals, never what anyone reads. */
import { CloudError, type Accounts } from './accounts.ts'
import type { Database } from './db.ts'
import type { Jobs } from './jobs.ts'
import type { Figures } from './figures.ts'
import type { Allowances } from './limits.ts'
import type { ObjectStore } from './objects.ts'
import { month } from './store.ts'

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
export interface AdminAccount { id: string; email: string; createdAt: string; lastSeen: string | null; disabled: boolean; admin: boolean; twoStep: boolean; hours: number; storageGigabytes: number; usedHours: number }
interface More { figures?: Figures | undefined; objects?: ObjectStore; billing?: Allowances | undefined }
export type AdminAction = 'invited' | 'locked' | 'unlocked' | 'limits' | 'reset'

export class Admin {
  readonly #db: Database; readonly #jobs: Jobs; readonly #accounts: Accounts; readonly #more: More
  constructor(db: Database, jobs: Jobs, accounts: Accounts, more: More = {}) { this.#db = db; this.#jobs = jobs; this.#accounts = accounts; this.#more = more }

  async stats() {
    const { rows: [people] } = await this.#db.pool.query("SELECT count(*)::int AS accounts, count(*) FILTER (WHERE EXISTS (SELECT 1 FROM sessions s WHERE s.account_id = a.id AND s.used_at > now() - interval '7 days'))::int AS \"signedInThisWeek\" FROM accounts a")
    const speech = await this.#db.system(async q => (await q.query("SELECT coalesce(sum(ms), 0)::float / 3600000 AS hours, coalesce(sum(characters), 0)::int AS characters FROM ledger WHERE month = $1 AND state = 'used'", [month()])).rows[0]), failed = await this.#db.system(async q => (await q.query("SELECT kind, count(*)::int AS failed FROM jobs WHERE status = 'failed' GROUP BY kind")).rows)
    const { figures, objects, billing } = this.#more, [last30, room, plans] = await Promise.all([figures?.last30(), objects?.room?.().catch(() => undefined), billing?.sells ? billing.summary().catch(() => undefined) : undefined])
    return { last30: last30 ?? null, room: room ?? null, sells: !!billing?.sells, plans: plans ?? null, ...people as { accounts: number; signedInThisWeek: number }, speechThisMonth: speech as { hours: number; characters: number }, waiting: await this.#jobs.waiting(), failed: failed as { kind: string; failed: number }[], filesToDelete: (await this.#db.pool.query('SELECT count(*)::int AS n FROM deletions WHERE created_at <= now()')).rows[0].n as number }
  }
  async find(query: string, most = 50): Promise<{ accounts: AdminAccount[]; total: number }> {
    const rows = (await this.#db.pool.query(`SELECT a.id, a.email, a.created_at, a.disabled, a.admin, a.totp IS NOT NULL AS two_step, a.hours, a.storage_gb, (SELECT max(used_at) FROM sessions s WHERE s.account_id = a.id) AS seen, count(*) OVER ()::int AS total FROM accounts a WHERE position($1 IN a.email) > 0 ORDER BY a.created_at DESC LIMIT $2`, [query.trim().toLowerCase(), most])).rows
    const used = new Map((await this.#db.system(async q => (await q.query('SELECT account_id, sum(ms)::float AS ms FROM ledger WHERE month = $1 AND account_id = ANY($2) GROUP BY account_id', [month(), rows.map(r => r.id)])).rows)).map(r => [r.account_id, r.ms / 3_600_000]))
    return { total: rows[0]?.total ?? 0, accounts: rows.map(r => ({ id: r.id, email: r.email, createdAt: r.created_at, lastSeen: r.seen, disabled: r.disabled, admin: r.admin, twoStep: r.two_step, hours: r.hours, storageGigabytes: r.storage_gb, usedHours: used.get(r.id) ?? 0 })) }
  }
  /** The address of an account an admin may change. Other admins are off limits, so one stolen admin account cannot lock the others out. */
  async #target(id: string): Promise<string> {
    const a = UUID.test(id) ? (await this.#db.pool.query('SELECT email, admin FROM accounts WHERE id = $1', [id])).rows[0] : undefined
    if (!a) throw new CloudError(404, 'not_found', 'That account was not found.'); if (a.admin) throw new CloudError(403, 'admin', 'An admin account can only be changed from the command line.')
    return a.email
  }
  async change(by: string, id: string, c: { disabled?: boolean | undefined; hours?: number | undefined; storageGigabytes?: number | undefined }): Promise<void> {
    const email = await this.#target(id)
    if (c.hours !== undefined || c.storageGigabytes !== undefined) { await this.#db.pool.query('UPDATE accounts SET hours = coalesce($2, hours), storage_gb = coalesce($3, storage_gb) WHERE id = $1 AND NOT admin', [id, c.hours ?? null, c.storageGigabytes ?? null]); await this.note(by, 'limits', id, [c.hours !== undefined && `${c.hours} h`, c.storageGigabytes !== undefined && `${c.storageGigabytes} GB`].filter(Boolean).join(', ')) }
    if (c.disabled !== undefined) { await this.#accounts.disable(email, c.disabled); await this.note(by, c.disabled ? 'locked' : 'unlocked', id) }
  }
  async reset(by: string, id: string): Promise<{ email: string; token: string }> { const email = await this.#target(id), token = await this.#accounts.resetLink(email); await this.note(by, 'reset', id); return { email, token } }
  /** Points at accounts instead of naming them, so deleting an account also takes its address out of here. */
  async note(by: string, action: AdminAction, target: string | null = null, detail = ''): Promise<void> { await this.#db.pool.query('INSERT INTO admin_log (admin_id, action, target_id, detail) VALUES ($1,$2,$3,$4)', [by, action, target, detail]) }
  async log(most = 50): Promise<{ at: string; admin: string | null; action: AdminAction; target: string | null; detail: string }[]> { return (await this.#db.pool.query('SELECT l.at, a.email AS admin, l.action, t.email AS target, l.detail FROM admin_log l LEFT JOIN accounts a ON a.id = l.admin_id LEFT JOIN accounts t ON t.id = l.target_id ORDER BY l.id DESC LIMIT $1', [most])).rows }
}

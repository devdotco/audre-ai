// SPDX-License-Identifier: AGPL-3.0-only
import { CloudError } from './accounts.ts'
import type { Database } from './db.ts'
import { messages, type Send } from './mail.ts'
import type { Limits } from './worker.ts'

export interface Plan { id: string; name: string; cents: number; hours: number; storageGigabytes: number }
export interface Subscription { plan: string | null; name?: string | null; cents?: number | null; seller?: string | null; hours: number; storageGigabytes: number; status: string; endsAt: string | null; renews: boolean }
const NOTHING: Subscription = { plan: null, hours: 0, storageGigabytes: 0, status: 'none', endsAt: null, renews: false }
export interface PlanTotals { plans: { name: string; people: number }[]; unpaid: number }
interface Notice { id: number; account: string; kind: 'started' | 'failed' | 'canceled' | 'ended' }

/** What each account may use: the larger of what the operator gave it and what its plan includes. Talks to the billing service, if there is one. */
export class Allowances {
  readonly #db: Database; readonly #billing: { url: string; token: string } | undefined
  readonly #known = new Map<string, Subscription & { at: number }>()
  constructor(db: Database, billing?: { url: string; token: string }) { this.#db = db; this.#billing = billing }
  get sells(): boolean { return !!this.#billing }
  async #ask<T>(method: string, path: string, body?: object, wait = 20_000): Promise<T> {
    if (!this.#billing) throw new CloudError(501, 'unavailable', 'There are no plans on this server.')
    const r = await fetch(`${this.#billing.url}/v1${path}`, { method, headers: { authorization: `Bearer ${this.#billing.token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(wait) }).catch(() => { throw new CloudError(503, 'billing', 'Billing is not available right now. Try again in a few minutes.') })
    if (r.status === 204) return undefined as T
    const answer = await r.json().catch(() => null) as { error?: { message: string } } | null
    if (!r.ok) throw r.status === 404 || r.status === 409 ? new CloudError(r.status, 'billing', answer?.error?.message ?? 'That is not possible.') : new CloudError(503, 'billing', r.status === 503 && answer?.error ? answer.error.message : 'Billing is not available right now. Try again in a few minutes.')
    return answer as T
  }
  #keep(account: string, s: Subscription) { if (this.#known.size > 10_000) this.#known.clear(); const next = { ...s, at: Date.now() }; this.#known.set(account, next); return next }
  async #plan(account: string, maxAge: number): Promise<Subscription> {
    const known = this.#known.get(account)
    if (!this.#billing) return NOTHING
    if (known && Date.now() - known.at < maxAge) return known
    try { return this.#keep(account, await this.#ask<Subscription>('GET', `/entitlements/${account}`, undefined, 3000)) }
    catch (e) {
      // A billing outage must not stop someone who paid. What we last heard counts for a day.
      if (known && Date.now() - known.at < 86_400_000) return known
      if (maxAge === 0) throw e
      return NOTHING
    }
  }
  of = async (account: string): Promise<Limits> => {
    const { rows: [a] } = await this.#db.pool.query('SELECT hours, storage_gb FROM accounts WHERE id = $1', [account]), plan = await this.#plan(account, 60_000)
    return { hours: Math.max(a?.hours ?? 0, plan.hours), storageGigabytes: Math.max(a?.storage_gb ?? 0, plan.storageGigabytes) }
  }
  /** Someone is about to delete an account on the strength of the answer. If billing cannot be asked, that has to wait. */
  paying = async (account: string): Promise<boolean> => this.#billing ? (await this.#ask<{ paying: boolean }>('POST', '/leave', { account })).paying : false
  plans = () => this.#ask<Plan[]>('GET', '/plans')
  #shown: { at: number; plans: Promise<Plan[]> } | undefined
  /** For anyone to see. Asked at most once a minute, however many people look. If billing is down, nothing is for sale. */
  shown = (): Promise<Plan[]> => {
    if (!this.#billing) return Promise.resolve([])
    if (!this.#shown || Date.now() - this.#shown.at > 60_000) this.#shown = { at: Date.now(), plans: this.plans().catch(() => []) }
    return this.#shown.plans
  }
  /** How many people have each plan. */
  summary = () => this.#ask<PlanTotals>('GET', '/summary', undefined, 3000)
  current = (account: string) => this.#plan(account, 0)
  /** Right after paying, Stripe knows before we do. */
  refresh = async (account: string): Promise<Subscription> => this.#keep(account, await this.#ask<Subscription>('POST', '/refresh', { account }))
  checkout = (account: string, email: string, plan: string) => this.#ask<{ url: string }>('POST', '/checkout', { account, email, plan })
  portal = (account: string) => this.#ask<{ url: string }>('POST', '/portal', { account })

  /** Tells people about their payments. A message that could not be sent stays in the list for next time. */
  async deliver(send: Send, origin: string): Promise<number> {
    const c = await this.#db.pool.connect(); let sent = 0
    try {
      // One server at a time, or people would hear twice.
      if (!(await c.query('SELECT pg_try_advisory_lock(7283002) AS mine')).rows[0].mine) return 0
      try {
        const notices = await this.#ask<Notice[]>('GET', '/notices'); if (!notices.length) return 0
        for (const n of notices) {
          const { rows: [a] } = await c.query('SELECT email FROM accounts WHERE id = $1', [n.account])
          if (a) {
            const s = await this.#ask<Subscription>('GET', `/entitlements/${n.account}`), until = s.endsAt && new Date(s.endsAt).toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
            const m = n.kind === 'started' ? s.name && s.cents != null && messages.started(s.name, `$${(s.cents / 100).toFixed(2)}`, origin, s.seller) : n.kind === 'failed' ? messages.failed(origin) : n.kind === 'canceled' ? messages.canceled(until, origin) : s.plan ? undefined : messages.ended(origin)
            if (m) { await send({ to: a.email, ...m }); sent++ }
          }
          await this.#ask('DELETE', `/notices/${n.id}`)
        }
      } finally { await c.query('SELECT pg_advisory_unlock(7283002)') }
    } finally { c.release() }
    return sent
  }
}

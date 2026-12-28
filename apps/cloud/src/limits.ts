// SPDX-License-Identifier: AGPL-3.0-only
import type { Limits } from './worker.ts'
import type { Database } from './db.ts'

/** The larger of what the operator gave an account and what its plan includes. */
export class Allowances {
  readonly #db: Database; readonly #billing: { url: string; token: string } | undefined
  readonly #known = new Map<string, { hours: number; storageGigabytes: number; paying: boolean; at: number }>()
  constructor(db: Database, billing?: { url: string; token: string }) { this.#db = db; this.#billing = billing }
  async #plan(account: string, maxAge: number) {
    const known = this.#known.get(account)
    if (!this.#billing) return { hours: 0, storageGigabytes: 0, paying: false, at: 0 }
    if (known && Date.now() - known.at < maxAge) return known
    try {
      const r = await fetch(`${this.#billing.url}/v1/entitlements/${account}`, { headers: { authorization: `Bearer ${this.#billing.token}` }, signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error(`Billing answered ${r.status}.`)
      const e = await r.json() as { hours: number; storageGigabytes: number; plan: string | null; renews: boolean }, next = { hours: e.hours, storageGigabytes: e.storageGigabytes, paying: !!e.plan && e.renews, at: Date.now() }
      if (this.#known.size > 10_000) this.#known.clear()
      this.#known.set(account, next); return next
    } catch (e) {
      // A billing outage must not stop someone who paid. What we last heard counts for a day.
      if (known && Date.now() - known.at < 86_400_000) return known
      if (maxAge === 0) throw e
      return { hours: 0, storageGigabytes: 0, paying: false, at: 0 }
    }
  }
  of = async (account: string): Promise<Limits> => {
    const { rows: [a] } = await this.#db.pool.query('SELECT hours, storage_gb FROM accounts WHERE id = $1', [account]), plan = await this.#plan(account, 60_000)
    return { hours: Math.max(a?.hours ?? 0, plan.hours), storageGigabytes: Math.max(a?.storage_gb ?? 0, plan.storageGigabytes) }
  }
  /** Asks again, because someone is about to delete an account on the strength of the answer. */
  paying = async (account: string): Promise<boolean> => (await this.#plan(account, 0)).paying
}

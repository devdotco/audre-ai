// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type Stripe from 'stripe'
import { z } from 'zod'
import { lookupKey, lookupKeys, planFor, PLANS } from './plans.ts'
import { BillingError, portal, TAG, type Config } from './stripe.ts'

export * from './plans.ts'
export * from './stripe.ts'

/** How long someone keeps their plan after a failed payment, while Stripe tries again. */
export const GRACE_DAYS = 7
export const EVENTS = ['customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'customer.subscription.paused', 'customer.subscription.resumed'] as const
/** Reread this much on every check, in case Stripe listed an event late. */
const OVERLAP = 3600, DAY = 86400
/** `name` and `cents` are what this person pays, also when the plan is no longer sold or costs others something else. `seller` is whose name Stripe's pages show. */
export interface Entitlement { plan: string | null; name: string | null; cents: number | null; hours: number; storageGigabytes: number; status: string; endsAt: string | null; renews: boolean; seller: string | null }

export class Billing {
  private db: DatabaseSync; private stripe: Stripe; private config: Config; private now: () => number
  constructor(stripe: Stripe, config: Config, now = () => Math.floor(Date.now() / 1000)) {
    this.stripe = stripe; this.config = config; this.now = now
    if (config.dataDir !== ':memory:') mkdirSync(config.dataDir, { recursive: true, mode: 0o700 })
    this.db = new DatabaseSync(config.dataDir === ':memory:' ? ':memory:' : join(config.dataDir, 'billing.db'))
    this.db.exec(`PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS customers (account TEXT PRIMARY KEY, customer TEXT NOT NULL UNIQUE);
      CREATE TABLE IF NOT EXISTS subscriptions (id TEXT PRIMARY KEY, account TEXT NOT NULL, plan TEXT, status TEXT NOT NULL, period_end INTEGER NOT NULL, renews INTEGER NOT NULL, past_due_since INTEGER, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS subscriptions_account ON subscriptions (account);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, kind TEXT NOT NULL, created INTEGER NOT NULL);`)
    if (!this.db.prepare("SELECT 1 FROM pragma_table_info('subscriptions') WHERE name = 'cents'").get()) this.db.exec('ALTER TABLE subscriptions ADD COLUMN cents INTEGER')
  }
  close(): void { this.db.close() }

  entitlement(account: string): Entitlement {
    const rows = this.db.prepare('SELECT * FROM subscriptions WHERE account = ? ORDER BY created DESC').all(account) as { plan: string | null; status: string; period_end: number; renews: number; past_due_since: number | null; cents: number | null }[]
    const good = rows.filter(r => r.status === 'active' || r.status === 'trialing' || (r.status === 'past_due' && this.now() < (r.past_due_since ?? 0) + GRACE_DAYS * DAY))
    // With two subscriptions, the larger plan counts.
    const best = good.map(row => ({ row, plan: PLANS.find(p => p.id === row.plan) })).filter(x => x.plan).sort((a, b) => b.plan!.hours - a.plan!.hours)[0]
    const seller = this.config.seller ?? null
    if (!best) return { plan: null, name: null, cents: null, hours: 0, storageGigabytes: 0, status: rows[0]?.status ?? 'none', endsAt: null, renews: false, seller }
    const { row, plan } = best
    return { plan: plan!.id, name: plan!.name, cents: row.cents ?? plan!.cents, hours: plan!.hours, storageGigabytes: plan!.storageGigabytes, status: row.status, endsAt: new Date(row.period_end * 1000).toISOString(), renews: !!row.renews, seller }
  }

  /** For the admin page. Totals only. */
  summary() {
    const all = (this.db.prepare('SELECT DISTINCT account FROM subscriptions').all() as { account: string }[]).map(r => this.entitlement(r.account)), on = all.filter(e => e.plan)
    return { plans: PLANS.map(p => ({ name: p.name, people: on.filter(e => e.plan === p.id).length })), unpaid: on.filter(e => e.status === 'past_due').length }
  }

  /** Plans whose price in Stripe is on and the same as ours. Empty until Stripe has been asked. */
  private matching = new Set<string>()
  /** Asks Stripe what the plans cost there. A plan that was turned off or differs is not offered anywhere, so nobody sees one price and pays another. */
  async checkPrices(): Promise<void> {
    const prices = (await this.stripe.prices.list({ lookup_keys: PLANS.map(p => lookupKey(p)), active: true, limit: 100 })).data
    const same = PLANS.filter(plan => prices.some(p => p.lookup_key === lookupKey(plan) && p.metadata.app === TAG.app && p.unit_amount === plan.cents && p.currency === 'usd' && p.recurring?.interval === 'month' && (p.recurring.interval_count ?? 1) === 1))
    for (const plan of PLANS) if (this.config.open && !same.includes(plan) && (this.matching.has(plan.id) || !this.checked)) console.error(`[billing] ${plan.name} is not on sale: its price in Stripe is missing, off or different.`)
    this.matching = new Set(same.map(p => p.id)); this.checked = true
  }
  private checked = false
  /** A small server can carry only so many people. Those who have a plan keep it. */
  full(): boolean { return this.config.places !== undefined && this.summary().plans.reduce((n, p) => n + p.people, 0) >= this.config.places }
  /** What can be bought today. Empty while checkout is closed, or all places are taken. */
  plans() { return this.config.open && !this.full() ? PLANS.filter(p => this.matching.has(p.id) && (p.approved || !this.config.live)).map(({ id, name, cents, hours, storageGigabytes }) => ({ id, name, cents, hours, storageGigabytes })) : [] }
  /** Reads one account from Stripe now. For someone who just paid and is looking at the page. */
  async refresh(account: string): Promise<Entitlement> {
    const row = this.db.prepare('SELECT customer FROM customers WHERE account = ?').get(account) as { customer: string } | undefined
    if (row) for await (const s of this.stripe.subscriptions.list({ customer: row.customer, status: 'all', limit: 100 })) this.save(s, true)
    return this.entitlement(account)
  }
  /** Things the hosted service should tell people. They stay until it says they were sent. */
  notices() { return this.db.prepare('SELECT id, account, kind FROM notices ORDER BY id LIMIT 100').all() as { id: number; account: string; kind: string }[] }
  told(id: number): void { this.db.prepare('DELETE FROM notices WHERE id = ?').run(id) }

  /** One change at a time for each account, so that two clicks at the same moment cannot open two checkouts. */
  private turns = new Map<string, Promise<unknown>>()
  private inTurn<T>(account: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.turns.get(account) ?? Promise.resolve()).catch(() => {}).then(work); this.turns.set(account, mine)
    void mine.catch(() => {}).finally(() => { if (this.turns.get(account) === mine) this.turns.delete(account) }); return mine
  }
  /** Asked before an account is deleted. Stripe answers, not our copy, which can be a minute old. Pages for paying that are still open are closed. True when something would go on charging. */
  leave(account: string): Promise<boolean> {
    return this.inTurn(account, async () => {
      const row = this.db.prepare('SELECT customer FROM customers WHERE account = ?').get(account) as { customer: string } | undefined; if (!row) return false
      for await (const s of this.stripe.checkout.sessions.list({ customer: row.customer, status: 'open', limit: 100 })) await this.stripe.checkout.sessions.expire(s.id)
      for await (const s of this.stripe.subscriptions.list({ customer: row.customer, status: 'all', limit: 100 })) {
        if (['canceled', 'incomplete_expired'].includes(s.status) || (s.status === 'active' && (s.cancel_at_period_end || s.cancel_at))) continue
        // The first payment never went through, so nothing was bought.
        if (s.status === 'incomplete') { await this.stripe.subscriptions.cancel(s.id); continue }
        return true
      }
      return false
    })
  }
  /** A page for paying works for a day after it was opened. When checkout is closed, those pages close too. */
  async closeCheckouts(): Promise<number> {
    let n = 0
    for await (const s of this.stripe.checkout.sessions.list({ status: 'open', limit: 100 })) if (s.metadata?.app === TAG.app) { await this.stripe.checkout.sessions.expire(s.id); n++ }
    return n
  }
  checkout(account: string, email: string, planId: string): Promise<string> { return this.inTurn(account, () => this.openCheckout(account, email, planId)) }
  private async openCheckout(account: string, email: string, planId: string): Promise<string> {
    if (!this.config.open) throw new BillingError(503, 'TLK.ai Books is not on sale yet.')
    if (this.full()) throw new BillingError(503, 'All places are taken for now. We sell only as many plans as our servers can carry. Please try again later.')
    const plan = PLANS.find(p => p.id === planId)
    if (!plan) throw new BillingError(404, 'There is no such plan.')
    if (this.config.live && !plan.approved) throw new BillingError(503, 'This plan is not on sale yet.')
    const customer = await this.customer(account, email)
    // Asked of Stripe, not of our copy, so two quick clicks cannot buy two plans.
    for await (const s of this.stripe.subscriptions.list({ customer, limit: 100 })) if (!['canceled', 'incomplete_expired'].includes(s.status)) throw new BillingError(409, 'This account already has a plan. Change it in the billing portal.')
    for await (const s of this.stripe.checkout.sessions.list({ customer, status: 'open', limit: 100 })) await this.stripe.checkout.sessions.expire(s.id)
    const price = (await this.stripe.prices.list({ lookup_keys: [lookupKey(plan)], active: true })).data[0]
    if (!price || price.metadata.app !== TAG.app || price.unit_amount !== plan.cents) throw new BillingError(503, 'This plan is not set up in Stripe.')
    const metadata = { ...TAG, account }
    const session = await this.stripe.checkout.sessions.create({ mode: 'subscription', customer, client_reference_id: account, line_items: [{ price: price.id, quantity: 1 }], metadata, subscription_data: { metadata, description: `${plan.name}, from Nead, LLC` },
      branding_settings: { display_name: this.config.brand ?? 'Audre.ai', button_color: this.config.brand ? '#101312' : '#0d6670', ...(this.config.returnUrl.startsWith('https:') ? { icon: { type: 'url' as const, url: new URL('/icon-512.png', this.config.returnUrl).href } } : {}) }, custom_text: { submit: { message: `$${(plan.cents / 100).toFixed(2)} is charged every month, plus any tax, until you cancel. Cancel any time in ${this.config.brand ?? 'Audre'} under Settings.` } },
      ...(this.config.tax ? { automatic_tax: { enabled: true }, billing_address_collection: 'required' as const, customer_update: { address: 'auto' as const, name: 'auto' as const } } : {}), success_url: this.returned(), cancel_url: this.config.returnUrl })
    if (!session.url) throw new Error('Stripe returned no checkout address.')
    return session.url
  }
  async portal(account: string): Promise<string> {
    const row = this.db.prepare('SELECT customer FROM customers WHERE account = ?').get(account) as { customer: string } | undefined
    if (!row) throw new BillingError(404, 'This account has never had a plan.')
    const configuration = await portal(this.stripe)
    // Without our own portal, Stripe would show another product's.
    if (!configuration) throw new BillingError(503, 'The billing portal is not set up.')
    return (await this.stripe.billingPortal.sessions.create({ customer: row.customer, configuration, return_url: this.config.returnUrl })).url
  }
  /** The address may end in a part after #, which has to stay last. */
  private returned(): string { const u = new URL(this.config.returnUrl); u.searchParams.set('checkout', 'done'); return u.href }
  private async customer(account: string, email: string): Promise<string> {
    const row = this.db.prepare('SELECT customer FROM customers WHERE account = ?').get(account) as { customer: string } | undefined
    if (row) {
      // They may have changed their address since, and the page for paying does not let them correct it.
      try { await this.stripe.customers.update(row.customer, { email }); return row.customer }
      catch (e) { if ((e as { code?: string }).code !== 'resource_missing') throw e } // Someone removed them in Stripe, so they need a new entry.
    }
    const { id } = await this.stripe.customers.create({ email, metadata: { ...TAG, account } }, { idempotencyKey: `audre-customer-${createHash('sha256').update(`${account} ${email} ${row?.customer ?? ''}`).digest('hex')}` })
    if (row) this.db.prepare('UPDATE customers SET customer = ? WHERE account = ?').run(id, account)
    this.link(account, id); return id
  }
  private link(account: string, customer: string): void { this.db.prepare('INSERT INTO customers (account, customer) VALUES (?, ?) ON CONFLICT DO NOTHING').run(account, customer) }

  verify(body: string, signature: string): Stripe.Event {
    if (!this.config.webhookSecret) throw new BillingError(503, 'Webhooks are not set up.')
    try { return this.stripe.webhooks.constructEvent(body, signature, this.config.webhookSecret) } catch { throw new BillingError(400, 'The signature is not valid.') }
  }
  /** Returns whether the event was new and ours. A failure is not recorded, so Stripe or the next check tries again. */
  async handle(event: Stripe.Event): Promise<boolean> {
    if (!(EVENTS as readonly string[]).includes(event.type) || event.livemode !== this.config.live) return false
    const { id, metadata } = event.data.object as Stripe.Subscription
    if (metadata?.app !== TAG.app || this.db.prepare('SELECT 1 FROM events WHERE id = ?').get(event.id)) return false
    // Events can arrive out of order, so the current state is fetched instead of trusting this one.
    this.save(await this.stripe.subscriptions.retrieve(id), true)
    this.db.prepare('INSERT OR IGNORE INTO events (id, created) VALUES (?, ?)').run(event.id, event.created)
    return true
  }
  /** Reads recent events from Stripe. Needs no webhook endpoint, which matters because the shared account has no free one. */
  async poll(): Promise<number> {
    await this.checkPrices()
    const started = this.now(), row = this.db.prepare("SELECT value FROM state WHERE key = 'polled'").get() as { value: number } | undefined
    // Stripe keeps events for 30 days. After a longer break, or at first, everything is compared instead.
    if (!row || started - row.value > 25 * DAY) { const n = await this.reconcile(); this.polled(started); return n }
    let n = 0
    for await (const e of this.stripe.events.list({ types: [...EVENTS], created: { gte: row.value - OVERLAP }, limit: 100 })) if (await this.handle(e)) n++
    this.polled(started); this.db.prepare('DELETE FROM events WHERE created < ?').run(started - 40 * DAY)
    return n
  }
  private polled(at: number): void { this.db.prepare("INSERT INTO state (key, value) VALUES ('polled', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(at) }
  /** Compares every Audre subscription with our copy. Returns how many differed. */
  async reconcile(): Promise<number> {
    let fixed = 0
    for (const plan of PLANS) for (const price of (await this.stripe.prices.list({ lookup_keys: lookupKeys(plan) })).data)
      for await (const s of this.stripe.subscriptions.list({ price: price.id, status: 'all', limit: 100 })) if (s.metadata.app === TAG.app && this.save(s)) fixed++
    return fixed
  }
  /** `tell` is off when copying everything, or a lost database would write to everyone about old news. */
  private save(s: Stripe.Subscription, tell = false): boolean {
    const account = s.metadata.account, item = s.items.data[0]
    if (s.metadata.app !== TAG.app || !account || !item) return false
    this.link(account, typeof s.customer === 'string' ? s.customer : s.customer.id)
    const before = this.db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(s.id) as { status: string; renews: number; past_due_since: number | null } | undefined
    const next = { id: s.id, account, plan: planFor(item.price.lookup_key)?.id ?? null, status: s.status, period_end: item.current_period_end, renews: s.cancel_at_period_end || s.cancel_at ? 0 : 1, past_due_since: s.status === 'past_due' ? before?.past_due_since ?? this.now() : null, created: s.created, cents: item.price.unit_amount ?? null }
    if (before && JSON.stringify({ ...before }) === JSON.stringify(next)) return false
    this.db.prepare(`INSERT INTO subscriptions (id, account, plan, status, period_end, renews, past_due_since, created, cents) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (id) DO UPDATE SET plan = excluded.plan, status = excluded.status, period_end = excluded.period_end, renews = excluded.renews, past_due_since = excluded.past_due_since, cents = excluded.cents`).run(...Object.values(next))
    const good = (x?: string) => x === 'active' || x === 'trialing', had = good(before?.status) || before?.status === 'past_due'
    const kind = good(s.status) && !had ? 'started' : s.status === 'past_due' && before?.status !== 'past_due' ? 'failed' : had && !good(s.status) && s.status !== 'past_due' ? 'ended' : good(s.status) && before?.renews && !next.renews ? 'canceled' : undefined
    if (kind === 'started' && (this.db.prepare("SELECT count(*) AS n FROM subscriptions WHERE account = ? AND status IN ('active','trialing','past_due')").get(account) as { n: number }).n > 1) console.error('[billing] One account has two plans at once. Cancel one in Stripe and refund it.')
    if (tell && kind) this.db.prepare('INSERT INTO notices (account, kind, created) VALUES (?, ?, ?)').run(account, kind, this.now())
    return true
  }
}

/** Called by the hosted service, never by a browser. The webhook is the only open route. */
export function createBillingApp(billing: Billing, token: string): Hono {
  const app = new Hono(), digest = (s: string) => createHash('sha256').update(s).digest(), expected = digest(`Bearer ${token}`)
  app.onError((e, c) => {
    if (e instanceof BillingError) return c.json({ error: { message: e.message } }, e.status)
    if (e instanceof z.ZodError) return c.json({ error: { message: 'The request is not valid.' } }, 422)
    // Stripe's messages can name customers, so only the kind of failure is logged.
    console.error(`[billing] ${c.req.method} ${c.req.path}: ${e.name}`); return c.json({ error: { message: 'Billing is not available right now.' } }, 500)
  })
  app.use(bodyLimit({ maxSize: 512 * 1024 }))
  app.get('/health', c => c.json({ ok: true }))
  app.post('/webhooks/stripe', async c => { await billing.handle(billing.verify(await c.req.text(), c.req.header('stripe-signature') ?? '')); return c.json({ received: true }) })
  app.use('/v1/*', async (c, next) => { if (!timingSafeEqual(digest(c.req.header('authorization') ?? ''), expected)) throw new BillingError(401, 'Not signed in.'); await next() })
  const body = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> => schema.parse(await c.req.json().catch(() => null)), Account = z.string().regex(/^[\w-]{1,100}$/)
  app.get('/v1/entitlements/:account', c => c.json(billing.entitlement(Account.parse(c.req.param('account')))))
  app.get('/v1/summary', c => c.json(billing.summary()))
  app.get('/v1/plans', c => c.json(billing.plans()))
  app.post('/v1/refresh', async c => c.json(await billing.refresh((await body(c, z.object({ account: Account }))).account)))
  app.get('/v1/notices', c => c.json(billing.notices()))
  app.delete('/v1/notices/:id', c => { billing.told(z.coerce.number().int().parse(c.req.param('id'))); return c.body(null, 204) })
  app.post('/v1/checkout', async c => { const { account, email, plan } = await body(c, z.object({ account: Account, email: z.email(), plan: z.string().max(40) })); return c.json({ url: await billing.checkout(account, email, plan) }) })
  app.post('/v1/leave', async c => c.json({ paying: await billing.leave((await body(c, z.object({ account: Account }))).account) }))
  app.post('/v1/portal', async c => c.json({ url: await billing.portal((await body(c, z.object({ account: Account }))).account) }))
  return app
}

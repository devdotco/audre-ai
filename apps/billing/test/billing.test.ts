// SPDX-License-Identifier: AGPL-3.0-only
import type Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_VERSION, Billing, checkAccount, checkKey, createBillingApp, lookupKey, lookupKeys, planFor, PLANS, readConfig, setup, type Config } from '../src/index.ts'
import { startStripe, type Row } from './stand-in.ts'

let fake: Awaited<ReturnType<typeof startStripe>>, stripe: Stripe, tables: Record<string, Row[]>, seen: (typeof fake)['seen'], now: number, billing: Billing
const TOKEN = 'x'.repeat(40), SECRET = 'whsec_local_test', DAY = 86400
const config: Config = { secretKey: 'sk_test_local', accountId: 'acct_ours', token: TOKEN, dataDir: ':memory:', returnUrl: 'https://example.test/account', webhookSecret: SECRET, live: false, open: true }
beforeEach(async () => { now = 1_800_000_000; fake = await startStripe(() => now); ({ stripe, tables, seen } = fake); billing = new Billing(stripe, config, () => now) })
afterEach(async () => { billing.close(); await fake.stop() })

const subscription = (o: Row = {}): Row => { const row = { id: 'sub_1', object: 'subscription', status: 'active', customer: 'cus_1', created: 1_799_999_000, cancel_at_period_end: false, cancel_at: null, metadata: { app: 'audre', account: 'ann' }, items: { data: [{ current_period_end: now + 30 * DAY, price: { id: 'price_1', lookup_key: lookupKey(PLANS[0]!) } }] }, ...o }; tables.subscriptions = [...tables.subscriptions!.filter(s => s.id !== row.id), row]; return row }
let n = 0
const event = (object: Row, o: Row = {}) => ({ id: `evt_${++n}`, object: 'event', type: 'customer.subscription.updated', created: now, livemode: false, data: { object }, ...o }) as unknown as Stripe.Event
const deliver = (e: unknown, secret = SECRET) => { const payload = JSON.stringify(e); return createBillingApp(billing, TOKEN).request('/webhooks/stripe', { method: 'POST', body: payload, headers: { 'stripe-signature': stripe.webhooks.generateTestHeaderString({ payload, secret }) } }) }
const call = (path: string, body?: unknown, token = TOKEN) => createBillingApp(billing, TOKEN).request(path, { ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}), headers: { authorization: `Bearer ${token}` } })

describe('keys and the shared account', () => {
  it('refuses a live key unless live mode is on, and the reverse', () => {
    expect(() => checkKey({ secretKey: 'sk_live_x', live: false })).toThrow(/live key/); expect(() => checkKey({ secretKey: 'rk_live_x', live: false })).toThrow(/live key/)
    expect(() => checkKey({ secretKey: 'sk_test_x', live: true })).toThrow(/test key/); expect(() => checkKey({ secretKey: 'pk_test_x', live: false })).toThrow(/not a Stripe/)
    expect(() => readConfig({ STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_ACCOUNT_ID: 'a', AUDRE_BILLING_TOKEN: 'short', AUDRE_BILLING_DATA_DIR: 'd', AUDRE_BILLING_RETURN_URL: 'u' })).toThrow(/32/)
  })
  it('refuses a key from another account, and always sends the API version', async () => {
    await checkAccount(stripe, 'acct_ours'); await expect(checkAccount(stripe, 'acct_other')).rejects.toThrow(/different/)
    expect(seen.every(r => r.version === API_VERSION)).toBe(true)
  })
})
describe('setup', () => {
  it('changes nothing without apply, tags what it makes, and is safe to repeat', async () => {
    const run = (apply: boolean) => setup(stripe, { apply, live: false, returnUrl: 'https://example.test' })
    expect((await run(false)).join()).toContain('Would create'); expect(seen.some(r => r.method === 'POST')).toBe(false)
    await run(true); expect(tables.prices).toHaveLength(2)
    for (const t of ['products', 'prices', 'billing_portal/configurations']) for (const row of tables[t]!) expect(row.metadata.app).toBe('audre')
    expect((await run(true)).every(l => l.startsWith('Already'))).toBe(true); expect(tables.products).toHaveLength(2)
  })
  it('will not create live prices that nobody approved', async () => { PLANS[0]!.approved = false; try { await expect(setup(stripe, { apply: true, live: true, returnUrl: 'https://example.test' })).rejects.toThrow(/not approved/) } finally { PLANS[0]!.approved = true } expect(seen).toHaveLength(0) })
})
describe('webhooks', () => {
  it('grants a plan, once per event', async () => {
    const e = event(subscription()); expect((await deliver(e)).status).toBe(200); expect(billing.entitlement('ann')).toMatchObject({ plan: 'cloud', hours: 50, renews: true })
    const before = seen.length; await deliver(e); expect(seen.length).toBe(before)
  })
  it('refuses forged signatures', async () => { expect((await deliver(event(subscription()), 'whsec_wrong')).status).toBe(400); expect(billing.entitlement('ann').plan).toBeNull() })
  it('leaves other products and other modes alone', async () => {
    await deliver(event(subscription({ metadata: { app: 'other', account: 'ann' } }))); await deliver(event(subscription(), { livemode: true }))
    expect(seen).toHaveLength(0); expect(billing.entitlement('ann').plan).toBeNull()
  })
  it('uses the current state when events arrive out of order', async () => { const old = { ...subscription() }; subscription({ status: 'canceled' }); await deliver(event(old)); expect(billing.entitlement('ann')).toMatchObject({ plan: null, status: 'canceled' }) })
  it('tries again after a failure', async () => { const e = event(subscription()); fake.failing = true; expect((await deliver(e)).status).toBe(500); fake.failing = false; await deliver(e); expect(billing.entitlement('ann').plan).toBe('cloud') })
})
describe('plans over time', () => {
  it('keeps a plan for a week after a failed payment, then stops', async () => {
    await billing.handle(event(subscription({ status: 'past_due' }))); now += 6 * DAY; await billing.handle(event(subscription({ status: 'past_due' })))
    expect(billing.entitlement('ann').plan).toBe('cloud'); now += 2 * DAY; expect(billing.entitlement('ann').plan).toBeNull()
  })
  it('keeps a cancelled plan until its end, and shows it will not renew', async () => { await billing.handle(event(subscription({ cancel_at_period_end: true }))); expect(billing.entitlement('ann')).toMatchObject({ plan: 'cloud', renews: false }) })
  it('counts people on each plan', async () => { expect(billing.summary().plans.map(p => p.people)).toEqual([0, 0]); await billing.handle(event(subscription())); expect(billing.summary()).toEqual({ plans: [{ name: 'TLK.ai Books', people: 1 }, { name: 'TLK.ai Books Pro', people: 0 }], unpaid: 0 }); await billing.handle(event(subscription({ status: 'past_due' }))); expect(billing.summary().unpaid).toBe(1); expect(JSON.stringify(billing.summary())).not.toContain('ann') })
  it('grants nothing for an unknown price', async () => { await billing.handle(event(subscription({ items: { data: [{ current_period_end: now, price: { id: 'p', lookup_key: null } }] } }))); expect(billing.entitlement('ann').plan).toBeNull() })
})
describe('without a webhook', () => {
  it('finds changes by asking Stripe, and repairs a wrong copy', async () => {
    tables.prices = [{ id: 'price_1', lookup_key: lookupKey(PLANS[0]!), metadata: { app: 'audre' }, unit_amount: 799 }]; subscription()
    expect(await billing.poll()).toBe(1); expect(billing.entitlement('ann').plan).toBe('cloud')
    now += 60; tables.events = [event(subscription({ status: 'canceled' }), { type: 'customer.subscription.deleted' })]; expect(await billing.poll()).toBe(1); expect(await billing.poll()).toBe(0); expect(billing.entitlement('ann').plan).toBeNull()
    subscription(); expect(await billing.reconcile()).toBe(1); expect(await billing.reconcile()).toBe(0); expect(billing.entitlement('ann').plan).toBe('cloud')
  })
})
describe('checkout', () => {
  const ann = { account: 'ann', email: 'ann@example.test', plan: 'cloud' }
  it('needs the service token', async () => { expect((await call('/v1/checkout', ann, 'wrong')).status).toBe(401); expect((await call('/v1/entitlements/ann', undefined, '')).status).toBe(401) })
  it('is closed until opened', async () => { const shut = new Billing(stripe, { ...config, open: false }); await expect(shut.checkout('ann', 'a@example.test', 'cloud')).rejects.toThrow(/not on sale/); shut.close(); expect(seen).toHaveLength(0) })
  it('tags the subscription, keeps one open session, and refuses a second plan', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); expect(await (await call('/v1/checkout', ann)).json()).toEqual({ url: expect.stringContaining('/page/checkout/') })
    const sent = seen.findLast(r => r.path === 'checkout/sessions' && r.method === 'POST')!.body; expect(sent.get('subscription_data[metadata][app]')).toBe('audre'); expect(sent.get('subscription_data[metadata][account]')).toBe('ann'); expect(sent.get('branding_settings[display_name]')).toBe('Audre.ai')
    await call('/v1/checkout', ann); expect(tables.customers).toHaveLength(1); expect(tables['checkout/sessions']!.map(s => s.status)).toEqual(['expired', 'open'])
    subscription({ customer: tables.customers![0]!.id }); expect((await call('/v1/checkout', ann)).status).toBe(409)
    expect((await call('/v1/portal', { account: 'ann' })).status).toBe(200); expect(seen.at(-1)!.body.get('configuration')).toBe(tables['billing_portal/configurations']![0]!.id)
  })
  it('opens one checkout, however many are asked for at the same moment', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); await Promise.all([1, 2, 3, 4].map(() => call('/v1/checkout', ann)))
    expect(tables['checkout/sessions']!.map(s => s.status)).toEqual(['expired', 'expired', 'expired', 'open'])
  })
  it('closes pages for paying when checkout is closed, and only our own', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); await call('/v1/checkout', ann); tables['checkout/sessions']!.push({ id: 'theirs', status: 'open', metadata: { app: 'another' } })
    const shut = new Billing(stripe, { ...config, open: false }); expect(await shut.closeCheckouts()).toBe(1); shut.close(); expect(tables['checkout/sessions']!.map(s => s.status)).toEqual(['expired', 'open'])
  })
  it('sends a changed address to Stripe, and copes when someone removed the customer there', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); await call('/v1/checkout', ann); await call('/v1/checkout', { ...ann, email: 'new@example.test' }); expect(tables.customers).toMatchObject([{ email: 'new@example.test' }])
    tables.customers = []; expect((await call('/v1/checkout', ann)).status).toBe(200); expect(tables.customers).toHaveLength(1); expect((await call('/v1/portal', { account: 'ann' })).status).toBe(200)
    fake.failing = true; expect((await call('/v1/checkout', ann)).status).toBe(500)
  })
  it('says what someone pays, also after checkout closed or the price changed for others', async () => {
    const shut = new Billing(stripe, { ...config, open: false, seller: 'Our Company' }, () => now), s = subscription(); s.items.data[0].price.unit_amount = 599; await shut.handle(event(s))
    expect(shut.plans()).toEqual([]); expect(shut.entitlement('ann')).toMatchObject({ plan: 'cloud', name: 'TLK.ai Books', cents: 599, seller: 'Our Company' }); expect(shut.entitlement('bob')).toMatchObject({ plan: null, name: null, cents: null }); shut.close()
  })
  it('asks Stripe before an account goes, and closes pages that could still be paid', async () => {
    const leave = async (account = 'ann') => (await (await call('/v1/leave', { account })).json() as { paying: boolean }).paying
    expect(await leave('stranger')).toBe(false); expect(seen).toHaveLength(0)
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); await call('/v1/checkout', ann); const customer = tables.customers![0]!.id
    expect(await leave()).toBe(false); expect(tables['checkout/sessions']!.map(s => s.status)).toEqual(['expired'])
    // Paid a second ago, unknown here. Then failed for longer than the week it counts for. Both still charge.
    const s = subscription({ customer }); expect(billing.entitlement('ann').plan).toBeNull(); expect(await leave()).toBe(true); s.status = 'past_due'; s.cancel_at_period_end = false; expect(await leave()).toBe(true); s.status = 'unpaid'; expect(await leave()).toBe(true)
    s.status = 'active'; s.cancel_at_period_end = true; expect(await leave()).toBe(false); s.status = 'incomplete'; s.cancel_at_period_end = false; expect(await leave()).toBe(false); expect(s.status).toBe('canceled')
    fake.failing = true; expect((await call('/v1/leave', { account: 'ann' })).status).toBe(500)
  })
  it('refuses the portal to strangers and hides Stripe errors', async () => {
    expect((await call('/v1/portal', { account: 'bob' })).status).toBe(404); fake.failing = true; const r = await call('/v1/checkout', ann); expect(r.status).toBe(500); expect(await r.text()).not.toContain('down')
  })
})
describe('what people are told', () => {
  const kinds = () => billing.notices().map(n => n.kind)
  it('says once that a plan started, a payment failed, a plan was canceled and a plan ended', async () => {
    await billing.handle(event(subscription())); await billing.handle(event(subscription())); expect(kinds()).toEqual(['started'])
    await billing.handle(event(subscription({ status: 'past_due' }))); await billing.handle(event(subscription({ status: 'past_due' }))); await billing.handle(event(subscription())); expect(kinds()).toEqual(['started', 'failed'])
    await billing.handle(event(subscription({ cancel_at_period_end: true }))); await billing.handle(event(subscription({ status: 'canceled', cancel_at_period_end: true }))); expect(kinds()).toEqual(['started', 'failed', 'canceled', 'ended'])
    const [first] = await (await call('/v1/notices')).json(); expect((await createBillingApp(billing, TOKEN).request(`/v1/notices/${first.id}`, { method: 'DELETE', headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(204); expect(kinds()).toEqual(['failed', 'canceled', 'ended'])
  })
  it('says nothing when it only repairs its copy, or when a first payment never went through', async () => {
    tables.prices = [{ id: 'price_1', lookup_key: lookupKey(PLANS[0]!), metadata: { app: 'audre' }, unit_amount: 799 }]; subscription(); await billing.reconcile(); expect(billing.entitlement('ann').plan).toBe('cloud'); expect(kinds()).toEqual([])
    await billing.handle(event(subscription({ id: 'sub_2', status: 'incomplete' }))); await billing.handle(event(subscription({ id: 'sub_2', status: 'incomplete_expired' }))); expect(kinds()).toEqual([])
  })
  it('knows about a payment at once when asked, and asks nothing for strangers', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); await billing.checkout('ann', 'ann@example.test', 'cloud'); subscription({ customer: tables.customers![0]!.id })
    expect(await (await call('/v1/refresh', { account: 'ann' })).json()).toMatchObject({ plan: 'cloud', renews: true }); const before = seen.length; expect(await (await call('/v1/refresh', { account: 'bob' })).json()).toMatchObject({ plan: null }); expect(seen.length).toBe(before)
  })
  it('offers plans only while checkout is open, and unapproved prices never in live mode', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); const offered = async (o: Partial<Config> = {}) => { const b = new Billing(stripe, { ...config, ...o }); expect(b.plans()).toEqual([]); await b.checkPrices(); const ids = b.plans().map(p => p.id); b.close(); return ids }
    await billing.checkPrices(); expect((await (await call('/v1/plans')).json()).map((p: Row) => p.id)).toEqual(['cloud', 'pro']); expect(await offered({ open: false })).toEqual([])
    expect(await offered({ live: true })).toEqual(['cloud', 'pro']); PLANS[1]!.approved = false; try { expect(await offered({ live: true })).toEqual(['cloud']) } finally { PLANS[1]!.approved = true }
  })
  it('sells no more plans than there are places, and leaves those who have one alone', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); const b = new Billing(stripe, { ...config, places: 1 }); await b.checkPrices(); expect(b.plans()).toHaveLength(2); await b.checkout('bob', 'bob@example.test', 'cloud')
    await b.handle(event(subscription())); expect(b.plans()).toEqual([]); await expect(b.checkout('bob', 'bob@example.test', 'cloud')).rejects.toThrow(/places are taken/); expect(b.entitlement('ann').plan).toBe('cloud')
    await b.handle(event(subscription({ status: 'canceled' }))); expect(b.plans()).toHaveLength(2); b.close()
  })
  it('still knows the plan of people who pay an older price', () => {
    expect(planFor('audre_cloud_monthly_v1')?.id).toBe('cloud'); expect(planFor('audre_pro_monthly_v12')?.id).toBe('pro'); for (const key of ['audre_gold_monthly_v1', 'other_cloud_monthly_v1', null]) expect(planFor(key)).toBeUndefined()
    expect(lookupKeys(PLANS[0]!, 3)).toEqual(['audre_cloud_monthly_v1', 'audre_cloud_monthly_v2', 'audre_cloud_monthly_v3'])
  })
  it('takes a plan off sale when its price in Stripe is off or different, and puts it back', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); const ids = async () => { await billing.poll(); return billing.plans().map(p => p.id) }, cloud = tables.prices!.find(p => p.lookup_key === lookupKey(PLANS[0]!))!
    expect(await ids()).toEqual(['cloud', 'pro']); cloud.unit_amount = 899; expect(await ids()).toEqual(['pro']); cloud.unit_amount = 799; expect(await ids()).toEqual(['cloud', 'pro']); cloud.recurring = { interval: 'year' }; expect(await ids()).toEqual(['pro']); cloud.recurring = { interval: 'month' }; cloud.active = false; expect(await ids()).toEqual(['pro'])
  })
  it('states the price and renewal at checkout, returns to the right page, and adds tax only when switched on', async () => {
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); const last = () => seen.findLast(r => r.path === 'checkout/sessions' && r.method === 'POST')!.body
    const b = new Billing(stripe, { ...config, returnUrl: 'https://app.test/#/settings' }); await b.checkout('ann', 'ann@example.test', 'cloud'); expect(last().get('custom_text[submit][message]')).toMatch(/\$7\.99 is charged every month.*until you cancel/); expect(last().get('success_url')).toBe('https://app.test/?checkout=done#/settings'); expect(last().has('automatic_tax[enabled]')).toBe(false); expect(last().get('branding_settings[icon][url]')).toBe('https://app.test/icon-512.png')
    const taxed = new Billing(stripe, { ...config, tax: true }); await taxed.checkout('bob', 'bob@example.test', 'pro'); expect(last().get('automatic_tax[enabled]')).toBe('true'); b.close(); taxed.close()
  })
})

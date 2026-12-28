// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import Stripe from 'stripe'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { API_VERSION, Billing, checkAccount, checkKey, createBillingApp, lookupKey, PLANS, readConfig, setup, type Config } from '../src/index.ts'

// A stand-in for Stripe's own HTTP API, so the real Stripe library is used and nothing leaves this computer.
type Row = Record<string, any>
let server: Server, stripe: Stripe, tables: Record<string, Row[]>, seen: { method: string; path: string; version?: string; body: URLSearchParams }[], now: number, billing: Billing, failing: boolean
const TOKEN = 'x'.repeat(40), SECRET = 'whsec_local_test', DAY = 86400
const config: Config = { secretKey: 'sk_test_local', accountId: 'acct_ours', token: TOKEN, dataDir: ':memory:', returnUrl: 'https://example.test/account', webhookSecret: SECRET, live: false, open: true }
const nest = (body: URLSearchParams) => { const out: Row = {}; for (const [k, v] of body) { const keys = k.replaceAll(']', '').split('['); let at = out; keys.slice(0, -1).forEach(x => { at = at[x] ??= {} }); at[keys.at(-1)!] = v } return out }
beforeEach(async () => {
  tables = { products: [], prices: [], customers: [], subscriptions: [], events: [], 'checkout/sessions': [], 'billing_portal/configurations': [], 'billing_portal/sessions': [] }; seen = []; now = 1_800_000_000; failing = false
  server = createServer(async (req, res) => {
    let text = ''; for await (const c of req) text += c
    const url = new URL(req.url!, 'http://x'), path = url.pathname.slice(4), q = url.searchParams, body = new URLSearchParams(text), send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    seen.push({ method: req.method!, path, version: req.headers['stripe-version'] as string, body })
    if (failing) return send(400, { error: { type: 'invalid_request_error', message: 'down' } })
    if (path === 'account') return send(200, { id: 'acct_ours', object: 'account' })
    const name = Object.keys(tables).find(t => path === t || path.startsWith(`${t}/`))!, id = path.slice(name.length + 1), rows = tables[name]!
    if (id) { const row = rows.find(r => r.id === id.split('/')[0])!; if (id.endsWith('/expire')) row.status = 'expired'; return send(200, row) }
    if (req.method === 'POST') { const o = nest(body), row: Row = { id: `${name.replace('/', '_')}_${rows.length + 1}`, metadata: {}, active: true, url: `https://stripe.test/${name}`, status: 'open', ...o, ...(o.unit_amount ? { unit_amount: Number(o.unit_amount) } : {}) }; rows.push(row); return send(200, row) }
    const keys = [...q].filter(([k]) => k.startsWith('lookup_keys')).map(([, v]) => v)
    const data = rows.filter(r => (!keys.length || keys.includes(r.lookup_key)) && (!q.get('customer') || r.customer === q.get('customer')) && (!q.get('price') || r.items.data[0].price.id === q.get('price')) && (!q.get('created[gte]') || r.created >= Number(q.get('created[gte]'))) && (name !== 'checkout/sessions' || r.status === q.get('status')))
    send(200, { object: 'list', data, has_more: false, url: `/v1/${name}` })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  stripe = new Stripe('sk_test_local', { apiVersion: API_VERSION, host: '127.0.0.1', port: (server.address() as AddressInfo).port, protocol: 'http', maxNetworkRetries: 0, telemetry: false })
  billing = new Billing(stripe, config, () => now)
})
afterEach(async () => { billing.close(); server.closeAllConnections(); await new Promise(r => server.close(r)) })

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
  it('will not create live prices that nobody approved', async () => { await expect(setup(stripe, { apply: true, live: true, returnUrl: 'https://example.test' })).rejects.toThrow(/not approved/); expect(seen).toHaveLength(0) })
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
  it('tries again after a failure', async () => { const e = event(subscription()); failing = true; expect((await deliver(e)).status).toBe(500); failing = false; await deliver(e); expect(billing.entitlement('ann').plan).toBe('cloud') })
})
describe('plans over time', () => {
  it('keeps a plan for a week after a failed payment, then stops', async () => {
    await billing.handle(event(subscription({ status: 'past_due' }))); now += 6 * DAY; await billing.handle(event(subscription({ status: 'past_due' })))
    expect(billing.entitlement('ann').plan).toBe('cloud'); now += 2 * DAY; expect(billing.entitlement('ann').plan).toBeNull()
  })
  it('keeps a cancelled plan until its end, and shows it will not renew', async () => { await billing.handle(event(subscription({ cancel_at_period_end: true }))); expect(billing.entitlement('ann')).toMatchObject({ plan: 'cloud', renews: false }) })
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
    await setup(stripe, { apply: true, live: false, returnUrl: 'https://example.test' }); expect(await (await call('/v1/checkout', ann)).json()).toEqual({ url: expect.stringContaining('stripe.test') })
    const sent = seen.findLast(r => r.path === 'checkout/sessions' && r.method === 'POST')!.body; expect(sent.get('subscription_data[metadata][app]')).toBe('audre'); expect(sent.get('subscription_data[metadata][account]')).toBe('ann'); expect(sent.get('branding_settings[display_name]')).toBe('Audre.ai')
    await call('/v1/checkout', ann); expect(tables.customers).toHaveLength(1); expect(tables['checkout/sessions']!.map(s => s.status)).toEqual(['expired', 'open'])
    subscription({ customer: tables.customers![0]!.id }); expect((await call('/v1/checkout', ann)).status).toBe(409)
    expect((await call('/v1/portal', { account: 'ann' })).status).toBe(200); expect(seen.at(-1)!.body.get('configuration')).toBe(tables['billing_portal/configurations']![0]!.id)
  })
  it('refuses the portal to strangers and hides Stripe errors', async () => {
    expect((await call('/v1/portal', { account: 'bob' })).status).toBe(404); failing = true; const r = await call('/v1/checkout', ann); expect(r.status).toBe(500); expect(await r.text()).not.toContain('down')
  })
})

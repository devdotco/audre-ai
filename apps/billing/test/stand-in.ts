// SPDX-License-Identifier: AGPL-3.0-only
/** A stand-in for Stripe's own HTTP API and its pages, so the real Stripe library is used and nothing leaves this computer. */
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import Stripe from 'stripe'
import { API_VERSION, Billing, createBillingApp, setup, type Config } from '../src/index.ts'

export type Row = Record<string, any>
const nest = (body: URLSearchParams) => { const out: Row = {}; for (const [k, v] of body) { const keys = k.replaceAll(']', '').split('['); let at = out; keys.slice(0, -1).forEach(x => { at = at[x] ??= {} }); at[keys.at(-1)!] = v } return out }
export async function startStripe(now: () => number) {
  const names = ['products', 'prices', 'customers', 'subscriptions', 'events', 'checkout/sessions', 'billing_portal/configurations', 'billing_portal/sessions']
  const state = { tables: Object.fromEntries(names.map(n => [n, []])) as Record<string, Row[]>, seen: [] as { method: string; path: string; version?: string; body: URLSearchParams }[], failing: false }
  const happened = (s: Row) => state.tables.events!.push({ id: `evt_page_${state.tables.events!.length + 1}`, object: 'event', type: 'customer.subscription.updated', created: now(), livemode: false, data: { object: { ...s } } })
  const server = createServer(async (req, res) => {
    const { tables, seen } = state; let text = ''; for await (const c of req) text += c
    const url = new URL(req.url!, 'http://x'), q = url.searchParams, body = new URLSearchParams(text), send = (status: number, data: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)) }
    // Its web pages: one for paying, one for managing a plan.
    const page = /^\/page\/(checkout|billing_portal)\/sessions\/(\w+)$/.exec(url.pathname)
    if (page) {
      const session = tables[`${page[1]}/sessions`]!.find(r => r.id === page[2])!, act = body.get('act'), go = (to: string) => { res.writeHead(303, { location: to }).end() }
      if (act === 'pay') { const price = tables.prices!.find(p => p.id === session.line_items[0].price)!, s: Row = { id: `sub_${tables.subscriptions!.length + 1}`, object: 'subscription', status: 'active', customer: session.customer, created: now(), cancel_at_period_end: false, cancel_at: null, metadata: session.subscription_data.metadata, items: { data: [{ current_period_end: now() + 30 * 86400, price }] } }; tables.subscriptions!.push(s); session.status = 'complete'; happened(s); return go(session.success_url) }
      if (act) { const s = tables.subscriptions!.find(x => x.customer === session.customer)!; if (act === 'fail') s.status = 'past_due'; if (act === 'cancel') { s.status = 'active'; s.cancel_at_period_end = true } if (act === 'end') s.status = 'canceled'; happened(s); return go(session.return_url) }
      res.writeHead(200, { 'content-type': 'text/html' }).end(`<!doctype html><title>Stand-in</title><p>${session.custom_text?.submit?.message ?? ''}</p><form method="post">${(page[1] === 'checkout' ? ['pay'] : ['fail', 'cancel', 'end']).map(a => `<button name="act" value="${a}">${a}</button>`).join('')}</form>`); return
    }
    const path = url.pathname.slice(4)
    seen.push({ method: req.method!, path, version: req.headers['stripe-version'] as string, body })
    if (state.failing) return send(400, { error: { type: 'invalid_request_error', message: 'down' } })
    if (path === 'account') return send(200, { id: 'acct_ours', object: 'account' })
    const name = Object.keys(tables).find(t => path === t || path.startsWith(`${t}/`))!, id = path.slice(name.length + 1), rows = tables[name]!
    if (id) { const row = rows.find(r => r.id === id.split('/')[0]); if (!row) return send(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such thing' } }); if (name === 'customers' && req.method === 'POST') Object.assign(row, nest(body)); if (id.endsWith('/expire')) row.status = 'expired'; if (req.method === 'DELETE') row.status = 'canceled'; return send(200, row) }
    if (req.method === 'POST') { const o = nest(body), key = `${name.replace('/', '_')}_${rows.length + 1}`, row: Row = { id: key, metadata: {}, active: true, url: `http://${req.headers.host}/page/${name}/${key}`, status: 'open', ...o, ...(o.unit_amount ? { unit_amount: Number(o.unit_amount) } : {}) }; rows.push(row); return send(200, row) }
    const keys = [...q].filter(([k]) => k.startsWith('lookup_keys')).map(([, v]) => v)
    const data = rows.filter(r => (!keys.length || keys.includes(r.lookup_key)) && (q.get('active') !== 'true' || r.active !== false) && (!q.get('customer') || r.customer === q.get('customer')) && (!q.get('price') || r.items.data[0].price.id === q.get('price')) && (!q.get('created[gte]') || r.created >= Number(q.get('created[gte]'))) && (name !== 'checkout/sessions' || r.status === q.get('status')))
    send(200, { object: 'list', data, has_more: false, url: `/v1/${name}` })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const stripe = new Stripe('sk_test_local', { apiVersion: API_VERSION, host: '127.0.0.1', port: (server.address() as AddressInfo).port, protocol: 'http', maxNetworkRetries: 0, telemetry: false })
  return Object.assign(state, { stripe, stop: async () => { server.closeAllConnections(); await new Promise(r => server.close(r)) } })
}

/** The whole billing service in front of the stand-in, for the hosted browser tests. */
export async function startBilling(port: number, token: string, returnUrl: string) {
  const fake = await startStripe(() => Math.floor(Date.now() / 1000)), config: Config = { secretKey: 'sk_test_local', accountId: 'acct_ours', token, dataDir: ':memory:', returnUrl, live: false, open: true, seller: 'Our Company' }
  await setup(fake.stripe, { apply: true, live: false, returnUrl }); const billing = new Billing(fake.stripe, config), server = serve({ fetch: createBillingApp(billing, token).fetch, hostname: '127.0.0.1', port }), polling = setInterval(() => void billing.poll().catch(() => {}), 500)
  return async () => { clearInterval(polling); await new Promise(r => { server.close(r); if ('closeAllConnections' in server) server.closeAllConnections() }); await fake.stop(); billing.close() }
}

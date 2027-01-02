// SPDX-License-Identifier: AGPL-3.0-only
import Stripe from 'stripe'
import { lookupKey, PLANS } from './plans.ts'

/** The account is shared with other products. Everything Audre makes carries this tag, and nothing without it is touched. */
export const TAG = { app: 'audre' }
export const API_VERSION = '2026-12-16.endive'
export class BillingError extends Error {
  status: 400 | 401 | 402 | 404 | 409 | 503
  constructor(status: BillingError['status'], message: string) { super(message); this.status = status }
}

export interface Config { /** The name of the site this service is a part of, for the payment page. */ brand?: string; secretKey: string; accountId: string; token: string; dataDir: string; returnUrl: string; webhookSecret?: string; live: boolean; open: boolean; /** Stripe Tax. Turn on only after registering where tax is owed. */ tax?: boolean; /** The most people who may have a plan at once. */ places?: number; /** The name of the Stripe account, which its portal and receipts show. */ seller?: string }
export function readConfig(env: NodeJS.ProcessEnv): Config {
  const need = (name: string) => { const v = env[name]; if (!v) throw new Error(`Set ${name}.`); return v }
  const c: Config = { secretKey: need('STRIPE_SECRET_KEY'), accountId: need('STRIPE_ACCOUNT_ID'), token: need('AUDRE_BILLING_TOKEN'), dataDir: need('AUDRE_BILLING_DATA_DIR'), returnUrl: need('AUDRE_BILLING_RETURN_URL'),
    ...(env.AUDRE_BILLING_PLACES ? { places: Number(env.AUDRE_BILLING_PLACES) } : {}), ...(env.AUDRE_BILLING_SELLER ? { seller: env.AUDRE_BILLING_SELLER } : {}), ...(env.STRIPE_WEBHOOK_SECRET ? { webhookSecret: env.STRIPE_WEBHOOK_SECRET } : {}), ...(env.AUDRE_PART_OF === 'tlk' ? { brand: 'TLK.ai Books' } : {}), live: env.AUDRE_BILLING_LIVE === '1', open: env.AUDRE_BILLING_OPEN === '1', tax: env.AUDRE_BILLING_TAX === '1' }
  if (c.token.length < 32) throw new Error('AUDRE_BILLING_TOKEN needs 32 characters or more.')
  if (c.places !== undefined && !(Number.isInteger(c.places) && c.places >= 0)) throw new Error('AUDRE_BILLING_PLACES needs a whole number.')
  checkKey(c); return c
}
/** A live key does nothing unless live mode was also switched on, so a pasted key cannot charge anyone by accident. */
export function checkKey({ secretKey, live }: Pick<Config, 'secretKey' | 'live'>): void {
  const mode = /^(?:sk|rk)_(live|test)_/.exec(secretKey)?.[1]
  if (!mode) throw new Error('STRIPE_SECRET_KEY is not a Stripe secret or restricted key.')
  if (mode === 'live' && !live) throw new Error('This is a live key. Set AUDRE_BILLING_LIVE=1 to allow real charges.')
  if (mode === 'test' && live) throw new Error('AUDRE_BILLING_LIVE is on, but this is a test key.')
}
/** The account's default version may be old, so the version is always sent. */
export const connect = (secretKey: string) => new Stripe(secretKey, { apiVersion: API_VERSION, maxNetworkRetries: 2, timeout: 20_000, appInfo: { name: 'Audre' } })

export async function checkAccount(stripe: Stripe, expected: string): Promise<void> {
  const account = await stripe.accounts.retrieveCurrent()
  if (account.id !== expected) throw new Error('This key belongs to a different Stripe account than STRIPE_ACCOUNT_ID.')
}

/** What a card statement and the customer portal call us. */
const DESCRIPTOR = 'TLK.AI BOOKS', HEADLINE = 'TLK.ai Books, a product of Nead, LLC'
/** Lists what is missing, and creates it only with `apply`. Safe to run again. */
export async function setup(stripe: Stripe, { apply, live, returnUrl }: { apply: boolean; live: boolean; returnUrl: string }): Promise<string[]> {
  const log: string[] = [], items: { product: string; prices: string[] }[] = [], did = apply ? 'Created' : 'Would create'
  if (apply && live) { const ideas = PLANS.filter(p => !p.approved); if (ideas.length) throw new Error(`Prices not approved yet: ${ideas.map(p => p.name).join(', ')}. See src/plans.ts.`) }
  const existing = (await stripe.prices.list({ lookup_keys: PLANS.map(p => lookupKey(p)), active: true, limit: 100 })).data
  for (const plan of PLANS) {
    const key = lookupKey(plan), found = existing.find(p => p.lookup_key === key)
    if (found) {
      if (found.metadata.app !== TAG.app || found.unit_amount !== plan.cents || found.currency !== 'usd') throw new Error(`${key} exists in Stripe with other details. Raise its version in src/plans.ts.`)
      items.push({ product: typeof found.product === 'string' ? found.product : found.product.id, prices: [found.id] }); log.push(`Already there: ${key}`)
      // A plan may get a new name. What people pay, and everything they have bought, stays as it is.
      const product = await stripe.products.retrieve(items.at(-1)!.product)
      if (product.name !== plan.name || product.statement_descriptor !== DESCRIPTOR) { log.push(`${apply ? 'Renamed' : 'Would rename'}: ${product.name} to ${plan.name}`); if (apply) await stripe.products.update(product.id, { name: plan.name, description: plan.description, statement_descriptor: DESCRIPTOR }) }
      continue
    }
    log.push(`${did}: ${key}, $${(plan.cents / 100).toFixed(2)} a month`)
    if (!apply) continue
    const metadata = { ...TAG, plan: plan.id }
    const product = await stripe.products.create({ name: plan.name, description: plan.description, statement_descriptor: DESCRIPTOR, metadata }, { idempotencyKey: `${key}-product` })
    const price = await stripe.prices.create({ product: product.id, currency: 'usd', unit_amount: plan.cents, recurring: { interval: 'month' }, lookup_key: key, metadata }, { idempotencyKey: `${key}-price` })
    items.push({ product: product.id, prices: [price.id] })
  }
  const door = await portal(stripe)
  if (door) {
    log.push('Already there: customer portal')
    const now = await stripe.billingPortal.configurations.retrieve(door)
    if (now.business_profile.headline !== HEADLINE) { log.push(`${apply ? 'Renamed' : 'Would rename'}: customer portal`); if (apply) await stripe.billingPortal.configurations.update(door, { name: 'TLK.ai Books', business_profile: { headline: HEADLINE } }) }
  }
  else {
    log.push(`${did}: customer portal`)
    if (apply) await stripe.billingPortal.configurations.create({ name: 'TLK.ai Books', metadata: TAG, default_return_url: returnUrl, business_profile: { headline: HEADLINE },
      features: { invoice_history: { enabled: true }, payment_method_update: { enabled: true }, customer_update: { enabled: true, allowed_updates: ['email', 'address', 'tax_id'] }, subscription_cancel: { enabled: true, mode: 'at_period_end' },
        subscription_update: { enabled: true, default_allowed_updates: ['price'], proration_behavior: 'create_prorations', products: items } } })
  }
  return log
}
/** The account's default portal shows another brand, so Audre has its own. */
export async function portal(stripe: Stripe): Promise<string | undefined> {
  for await (const c of stripe.billingPortal.configurations.list({ active: true, limit: 100 })) if (c.metadata?.app === TAG.app) return c.id
  return undefined
}

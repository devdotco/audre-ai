// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Plans, from the same list that checkout and Stripe are set up from, so there is one place to change a price.
 * Buying is offered only while the hosted service says a plan is for sale. It checks each price against Stripe every minute.
 */
import { PLANS } from '../../billing/src/plans.ts'

const CLOUD = process.env.AUDRE_CLOUD_URL?.replace(/\/$/, '')
export interface Offer { id: string; name: string; cents: number; hours: number; storageGigabytes: number; /** Where to choose it, if it can be bought. */ buy?: string }
export const money = (cents: number) => `$${(cents / 100).toFixed(2)}`
/** An 80,000-word book is about 480,000 characters, at the 55,500 an hour we measured. */
export const books = (hours: number) => Math.floor(hours / (480_000 / 55_500))

export async function offers(): Promise<Offer[]> {
  let selling: Offer[] = []
  if (CLOUD) try {
    const r = await fetch(`${CLOUD}/api/v1/plans`, { next: { revalidate: 60 }, signal: AbortSignal.timeout(5000) }), { plans } = await r.json() as { plans: Offer[] }
    if (r.ok) selling = plans.filter(p => Number.isInteger(p.cents) && p.cents > 0)
  } catch { /* Nothing can be bought while the service cannot be reached. */ }
  return PLANS.map(({ id, name, cents, hours, storageGigabytes }) => { const now = selling.find(p => p.id === id); return now ? { id, name, cents: now.cents, hours: now.hours, storageGigabytes: now.storageGigabytes, buy: `${CLOUD}/#/settings` } : { id, name, cents, hours, storageGigabytes } })
}

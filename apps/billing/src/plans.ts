// SPDX-License-Identifier: AGPL-3.0-only

/** `approved: false` means the price is only an idea. Live prices cannot be created, and live checkout is refused, until the owner changes it. Both were approved on 2026-12-28. */
export interface Plan { id: string; name: string; description: string; cents: number; approved: boolean; hours: number; storageGigabytes: number }
export const PLANS: Plan[] = [
  { id: 'cloud', name: 'Audre Cloud', description: 'About 50 hours of hosted listening a month, sync and 5 GB of storage', cents: 799, approved: true, hours: 50, storageGigabytes: 5 },
  { id: 'pro', name: 'Audre Pro', description: 'About 100 hours of hosted listening a month, sync and 20 GB of storage', cents: 1499, approved: true, hours: 100, storageGigabytes: 20 },
]
/** Changing a price needs a new version here: Stripe prices cannot be edited. */
export const lookupKey = (plan: Plan) => `audre_${plan.id}_monthly_v1`
export const planFor = (key: string | null | undefined) => PLANS.find(p => lookupKey(p) === key)

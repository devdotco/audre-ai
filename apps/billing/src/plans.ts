// SPDX-License-Identifier: AGPL-3.0-only

/** `approved: false` means the price is only an idea. Live prices cannot be created, and live checkout is refused, until the owner changes it. Both were approved on 2026-12-28. */
export interface Plan { id: string; name: string; description: string; cents: number; approved: boolean; hours: number; storageGigabytes: number }
export const PLANS: Plan[] = [
  { id: 'cloud', name: 'TLK.ai Books', description: 'About 50 hours of hosted listening a month, sync and 5 GB of storage', cents: 799, approved: true, hours: 50, storageGigabytes: 5 },
  { id: 'pro', name: 'TLK.ai Books Pro', description: 'About 100 hours of hosted listening a month, sync and 20 GB of storage', cents: 1499, approved: true, hours: 100, storageGigabytes: 20 },
]
/** Changing a price needs a higher version here: Stripe prices cannot be edited. */
const VERSION = 1
export const lookupKey = (plan: Plan, version = VERSION) => `audre_${plan.id}_monthly_v${version}`
/** Every key a plan has had. People who pay an older price still have the plan. */
export const lookupKeys = (plan: Plan, version = VERSION) => Array.from({ length: version }, (_, i) => lookupKey(plan, i + 1))
export const planFor = (key: string | null | undefined) => { const id = /^audre_(\w+)_monthly_v\d+$/.exec(key ?? '')?.[1]; return PLANS.find(p => p.id === id) }

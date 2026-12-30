// SPDX-License-Identifier: AGPL-3.0-only
import { serve } from '@hono/node-server'
import { Billing, checkAccount, connect, createBillingApp, readConfig, setup } from './index.ts'

const [command = 'serve', flag] = process.argv.slice(2)
try {
  const config = readConfig(process.env), stripe = connect(config.secretKey)
  await checkAccount(stripe, config.accountId)
  if (command === 'setup') { for (const line of await setup(stripe, { apply: flag === '--apply', live: config.live, returnUrl: config.returnUrl })) console.log(line); if (flag !== '--apply') console.log('Nothing was changed. Add --apply to create these.') }
  else {
    const billing = new Billing(stripe, config)
    if (command === 'reconcile') { console.log(`${await billing.reconcile()} subscriptions corrected.`); billing.close() }
    else if (command === 'serve') {
      const port = Number(process.env.AUDRE_BILLING_PORT ?? 4760)
      serve({ fetch: createBillingApp(billing, config.token).fetch, hostname: process.env.AUDRE_BILLING_HOST ?? '127.0.0.1', port }, () => console.log(`Audre billing on port ${port}, ${config.live ? 'LIVE' : 'test'} mode, checkout ${config.open ? 'open' : 'closed'}`))
      const check = async () => { try { await billing.poll() } catch (e) { console.error(`[billing] could not check Stripe: ${(e as Error).name}`) } finally { setTimeout(check, 60_000) } }
      void check()
      if (!config.open) billing.closeCheckouts().then(n => { if (n) console.log(`${n} open pages for paying were closed.`) }, e => console.error(`[billing] could not close pages for paying: ${(e as Error).name}`))
    } else throw new Error('Commands: serve, setup [--apply], reconcile')
  }
} catch (e) { console.error((e as Error).message); process.exitCode = 1 }

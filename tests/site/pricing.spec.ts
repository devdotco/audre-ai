// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { PLANS } from '../../apps/billing/src/plans.ts'

test('Pricing sits between Developers and Resources, and a plan can be chosen only while it is for sale', async ({ page, request }) => {
  await expect.poll(async () => (await request.get('/pricing')).text(), { timeout: 15_000 }).toContain('Choose TLK.ai Books')
  await page.goto('/'); const menu = page.getByRole('navigation', { name: 'Main', exact: true }); expect(await menu.locator(':scope > a, :scope > details > summary').allInnerTexts()).toEqual(['Product', 'Open source', 'Cloud', 'Developers', 'Pricing', 'Resources'])
  await menu.getByRole('link', { name: 'Pricing' }).click(); await expect(page).toHaveURL('/pricing')
  const plans = page.getByRole('region', { name: 'Plans' }); for (const p of PLANS) await expect(plans).toContainText(`$${(p.cents / 100).toFixed(2)} a month`)
  await expect(plans.getByRole('link', { name: 'Choose TLK.ai Books' })).toHaveAttribute('href', 'http://127.0.0.1:4799/#/settings')
  await expect(plans.getByRole('link', { name: 'Choose TLK.ai Books Pro' })).toHaveCount(0); await expect(plans.getByText('Not for sale right now')).toHaveCount(1); await expect(page.getByText('The paid plans cannot be bought right now.')).toHaveCount(0)
})
test('the status page says whether the hosted service answers now', async ({ page, request }) => {
  await page.goto('/status'); await expect(page.locator('.notice')).toHaveText(/^TLK.ai Books is working\. Checked at \d+:\d\d [AP]M UTC\.$/)
  expect((await request.get('/status')).headers()['cache-control']).toMatch(/no-store/); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
})
for (const [colorScheme, width] of [['light', 1280], ['dark', 1280], ['light', 980], ['light', 360]] as const) test(`the pricing page fits and is accessible, ${colorScheme} at ${width}`, async ({ browser }) => {
  const page = await (await browser.newContext({ colorScheme, viewport: { width, height: 800 }, baseURL: 'http://localhost:4796' })).newPage(); await page.goto('/pricing')
  await expect(page.getByRole('rowheader', { name: 'Largest file' })).toBeAttached()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  // The menu stays on one line.
  if (width > 940) expect(await page.locator('.top').evaluate(e => e.getBoundingClientRect().height)).toBeLessThan(80)
  const { violations } = await new AxeBuilder({ page }).analyze(); expect(violations.map(v => `${v.id} ${v.nodes[0]!.target}`)).toEqual([])
})

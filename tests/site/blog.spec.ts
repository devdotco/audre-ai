// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

test('an article written in Payload appears without a rebuild, in the list and the sitemap', async ({ request }) => {
  const seen = (path: string, text: string) => expect.poll(async () => (await request.get(path)).text(), { timeout: 15_000 }).toContain(text)
  await seen('/blog', 'Listening on a walk'); await seen('/sitemap.xml', 'https://audre.ai/blog/listening-on-a-walk')
  const map = await (await request.get('/sitemap.xml')).text(); expect(map).not.toContain('hidden-from-search'); expect(map).toContain('/blog/did-it-read-every-word')
  expect(await (await request.get('/blog')).text()).toContain('Did it read every word')
})
for (const [colorScheme, width] of [['light', 1280], ['dark', 1280], ['light', 360]] as const) test(`an article is complete and accessible, ${colorScheme} at ${width}`, async ({ browser }) => {
  const page = await (await browser.newContext({ colorScheme, viewport: { width, height: 800 }, baseURL: 'http://localhost:4796' })).newPage(), problems: string[] = []
  page.on('request', r => { if (!/^(http:\/\/localhost:4796|data:)/.test(r.url())) problems.push(r.url()) }); page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
  await page.goto('/blog/listening-on-a-walk'); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Listening on a walk')
  await expect(page.getByRole('link', { name: 'a voice you like' })).toHaveAttribute('href', '/voices'); await expect(page.getByText('Writes for tests.')).toBeVisible(); await expect(page.getByRole('img', { name: 'A bar' })).toBeVisible()
  await expect(page.locator('.prose').getByRole('link', { name: 'source (opens in a new tab)' })).toHaveAttribute('target', '_blank')
  const inside = page.getByRole('img', { name: 'Headphones', exact: true }); await inside.scrollIntoViewIfNeeded(); await expect.poll(() => inside.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  if (width > 1000) await expect(page.getByRole('navigation', { name: 'On this page' }).getByRole('link')).toHaveText(['Choose a book', 'Numbers', 'A chart'])
  // Axe does not look inside a chart. Its letters are dark, so they need a light ground, and enough size on a phone.
  const chart = await page.locator('.chart svg').evaluate(s => ({ ground: getComputedStyle(s).backgroundColor, letters: s.querySelector('text')!.getBoundingClientRect().height })); if (colorScheme === 'dark') expect(chart.ground).toBe('rgb(247, 248, 248)'); expect(chart.letters).toBeGreaterThan(9)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  const { violations } = await new AxeBuilder({ page }).analyze(); expect(violations.map(v => `${v.id} ${v.nodes[0]!.target}`)).toEqual([]); expect(problems).toEqual([])
})
test('a phone gets the smaller copy of a picture, and the text does not jump', async ({ browser }) => {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 800 }, baseURL: 'http://localhost:4796' })).newPage(), got: string[] = []; page.on('request', r => { if (r.url().includes('/blog/media/')) got.push(r.url().split('/').at(-1)!) })
  await page.goto('/blog/listening-on-a-walk'); const lead = page.locator('img.lead'), inside = page.locator('.prose img'), both = 'desk-400x210.png 400w, desk.png 1200w'
  for (const i of [lead, inside]) { expect((await i.getAttribute('srcset'))!.replaceAll('/blog/media/', '')).toBe(both); await expect(i).toHaveAttribute('height', '630') }
  await expect(lead).toHaveAttribute('fetchpriority', 'high'); await inside.scrollIntoViewIfNeeded(); await expect.poll(() => inside.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  expect(new Set(got)).toEqual(new Set(['desk-400x210.png']))
})
test('nothing harmful survives from an article, and pictures are only pictures', async ({ page, request }) => {
  await page.goto('/blog/misbehaving'); const prose = page.locator('.prose'); await expect(prose).toContainText('Safe words.'); await expect(page).toHaveTitle('Misbehaving | Audre')
  expect(await prose.innerHTML()).not.toMatch(/<(script|iframe|form|input|img)|onclick|javascript:/)
  for (const path of ['/blog/no-such-article', '/blog/media/page.png', '/blog/media/missing.png', '/blog/media/logo.svg', '/blog/media/..%2F..%2Fposts']) expect((await request.get(path)).status(), path).toBe(404)
  expect(await (await request.get('/blog/hidden-from-search')).text()).toContain('noindex')
})

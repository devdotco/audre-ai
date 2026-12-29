// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'

/** The reader inside the page. Its sound element is not in the document, so playing is judged by the controls and the marked sentence. */
async function reader(page: Page, path = '/') {
  await page.goto(path); const frame = page.locator('.live iframe'); await frame.scrollIntoViewIfNeeded()
  const r = frame.contentFrame(); await expect(r.locator('.current')).toBeVisible(); return r
}
test('the reader on the homepage plays, moves on by itself and starts from any sentence', async ({ page }) => {
  const audio: string[] = [], problems: string[] = []
  page.on('request', q => { if (q.url().includes('/demo/audio/')) audio.push(q.url().split('/').at(-1)!); if (!/^(http:\/\/localhost:4796|data:|blob:)/.test(q.url())) problems.push(q.url()) })
  page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) }); page.on('pageerror', e => problems.push(e.message))
  const r = await reader(page); await expect(r.locator('.current')).toHaveText('Chapter 5'); expect(audio).toEqual([])
  const before = await page.evaluate(() => scrollY)
  await r.getByRole('button', { name: 'Play', exact: true }).click(); await expect(r.locator('.current')).toContainText('dreary night of November'); expect(audio[0]).toBe('audre-frankenstein-0.mp3')
  await r.getByText('Beautiful!', { exact: true }).click(); await expect(r.locator('.current')).toHaveText('Beautiful!'); await expect(r.locator('.current')).toHaveText('Great God!')
  await r.getByRole('button', { name: 'Pause' }).click(); expect(await page.evaluate(() => scrollY)).toBe(before)
  // The marked sentence is on screen inside the reader.
  await expect.poll(() => r.locator('.current').evaluate(e => { const b = e.getBoundingClientRect(); return b.top > 50 && b.bottom < innerHeight })).toBe(true)
  expect(problems).toEqual([])
})
test('voices, notes, search, the library and honest limits', async ({ page }) => {
  const r = await reader(page, '/ai-book-reader')
  await r.getByRole('button', { name: 'Audre', exact: true }).click(); await expect(r.locator('.voices').first().locator('li')).toHaveCount(4); await r.locator('.pick', { hasText: 'Emma' }).click(); await expect(r.locator('.pick', { hasText: 'Emma' })).toHaveAttribute('aria-pressed', 'true')
  const asked = page.waitForRequest(/af_heart-sample\.mp3/); await r.getByRole('button', { name: 'Hear Heart' }).click(); await asked; await r.getByRole('button', { name: 'Close' }).click()
  const spoken = page.waitForRequest(/bf_emma-frankenstein-0\.mp3/); await r.getByRole('button', { name: 'Play', exact: true }).click(); await spoken; await r.getByRole('button', { name: 'Pause' }).click()
  await r.getByRole('button', { name: 'Add a bookmark here' }).click(); await expect(r.getByText('Bookmark added.')).toBeVisible()
  await r.getByRole('button', { name: 'Search in this book' }).click(); await r.getByLabel('Search words').fill('glacier'); await r.locator('.passage').first().click(); await expect(r.locator('.now span')).toHaveText('Chapter 10')
  await r.getByRole('button', { name: 'Export audio' }).click(); await r.getByRole('dialog').getByRole('button', { name: /^(Export|Make|Start)/ }).click(); await expect(r.getByRole('alert')).toContainText('works when you run Audre yourself'); await r.getByRole('button', { name: 'Close' }).click()
  await r.getByRole('link', { name: 'Back to the library' }).click(); await expect(r.locator('.books > li')).toHaveCount(3)
  await r.getByRole('button', { name: 'Edit The Time Machine' }).click(); await r.getByRole('link', { name: 'Download the original file' }).click(); await expect(r.getByText('Downloads work when you run Audre yourself')).toBeVisible(); await r.getByRole('button', { name: 'Close' }).click()
  await r.getByRole('link', { name: /Alice/ }).click(); await expect(r.locator('.current')).toHaveText('Down the Rabbit-Hole')
  expect(await page.evaluate(() => localStorage.length)).toBe(0); expect(new URL(page.url()).pathname).toBe('/ai-book-reader')
})
for (const [scheme, width] of [['light', 1280], ['dark', 1280], ['light', 360]] as const) test(`the reader is accessible, ${scheme} at ${width}`, async ({ browser }) => {
  const page = await (await browser.newContext({ colorScheme: scheme, viewport: { width, height: 800 }, baseURL: 'http://localhost:4796' })).newPage(), r = await reader(page)
  expect(await r.locator('html').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
  const { violations } = await new AxeBuilder({ page }).include(['.live iframe', 'body']).analyze(); expect(violations.map(v => `${v.id} ${v.nodes[0]!.target}`)).toEqual([])
})

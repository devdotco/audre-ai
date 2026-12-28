// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { SITE } from '../../apps/marketing/src/site.ts'

const site = join(import.meta.dirname, '../../apps/marketing'), out = join(site, '.next/server/app')
const paths = readdirSync(out, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.html') && !/^_/.test(f)).map(f => f === 'index.html' ? '/' : `/${f.slice(0, -5).replaceAll('\\', '/')}`).sort()
const html = (path: string) => readFileSync(join(out, path === '/' ? 'index.html' : `${path}.html`), 'utf8')

test('every page has its own title, description, address and one main heading', () => {
  expect(paths.length).toBeGreaterThan(38)
  const titles = new Set<string>(), descriptions = new Set<string>()
  for (const p of paths) {
    const h = html(p), title = /<title>(.*?)<\/title>/.exec(h)![1]!, description = /<meta name="description" content="(.*?)"/.exec(h)![1]!
    titles.add(title); descriptions.add(description)
    expect(title.length, p).toBeLessThan(75); expect(h.match(/<h1/g), p).toHaveLength(1); expect(h, p).toContain(`<link rel="canonical" href="https://audre.ai${p === '/' ? '' : p}"`)
  }
  expect(titles.size).toBe(paths.length); expect(descriptions.size).toBe(paths.length)
  expect(html('/')).toContain('<title>Audre.ai - Free AI Audio Reader</title>')
})
test('every link inside the site leads somewhere', () => {
  const broken: string[] = []
  for (const p of paths) for (const [, to] of html(p).matchAll(/(?:href|src|srcSet)="([/#][^"]*)"/g)) {
    const [path, id] = to!.split('#') as [string, string?], target = path || p
    if (paths.includes(target)) { if (id && !html(target).includes(`id="${id}"`)) broken.push(`${p} → ${to}`) }
    else if (![`${site}/public${target.split('?')[0]}`, `${site}/.next${target.split('?')[0]!.replace(/^\/_next/, '')}`].some(existsSync)) { broken.push(`${p} → ${to}`) }
  }
  expect(broken).toEqual([])
})
test('every link to GitHub opens a new tab, and says so', () => {
  let count = 0
  for (const p of paths) for (const [tag, inside] of html(p).matchAll(/<a [^>]*href="https:\/\/github\.com\/[^>]*>(.*?)<\/a>/g)) { count++; expect(tag, p).toContain('target="_blank"'); expect(tag, p).toContain('rel="noopener"'); expect(inside, p).toContain('opens in a new tab') }
  expect(count).toBeGreaterThan(paths.length - 1)
})
test('the unfinished site stays out of search, and links to the source only when people can open it', () => {
  const live = process.env.AUDRE_SITE_LIVE === '1'
  for (const p of paths) { expect(html(p).includes('content="noindex'), p).toBe(!live); const linked = (html(p).match(/href="https:\/\/github\.com\/devdotco\/audre-ai"/g) ?? []).length; if (live && !SITE.sourcePublic) expect(linked, p).toBe(0); else expect(linked, p).toBeGreaterThan(0) }
  expect(readFileSync(join(out, 'robots.txt.body'), 'utf8')).toContain(live ? 'Allow: /' : 'Disallow: /')
})
test('the sample plays, follows the text, and changes voice in place', async ({ page }) => {
  // The reader further down has its own audio, so look only at this one.
  await page.goto('/'); await expect(page.locator('.passage .now')).toHaveCount(0)
  await page.getByRole('button', { name: /Play the sample/ }).click(); await expect(page.locator('.passage .now')).toContainText('Alice was beginning')
  await page.getByText('Suddenly a White Rabbit').click(); await expect(page.locator('.passage .now')).toContainText('White Rabbit')
  await page.getByRole('button', { name: /George/ }).click(); await expect(page.locator('audio')).toHaveAttribute('src', '/samples/bm_george.mp3')
  await expect.poll(() => page.locator('audio').evaluate((a: HTMLAudioElement) => !a.paused && a.currentTime)).toBeGreaterThan(5.5)
  await expect(page.locator('.passage .now')).toContainText('White Rabbit')
  await page.getByRole('button', { name: 'Pause' }).click(); await page.getByLabel('Position in the sample').fill('15'); await expect(page.locator('.passage .now')).toContainText('nothing so very remarkable')
})
test('the speech box uses the real rules', async ({ page }) => {
  await page.goto('/'); await expect(page.locator('output')).toHaveText('Doctor Lee paid 4 dollars and 50 cents for it in 19 oh 5.')
  await page.getByLabel('What the page says').fill('It grew 5% [3].'); await expect(page.locator('output')).toHaveText('It grew 5 percent.')
})
test('menus work from the keyboard and on a phone', async ({ page }) => {
  await page.goto('/'); const menu = page.locator('.wide details').first(); await menu.locator('summary').focus(); await page.keyboard.press('Enter'); await expect(menu.getByRole('link', { name: /Voices/ })).toBeVisible()
  await page.keyboard.press('Escape'); await expect(menu.getByRole('link', { name: /Voices/ })).toBeHidden()
  await page.setViewportSize({ width: 360, height: 740 }); await page.getByText('Menu', { exact: true }).click(); await page.locator('.small').getByRole('link', { name: /Self-host/ }).click(); await expect(page).toHaveURL('/self-hosted')
})
// Four groups, so the pages are checked side by side.
for (let group = 0; group < 4; group++) test(`accessible, no sideways scrolling and nothing from elsewhere, group ${group + 1}`, async ({ browser }) => {
  // Over 30 page checks each. A small CI machine needs more time.
  test.setTimeout(150_000)
  const problems: string[] = []
  for (const [colorScheme, width] of [['light', 1280], ['dark', 1280], ['light', 360]] as const) {
    const page = await (await browser.newContext({ colorScheme, viewport: { width, height: 800 }, reducedMotion: 'reduce', baseURL: 'http://localhost:4793' })).newPage()
    page.on('request', r => { if (!/^(http:\/\/localhost:4793|data:)/.test(r.url())) problems.push(`asks for ${r.url()}`) }); page.on('pageerror', e => problems.push(e.message)); page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
    for (const p of paths.filter((_, i) => i % 4 === group)) {
      await page.goto(p)
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${p} scrolls sideways at ${width}`)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
      for (const v of violations) problems.push(`${p} ${colorScheme} ${width}: ${v.id} ${v.nodes[0]!.target} ${v.nodes[0]!.failureSummary?.split('\n')[1] ?? ''}`)
    }
  }
  expect(problems).toEqual([])
})

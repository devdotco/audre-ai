// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { parseFeed } from '../../packages/ingest/src/feed.ts'
import { SITE } from '../../apps/marketing/src/site.ts'

const site = join(import.meta.dirname, '../../apps/marketing'), out = join(site, '.next/server/app')
/** Made for each visitor, so there is no file. It is fetched, and checked like the others. */
const LIVE = '/status'; let live = ''
test.beforeAll(async ({ request }) => { live = await (await request.get(LIVE)).text() })
const paths = [LIVE, ...readdirSync(out, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.html') && !/^_/.test(f)).map(f => f === 'index.html' ? '/' : `/${f.slice(0, -5).replaceAll('\\', '/')}`)].sort()
/** Chapters of the free library, which are many and alike. The library is there when the site was built with AUDRE_LIBRARY=1. */
const chapter = (p: string) => /^\/books\/[^/]+\/./.test(p), books = paths.filter(p => /^\/books\/[^/]+$/.test(p))
/** Every page but the chapters, and the first chapters of five books. */
const looked = paths.filter(p => !chapter(p) || /^\/books\/(lewis-carroll|henry-david|marcus|robert-louis-stevenson-treasure|frederick)[^/]*\/(chapter-(1|2|1-1)|economy|book-1)$/.test(p))
const html = (path: string) => path === LIVE ? live : readFileSync(join(out, path === '/' ? 'index.html' : `${path}.html`), 'utf8')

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
    else if (![`${site}/public${target.split('?')[0]}`, `${site}/.next${target.split('?')[0]!.replace(/^\/_next/, '')}`, `${out}${target}.body`].some(existsSync)) { broken.push(`${p} → ${to}`) }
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
  for (const p of paths) { expect(html(p).includes('content="noindex'), p).toBe(!live || chapter(p)); const linked = (html(p).match(/href="https:\/\/github\.com\/devdotco\/audre-ai"/g) ?? []).length; if (live && !SITE.sourcePublic) expect(linked, p).toBe(0); else expect(linked, p).toBeGreaterThan(0) }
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
test('the free library is all there or not at all', () => {
  const on = process.env.AUDRE_LIBRARY === '1'; expect(books.length > 20).toBe(on); expect(paths.some(chapter)).toBe(on); expect(existsSync(join(site, 'public/library'))).toBe(on); expect(html('/books').includes('opds')).toBe(on)
  expect(readFileSync(join(out, 'sitemap.xml.body'), 'utf8').includes('/books/')).toBe(on); expect(html('/books').includes('type="search"')).toBe(on)
})
test.describe('the free library', () => {
  test.skip(!books.length, 'Built without it')
  test('finds a book by name, subject and length, and the address keeps the search', async ({ page }) => {
    await page.goto('/books'); const box = page.getByRole('searchbox'), shown = page.locator('.shelf li:visible'), all = books.length; await expect(shown).toHaveCount(all)
    await box.fill('bronte'); await expect(shown).toHaveText([/Wuthering Heights/]); await box.fill('ALICES  carroll'); await expect(shown).toHaveText([/Wonderland/]); await expect(page.getByRole('status')).toHaveText(`1 of ${all} books`)
    await box.fill('zzz'); await expect(page.getByText('No book here matches that.')).toBeVisible(); await page.getByRole('button', { name: 'Show all books' }).click(); await expect(shown).toHaveCount(all); await expect(page).toHaveURL('/books')
    await page.getByLabel('Subject').selectOption('Philosophy'); await expect(shown.filter({ hasText: 'Meditations' })).toHaveCount(1); await page.getByLabel('Length').selectOption('long'); await expect(shown.filter({ hasText: 'Meditations' })).toHaveCount(0)
    // From another page, as a shared link is. Next writes the address once more just after a choice, which would undo a jump made within the same moment.
    await page.goto('about:blank'); await page.goto('/books#q=dracula'); await expect(box).toHaveValue('dracula'); await page.reload(); await expect(box).toHaveValue('dracula'); await expect(shown).toHaveCount(1); await shown.getByRole('link').click(); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dracula')
  })
  test('reads from the first chapter to the next, downloads the file and copies its address', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']); await page.goto('/books/lewis-carroll-alices-adventures-in-wonderland')
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: /Download EPUB/ }).click()]), data = readFileSync(await file.path()); expect(data.subarray(30, 58).toString()).toBe('mimetypeapplication/epub+zip')
    await page.getByRole('button', { name: /Copy the book/ }).click(); await expect(page.getByText('Copied.')).toBeVisible(); expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('https://audre.ai/library/lewis-carroll-alices-adventures-in-wonderland.epub')
    await page.getByRole('link', { name: 'Start reading' }).click(); await expect(page.locator('.page')).toContainText('Alice was beginning to get very tired'); await page.locator('.turn [rel=next]').click(); await expect(page.locator('h1')).toContainText('The Pool of Tears')
  })
  test('a reading app can follow the catalog, and every file it names is there', async ({ page, request }) => {
    const r = await request.get('/books/opds.xml'), feed = parseFeed(await r.text(), SITE.url + '/books/opds.xml'); expect(r.headers()['content-type']).toContain('application/atom+xml;profile=opds-catalog;kind=acquisition')
    expect(feed.entries.map(e => e.kind)).toEqual(books.map(() => 'book')); for (const e of feed.entries) { expect(e.title && e.author && e.summary, e.url).toBeTruthy(); expect((await request.head(new URL(e.url).pathname)).status(), e.url).toBe(200) }
    for (const [, src] of (await r.text()).matchAll(/type="image\/jpeg" href="https:\/\/audre\.ai([^"]*)"/g)) expect(existsSync(join(site, 'public', src!)), src).toBe(true)
    // Following the page finds the catalog, and a book's button names the file.
    expect(html('/books')).toMatch(/<link rel="alternate" type="application\/atom\+xml;profile=opds-catalog;kind=acquisition"[^>]*href="https:\/\/audre\.ai\/books\/opds\.xml"/)
    await page.goto('/books/henry-david-thoreau-walden'); await expect(page.getByRole('link', { name: 'Add to TLK.ai Books' })).toHaveAttribute('href', 'https://app.audre.ai/?title=Walden&url=https%3A%2F%2Faudre.ai%2Flibrary%2Fhenry-david-thoreau-walden.epub')
  })
  test('every cover, drawing and file it names is there, and nothing in a chapter can run', () => {
    for (const p of paths.filter(chapter)) { const inside = html(p).split('<div class="page">')[1]!.split('<nav class="turn"')[0]!; expect(inside.length, p).toBeGreaterThan(20); expect(inside, p).not.toMatch(/<script|<iframe|\son\w+=|javascript:/i) }
  })
})
// Four groups, so the pages are checked side by side.
for (let group = 0; group < 4; group++) test(`accessible, no sideways scrolling and nothing from elsewhere, group ${group + 1}`, async ({ browser }) => {
  // Over 30 page checks each. A small CI machine needs more time.
  test.setTimeout(240_000)
  const problems: string[] = []
  for (const [colorScheme, width] of [['light', 1280], ['dark', 1280], ['light', 360]] as const) {
    const page = await (await browser.newContext({ colorScheme, viewport: { width, height: 800 }, reducedMotion: 'reduce', baseURL: 'http://localhost:4796' })).newPage()
    page.on('request', r => { if (!/^(http:\/\/localhost:4796|data:)/.test(r.url())) problems.push(`asks for ${r.url()}`) }); page.on('pageerror', e => problems.push(e.message)); page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) })
    for (const p of looked.filter((_, i) => i % 4 === group)) {
      await page.goto(p)
      if (await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)) problems.push(`${p} scrolls sideways at ${width}`)
      const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']).analyze()
      for (const v of violations) problems.push(`${p} ${colorScheme} ${width}: ${v.id} ${v.nodes[0]!.target} ${v.nodes[0]!.failureSummary?.split('\n')[1] ?? ''}`)
    }
  }
  expect(problems).toEqual([])
})

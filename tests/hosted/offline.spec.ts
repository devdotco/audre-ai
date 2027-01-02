// SPDX-License-Identifier: AGPL-3.0-only
/** Listening without a connection, and what else happens around a book. With the real voice and a real browser. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { opds } from '../../packages/catalog/src/opds.ts'
import { parseFeed } from '../../packages/ingest/src/feed.ts'
import { SCAN, pdf, scan } from '../../packages/ingest/test/fixtures.ts'

const invites = JSON.parse(readFileSync(join(import.meta.dirname, '../../test-results/invites.json'), 'utf8')) as string[], PASSWORD = 'correct horse battery'
async function join_(page: Page, n: number, email: string, path = '') {
  await page.goto(invites[n]!); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PASSWORD); await page.getByLabel(/I understand/).check(); await page.getByLabel(/I accept/).check(); await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'What would you like to hear?' }).waitFor(); if (path) await page.goto(path)
}
async function addText(page: Page, title: string, text: string) { await page.goto('/#/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByLabel('Paste text').fill(text); await page.getByLabel('Title (optional)').fill(title); await page.getByRole('button', { name: 'Add text' }).click(); await page.getByRole('main', { name: 'Text' }).waitFor() }
const cached = (page: Page) => page.evaluate(async () => (await caches.has('audre-books-1')) ? (await (await caches.open('audre-books-1')).keys()).map(r => new URL(r.url).pathname) : [])

test('a book saved on this device opens and plays with the network off, and signing out removes it', async ({ page, context }) => {
  await join_(page, 10, 'offline@example.com'); await page.evaluate(() => navigator.serviceWorker.ready); await addText(page, 'Private notes', 'Not saved anywhere.'); expect(await cached(page)).toEqual([])
  await addText(page, 'Lamp', 'The lamp was lit. The kettle was on. Nobody spoke for a long while.'); const address = page.url()
  await page.getByRole('button', { name: 'More' }).click(); await expect(page.getByText(/You have .* left/)).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.getByRole('button', { name: 'Save to this device' }).click(); await expect(page.getByText('Saved on this device')).toBeVisible({ timeout: 20_000 })
  expect((await cached(page)).filter(p => p.includes('/audio'))).toHaveLength(3); await page.goto('/#/'); await expect(page.getByText('On this device')).toHaveCount(1)
  await context.setOffline(true); await page.reload(); await expect(page.getByText('You are offline')).toBeVisible(); await page.getByRole('link', { name: /Lamp/ }).click()
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect(page.locator('.current')).toHaveText(/Nobody spoke/, { timeout: 20_000 }); await expect(page.getByRole('alert')).toHaveCount(0)
  await page.goto('/#/'); await page.getByRole('link', { name: /Private notes/ }).click(); await expect(page.getByRole('alert')).toBeVisible()
  // The place reached offline is sent once there is a connection again.
  await context.setOffline(false); const id = address.split('/').at(-1)!; await expect.poll(async () => (await (await context.request.get(`/api/v1/documents/${id}`)).json()).summary.position).toBe(2)
  await page.goto('/#/settings'); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByRole('heading', { name: 'Open your library' }).waitFor(); expect(await cached(page)).toEqual([]); expect(await page.evaluate(() => localStorage.getItem('audre.kept'))).toBeNull()
})

test('the next book starts by itself, and notes and text can be saved', async ({ page }) => {
  await join_(page, 11, 'queue@example.com'); await addText(page, 'Second', 'The second book began.'); await addText(page, 'First', 'The first book ended.')
  await page.keyboard.press('b'); await page.getByRole('button', { name: 'Bookmarks and notes' }).click(); let saved = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save as a file' }).click(); let file = await saved; expect(file.suggestedFilename()).toBe('First notes.md'); expect(readFileSync(await file.path(), 'utf8')).toContain('> The first book ended.'); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'More' }).click(); saved = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save the text' }).click(); file = await saved; expect(readFileSync(await file.path(), 'utf8')).toBe('First\n\nThe first book ended.\n')
  await page.getByRole('button', { name: 'Up next' }).click(); await page.getByRole('button', { name: 'Add', exact: true }).click(); await expect(page.getByRole('button', { name: 'Take Second off the list' })).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect(page.locator('.now strong')).toHaveText('Second', { timeout: 20_000 }); await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await page.goto('/#/'); await expect(page.getByRole('button', { name: 'Up next', exact: true })).toBeVisible(); await page.keyboard.press('Escape')
})

test('scanned pages are read, and a PDF shows its printed pages', async ({ page }) => {
  await join_(page, 12, 'pages@example.com'); await page.locator('input[type=file][multiple]').waitFor({ state: 'attached', timeout: 1000 }).catch(() => {})
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('input[type=file][multiple]').setInputFiles({ name: 'old.pdf', mimeType: 'application/pdf', buffer: Buffer.from(scan(SCAN)) })
  await page.getByRole('button', { name: 'Read the pictures' }).click(); await expect(page.getByText(/Added\./)).toBeVisible({ timeout: 40_000 }); await expect(page.getByRole('link', { name: /old/ })).toBeVisible()
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('input[type=file][multiple]').setInputFiles({ name: 'two.pdf', mimeType: 'application/pdf', buffer: Buffer.from(pdf([[{ x: 72, y: 600, size: 12, text: 'The first page is here.' }], [{ x: 72, y: 600, size: 12, text: 'The second page is here.' }]])) })
  await page.getByRole('main', { name: 'Text' }).waitFor(); await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: 'Show the original pages' }).click()
  await expect(page.locator('canvas[data-page="1"]')).toBeVisible(); const dark = () => page.locator('canvas').evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i]! < 100 && d[i + 3]! > 200) n++; return n }); expect(await dark()).toBeGreaterThan(100)
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.getByRole('button', { name: 'Next page' }).click(); await expect(page.locator('canvas[data-page="2"]')).toBeVisible(); await page.getByRole('button', { name: 'Listen from this page' }).click(); await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 10_000 })
  await page.getByRole('button', { name: 'More' }).click(); await page.getByRole('button', { name: 'Show the text' }).click(); await expect(page.locator('.current')).toHaveText('The second page is here.')
})

test('a page shared from another app is ready to add, once', async ({ page }) => {
  await join_(page, 13, 'share@example.com', '/?title=An%20article&text=Read%20this%20https%3A%2F%2Fexample.com%2Fstory'); await expect(page.getByLabel('Web address')).toHaveValue('https://example.com/story'); expect(new URL(page.url()).search).toBe('')
  await page.reload(); await expect(page.getByRole('heading', { name: 'What would you like to hear?' })).toBeVisible(); await expect(page.getByLabel('Web address')).toHaveCount(0)
  const m = await (await page.request.get('/app.webmanifest')).json() as { icons: { src: string }[] }; for (const i of m.icons) expect((await page.request.get(i.src)).headers()['content-type']).toMatch(/^image\//)
})

test('the free books open inside the library, and a button on the website adds one', async ({ page }) => {
  // Our website is not asked in a test. The list is the real one, made and read by the real code, and the book is a small one.
  const url = 'https://tlk.ai/books/library/ann-writer-lamp.epub', list = parseFeed(opds([{ id: 'ann-writer-lamp', title: 'Lamp', author: 'Ann Writer', summary: 'A lamp is lit.', language: 'en-US', genres: [], year: 1901, added: '2026-12-30', bytes: 9, cover: false }], 'https://tlk.ai/books', 'https://tlk.ai/books'), 'https://tlk.ai/books/opds.xml'), asked: string[] = []
  await page.route('**/api/v1/feeds/read', r => { asked.push(r.request().postDataJSON().url); return r.fulfill({ json: list }) })
  await page.route('**/api/v1/documents/url', async r => { asked.push(r.request().postDataJSON().url); await r.fulfill({ response: await page.request.post('/api/v1/documents/text', { data: { title: 'Lamp', text: 'The lamp was lit.' }, headers: { origin: 'http://localhost:4793' } }) }) })
  await join_(page, 20, 'free@example.com', `/?${new URLSearchParams({ title: 'Lamp', url })}`); await expect(page.getByLabel('Web address')).toHaveValue(url); expect(asked).toEqual([])
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.screenshot({ path: 'test-results/hosted-offer.png' }); await page.getByRole('button', { name: 'Add this book' }).click(); await expect(page.locator('.current')).toHaveText('The lamp was lit.'); expect(asked).toEqual([url])
  await page.goto('/#/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await expect(page.getByText('Project Gutenberg')).toHaveCount(0); await page.getByRole('link', { name: 'Free books from tlk.ai' }).click()
  await expect(page.getByRole('heading', { name: 'Free books from Audre' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Stop following' })).toHaveCount(0); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.screenshot({ path: 'test-results/hosted-free.png' })
  await page.getByRole('button', { name: 'Get Lamp' }).click(); await expect(page.getByRole('link', { name: 'Listen to Lamp' })).toBeVisible(); expect(asked.slice(1)).toEqual(['https://tlk.ai/books/opds.xml', url]); await page.getByRole('button', { name: 'Back' }).click(); await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible()
})

test('words are found inside every book, and a server can be told about audiobooks', async ({ page }) => {
  await join_(page, 14, 'dev@example.com'); await addText(page, 'Boats', 'The boats left. Nine came home. The harbor slept.'); await addText(page, 'Lamp', 'The lamp was lit.'); await page.goto('/#/')
  await page.getByLabel('Search the library').fill('came home'); await page.getByRole('button', { name: /inside every book/ }).click(); await expect(page.getByText('1 passage')).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.getByRole('link', { name: /Nine came home/ }).click(); await expect(page.locator('.current')).toHaveText('Nine came home.')
  await page.goto('/#/settings'); await page.getByRole('textbox', { name: 'Web address' }).fill('https://example.com/audre'); await page.keyboard.press('Enter'); await expect(page.getByLabel('Signing secret')).toHaveValue(/^whsec_/); await expect(page.getByText('Nothing sent yet')).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([])
  await page.screenshot({ path: 'test-results/hosted-developers.png', fullPage: true }); await page.getByRole('button', { name: 'Remove https://example.com/audre' }).click(); await expect(page.getByText('Nothing sent yet')).toHaveCount(0)
})

test('a passkey opens the library, and a voice of one’s own needs a safe address', async ({ page, context }) => {
  const cdp = await context.newCDPSession(page); await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } })
  await join_(page, 15, 'key@example.com'); await page.goto('/#/settings'); await page.getByRole('button', { name: 'Add a passkey' }).click(); await page.getByLabel('Name').fill('This computer'); await page.getByLabel('Current password').fill(PASSWORD); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByText('Passkey added.')).toBeVisible(); await expect(page.getByText('This computer')).toBeVisible(); await page.screenshot({ path: '.data/look-passkey.png', fullPage: true })
  await page.getByRole('button', { name: 'Connect a service' }).click(); for (const [label, value] of [['Name', 'Mine'], ['Address', 'https://127.0.0.1/v1'], ['Model', 'm'], ['Voices, separated by commas', 'sol'], ['API key', 'k']] as const) await page.getByLabel(label, { exact: true }).fill(value); await page.getByLabel(/servers send the text/).check(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.getByRole('button', { name: 'Add service' }).click(); await expect(page.getByRole('alert').first()).toContainText('Mine could not be reached. Nothing was saved.')
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await expect(page.getByRole('button', { name: 'Sign in with a passkey' })).toBeVisible(); expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]); await page.screenshot({ path: '.data/look-signin.png' }); await page.getByRole('button', { name: 'Sign in with a passkey' }).click(); await expect(page.getByText('Signed in as key@example.com')).toBeVisible()
  await page.getByRole('button', { name: 'Remove passkey This computer' }).click(); await expect(page.getByText('Passkey removed.')).toBeVisible(); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByRole('button', { name: 'Sign in with a passkey' }).click(); await expect(page.getByText('does not open an account here')).toBeVisible()
})

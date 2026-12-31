// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { epub, SCAN, scan } from '../../packages/ingest/test/fixtures.ts'

// Opening of Alice's Adventures in Wonderland (1865), public domain worldwide.
const BOOK = `# Down the Rabbit-Hole

Alice was beginning to get very tired of sitting by her sister on the bank. She had nothing to do. Once or twice she had peeped into the book her sister was reading. It had no pictures or conversations in it.

So she was considering in her own mind. Suddenly a White Rabbit with pink eyes ran close by her.

| Drink | Size |
|-|-|
| Bottle | Small |

# The Pool of Tears

Curiouser and curiouser! cried Alice. Good-bye, feet!
`
const outside: string[] = []
test.beforeEach(({ page }) => { page.on('request', r => { if (!/^(http:\/\/localhost:4791|blob:|data:)/.test(r.url())) outside.push(r.url()) }) })
test.afterEach(() => { expect(outside, 'no request may leave this computer').toEqual([]) })
const at = (page: Page) => page.locator('.current').getAttribute('data-s').then(Number)

test('import, listen, resume after a reload, and take notes', async ({ page }) => {
  await page.goto('/'); await expect(page).toHaveTitle('Audre.ai - Free AI Audio Reader')
  await expect(page.getByRole('heading', { name: 'What would you like to hear?' })).toBeVisible()
  await page.getByRole('button', { name: 'Add something to read' }).click()
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'alice.md', mimeType: 'text/markdown', buffer: Buffer.from(BOOK) })
  await expect(page.getByRole('heading', { name: 'Down the Rabbit-Hole' })).toBeVisible()
  const t = Date.now(); await page.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(page.locator('.play')).toHaveAttribute('aria-busy', 'false', { timeout: 20_000 }); console.log(`first audio after ${Date.now() - t} ms`)
  await expect.poll(() => at(page), { timeout: 30_000 }).toBeGreaterThanOrEqual(2)
  await page.getByRole('button', { name: 'Pause' }).click(); const place = await at(page)
  await page.waitForTimeout(700); expect(await at(page)).toBe(place)
  await page.keyboard.press('b'); await expect(page.getByText('Bookmark added.')).toBeVisible(); await page.keyboard.press('h')
  await expect(page.locator('.lit')).toHaveCount(1)
  await page.reload(); await expect.poll(() => at(page)).toBe(place); await expect(page.locator('.lit')).toHaveCount(1)
  await page.getByRole('button', { name: 'Bookmarks and notes' }).click(); await page.getByLabel('Note', { exact: true }).first().fill('Remember this'); await page.keyboard.press('Tab'); await page.keyboard.press('Escape')
  await page.reload(); await page.getByRole('button', { name: 'Bookmarks and notes' }).click(); await expect(page.getByLabel('Note', { exact: true }).first()).toHaveValue('Remember this')
})
test('tables are skipped, chapters turn by themselves, and the end is the end', async ({ page }) => {
  await page.goto('/'); await page.getByRole('link', { name: /Down|alice/i }).first().click()
  await page.getByLabel('Playback speed').selectOption('3'); await page.getByText('Suddenly a White Rabbit').click()
  await expect(page.locator('.current')).toContainText('The Pool of Tears', { timeout: 30_000 })
  await expect(page.locator('.current')).toContainText('Good-bye, feet!', { timeout: 30_000 })
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 }); await expect(page.getByRole('alert')).toHaveCount(0)
})
test('a table is shown as one, a row at a time, and read aloud when asked for', async ({ page, request }) => {
  const text = '# Harbors\n\nThe list follows.\n\n| Harbor | Boats | Cost |\n|---|---|---|\n| Wick | | $5 |\n| Oban | 12 | $7 |\n\nGood night.'
  const { document } = await (await request.post('/api/v1/documents?name=harbors.md', { data: Buffer.from(text) })).json() as { document: { id: string } }
  try {
    await page.goto(`/#/book/${document.id}`); const table = page.getByRole('table'); await expect(table.getByRole('columnheader')).toHaveText(['Harbor', 'Boats', 'Cost']); await expect(page.getByText('Table, not read aloud')).toBeVisible()
    await expect(table.getByRole('row').nth(1).getByRole('cell')).toHaveText(['Wick', '', '$5']); await page.screenshot({ path: '.data/look-table.png' })
    expect((await new AxeBuilder({ page }).include('.table').analyze()).violations).toEqual([])
    await request.patch('/api/v1/settings', { data: { readTables: true } }); await page.reload(); await expect(page.getByText('Table, not read aloud')).toHaveCount(0)
    const asked = page.waitForResponse(r => /sentences\/4\/audio/.test(r.url())); await table.getByRole('cell', { name: 'Oban' }).click(); expect((await asked).status()).toBe(200); await expect(table.getByRole('row').nth(2)).toHaveAttribute('aria-current', 'true')
  } finally { await request.patch('/api/v1/settings', { data: { readTables: false } }); await request.delete(`/api/v1/documents/${document.id}`) }
})
test('a list of references is passed over in both directions, and can be turned on', async ({ page, request }) => {
  const text = '# Findings\n\nLamps are warm.\n\n# References\n\n' + Array.from({ length: 40 }, (_, i) => `[${i + 1}] A. Lamp. On light, part ${i + 1}. 1999.`).join('\n\n') + '\n\n# Afterword\n\nGood night.'
  const { document } = await (await request.post('/api/v1/documents?name=paper.md', { data: Buffer.from(text) })).json() as { document: { id: string } }, asked: number[] = []
  page.on('request', r => { const n = /sentences\/(\d+)\/audio/.exec(r.url())?.[1]; if (n) asked.push(+n) })
  try {
    await page.goto(`/#/book/${document.id}`); await page.getByLabel('Playback speed').selectOption('3'); await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.locator('.current')).toContainText('Good night.', { timeout: 30_000 }); await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 })
    const last = await at(page); expect(asked.every(n => n < 3 || n >= last - 1), `asked for ${asked.join()}`).toBe(true)
    await page.keyboard.press('ArrowLeft'); await expect(page.locator('.current')).toHaveText('Afterword'); await page.keyboard.press('ArrowLeft'); await expect(page.locator('.current')).toHaveText('References')
    await expect(page.getByText('This list of references is not read aloud.')).toBeVisible(); await page.keyboard.press('ArrowRight'); await expect(page.locator('.current')).toHaveText('Afterword')
    await page.keyboard.press('j'); await expect.poll(() => at(page)).toBeLessThan(3)
    await page.goto('/#/settings'); const box = page.getByLabel('Skip lists of references'); await expect(box).toBeChecked(); await box.click(); await expect(page.getByText('Saved.')).toBeVisible()
    await page.goto(`/#/book/${document.id}`); await page.getByRole('button', { name: 'Contents' }).click(); await page.locator('.contents button').nth(1).click(); await page.keyboard.press('ArrowRight'); await expect(page.locator('.current')).toContainText('[1]')
    await expect(page.getByText('This list of references is not read aloud.')).toHaveCount(0)
  } finally { await request.patch('/api/v1/settings', { data: { skipReferences: true } }); await request.delete(`/api/v1/documents/${document.id}`) }
})
test('a footnote and a formula are passed over while listening, and can be turned on', async ({ page, request }) => {
  const html = '<h1>Lamps</h1><p>Lamps are warm.<sup><a href="#n">1</a></sup></p><aside role="doc-footnote" id="n">Mostly, that is.</aside><math display="block"><mi>e</mi><mo>=</mo><mi>m</mi></math><p>Good night.</p>'
  const { document } = await (await request.post('/api/v1/documents?name=note.html', { data: Buffer.from(html) })).json() as { document: { id: string } }, asked: number[] = []
  page.on('request', r => { const n = /sentences\/(\d+)\/audio/.exec(r.url())?.[1]; if (n) asked.push(+n) })
  try {
    await page.goto(`/#/book/${document.id}`); await expect(page.getByText('Note, not read aloud')).toBeVisible()
    const note = +(await page.getByText('Mostly, that is.').getAttribute('data-s'))!; expect(note).toBeGreaterThan(0); await expect(page.getByText('Formula or chart, not read aloud')).toBeVisible()
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await expect(page.locator('.current')).toContainText('Good night.', { timeout: 30_000 }); await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible({ timeout: 15_000 })
    expect(asked, `asked for ${asked.join()}`).not.toContain(note); expect(asked).not.toContain(note + 1)
    await page.keyboard.press('ArrowLeft'); await expect(page.locator('.current')).toContainText('Lamps are warm.')
    await page.goto('/#/settings'); const box = page.getByLabel('Skip footnotes and side notes'); await expect(box).toBeChecked(); await box.click(); await page.getByLabel('Skip formulas and the text of charts').click(); await expect(page.getByLabel('Skip formulas and the text of charts')).not.toBeChecked(); await expect(page.getByText('Saved.')).toBeVisible()
    await page.goto(`/#/book/${document.id}`); await page.getByText('Lamps are warm.').click(); await expect.poll(() => asked.includes(note) && asked.includes(note + 1), { timeout: 30_000 }).toBe(true); await expect(page.getByText('Note, not read aloud')).toHaveCount(0)
  } finally { await request.patch('/api/v1/settings', { data: { skipNotes: true, skipFormulas: true } }); await request.delete(`/api/v1/documents/${document.id}`) }
})
test('search, contents, voice change and seeking', async ({ page, request }) => {
  await page.goto('/'); await page.getByRole('link', { name: /Down|alice/i }).first().click(); await page.getByRole('button', { name: 'Contents' }).click(); await page.locator('.contents button').first().click()
  await expect.poll(() => at(page)).toBe(0); await page.keyboard.press('ArrowRight'); await expect.poll(() => at(page)).toBe(1); await page.keyboard.press('l'); await expect.poll(() => at(page)).toBeGreaterThan(3)
  await page.keyboard.press('/'); await page.getByLabel('Search words').fill('curiouser'); await page.getByRole('button', { name: /curiouser/i }).click(); await expect(page.locator('.current')).toContainText('Curiouser')
  await page.locator('.left .text-button').click(); await page.getByRole('button', { name: /George/ }).first().click(); await page.keyboard.press('Escape'); await expect(page.locator('.left')).toContainText('George')
  const wait = page.waitForResponse(r => r.url().includes('voice=bm_george')); await page.getByRole('button', { name: 'Play', exact: true }).click(); expect((await wait).status()).toBe(200); await request.patch('/api/v1/settings', { data: { voice: 'af_heart' } })
})
test('export a chapter as WAV', async ({ page }) => {
  await page.goto('/'); await page.getByRole('link', { name: /Down|alice/i }).first().click(); await page.getByRole('button', { name: 'Export audio' }).click(); await page.getByLabel('Read').selectOption('chapter'); await page.getByLabel('Format').selectOption('wav')
  await page.getByRole('button', { name: 'Export', exact: true }).click(); const save = page.waitForEvent('download'); await page.getByRole('link', { name: 'Save' }).click({ timeout: 40_000 }); expect((await save).suggestedFilename()).toMatch(/\.wav$/)
})
test('web import fails clearly when offline, and private addresses are refused', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByLabel('Web address').fill('http://192.168.1.1/'); await page.getByRole('button', { name: 'Fetch' }).click(); await expect(page.getByRole('alert')).toContainText('private network')
  if (process.platform === 'darwin') { await page.getByLabel('Web address').fill('http://1.1.1.1/'); await page.getByRole('button', { name: 'Fetch' }).click(); await expect(page.getByRole('alert')).toContainText('could not be reached') }
})

test('a free classic opens at its first chapter, not at the license', async ({ page, request }) => {
  // This server has no internet. The page asks for the real address, and a small stand-in is added instead.
  let asked = ''
  await page.route('**/api/v1/documents/url', async route => { asked = route.request().postDataJSON().url; const r = await request.post('/api/v1/documents?name=classic.md', { data: Buffer.from('# License\n\nRead this first. It is long.\n\n# STORY OF THE DOOR\n\nThe lawyer was a quiet man. He said little.\n') }); await route.fulfill({ status: r.status(), body: await r.body(), contentType: 'application/json' }) })
  await page.goto('/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByText('Or start with a free classic').click(); await page.getByRole('button', { name: /^Get The Strange Case/ }).click()
  await expect(page.locator('.current')).toHaveText(/STORY OF THE DOOR/); expect(asked).toBe('https://www.gutenberg.org/ebooks/43.epub3.images')
})

test('follow a book catalog, open a shelf, get a book, stop following', async ({ page }) => {
  const feed = (title: string, inside: string) => `<feed xmlns="http://www.w3.org/2005/Atom"><title>${title}</title>${inside}</feed>`
  const site = createServer((q, r) => q.url === '/get/1' ? r.writeHead(200, { 'content-type': 'text/plain' }).end('The tide came in. It went out.') : r.writeHead(200, { 'content-type': 'application/atom+xml' }).end(q.url === '/new' ? feed('New books', '<entry><title>Tides</title><author><name>Ann Lee</name></author><link rel="http://opds-spec.org/acquisition" type="text/plain" href="/get/1"/></entry>') : feed('Home shelf', '<entry><title>New books</title><link type="application/atom+xml;profile=opds-catalog" href="/new"/></entry>'))).listen(0, '127.0.0.1')
  await new Promise(done => site.once('listening', done))
  await page.goto('/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByRole('link', { name: /feed|catalog/i }).click()
  await page.getByLabel('Address of the feed').fill(`http://127.0.0.1:${(site.address() as AddressInfo).port}/opds`); await page.getByRole('button', { name: 'Follow' }).click()
  await expect(page.getByRole('heading', { name: 'Home shelf' })).toBeVisible(); await page.getByRole('button', { name: 'Open New books' }).click(); await page.getByRole('button', { name: 'Get Tides' }).click()
  await expect(page.getByRole('status')).toContainText('in your library'); await page.getByRole('link', { name: 'Listen to Tides' }).click(); await expect(page.locator('.current')).toContainText('The tide came in.')
  await page.goto('/#/feeds'); await page.getByRole('button', { name: 'Open Home shelf' }).click(); await page.getByRole('button', { name: 'Stop following' }).click(); await expect(page.getByRole('button', { name: 'Open Home shelf' })).toHaveCount(0)
  site.close()
})

test('put books in a folder, open it, rename it, and empty it', async ({ page, request }) => {
  for (const title of ['Tide tables', 'Knots']) await request.post('/api/v1/documents/text', { data: { title, text: `${title} are here. That is all.` } })
  await page.goto('/')
  for (const title of ['Tide tables', 'Knots']) { await page.getByRole('button', { name: `Edit ${title}` }).click(); await page.getByRole('combobox', { name: 'Folder' }).fill('Sea'); await page.getByRole('button', { name: 'Save' }).click(); await page.locator('dialog[open]').waitFor({ state: 'detached' }) }
  const folders = page.getByRole('navigation', { name: 'Folders' }); await folders.getByRole('button', { name: /^Sea/ }).click(); await expect(page.locator('.books li')).toHaveCount(2)
  await folders.getByRole('button', { name: 'Rename folder' }).click(); await page.getByLabel('Name', { exact: true }).fill('Boats'); await page.getByRole('button', { name: 'Save' }).click(); await expect(folders.getByRole('button', { name: /^Boats/ })).toHaveAttribute('aria-pressed', 'true'); await expect(page.locator('.books li')).toHaveCount(2)
  await folders.getByRole('button', { name: 'Rename folder' }).click(); await page.getByRole('button', { name: 'Remove the folder' }).click(); await expect(folders).toHaveCount(0); await expect(page.getByRole('heading', { name: 'Knots' })).toBeVisible()
})

test('each word is marked as it is spoken, in order, and can be turned off', async ({ page, request }) => {
  const { document: { id } } = await (await request.post('/api/v1/documents/text', { data: { title: 'Words', text: 'Dr. Lee paid $5.20 for the nine small boats [12] in 1999. Then she left.' } })).json()
  await page.goto(`/#/book/${id}`); await page.locator('.current').waitFor()
  await page.evaluate(() => { const seen: string[] = []; (window as any).seen = seen; const look = () => { const word = [...(CSS as any).highlights.get('word') ?? []].join(' '); if (word && word !== seen.at(-1)) seen.push(word); requestAnimationFrame(look) }; look() })
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect.poll(() => page.evaluate(() => (window as any).seen.length), { timeout: 20_000 }).toBeGreaterThan(4); await page.screenshot({ path: 'test-results/word.png' }); await expect(page.locator('.current')).toHaveText('Then she left.', { timeout: 20_000 }); await page.waitForTimeout(1500)
  expect(await page.evaluate(() => (window as any).seen.join(' '))).toBe('Dr. Lee paid $5.20 for the nine small boats in 1999. Then she left.')
  await page.getByRole('button', { name: 'Text and display' }).click(); await page.getByLabel('Mark each word').uncheck(); await page.keyboard.press('Escape'); await page.evaluate(() => { (window as any).seen.length = 0 })
  await page.locator('[data-s="0"]').click(); await page.waitForTimeout(1500); expect(await page.evaluate(() => (window as any).seen.length)).toBe(0)
})

test('a scanned book: asked first, read with progress, then listened to', async ({ page }) => {
  await page.goto('/'); await page.locator('input[type=file][accept*=".pdf"]').or(page.getByRole('button', { name: 'Add', exact: true })).first().click(); await page.locator('input[type=file][accept*=".pdf"]').setInputFiles({ name: 'old book.pdf', mimeType: 'application/pdf', buffer: Buffer.from(scan(SCAN)) })
  await expect(page.locator('.imports')).toContainText('probably a scan'); await page.getByRole('button', { name: 'Read the pictures' }).click(); await expect(page.locator('.imports')).toContainText(/Reading page \d of 2|Added/); await expect(page.locator('.imports')).toContainText('Read 2 scanned pages', { timeout: 20_000 })
  await page.getByRole('link', { name: /old book/ }).click(); await expect(page.locator('main')).toContainText('Curiouser and curiouser! cried Alice')
})
test('a book can be read again from its file', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('input[type=file][multiple]').setInputFiles({ name: 'again.md', mimeType: 'text/markdown', buffer: Buffer.from('# Read twice\n\nThe lamp was lit. Nobody spoke.') }); await expect(page.locator('.current')).toBeVisible()
  await page.goto('/#/'); await page.getByRole('button', { name: /^Edit .*(Read twice|again)/i }).first().click(); await page.getByRole('button', { name: 'Read the file again' }).click(); await expect(page.getByText('This is already the best reading Audre has.')).toBeVisible()
  await page.screenshot({ path: '.data/look-reread.png' })
})
/** Stands in for the voices of a phone, and writes down what they are asked to say. */
const phone = () => {
  const voices = [['Ana', 'es-ES', true], ['Tom', 'en-GB', true], ['Far away', 'en-US', false]].map(([name, lang, localService]) => ({ name, lang, localService, voiceURI: `v-${name}`, default: false })), said: string[] = []; let live: any
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => voices, resume() {}, pause() {}, cancel() { const u = live; live = undefined; if (u) setTimeout(() => u.onerror?.({ error: 'canceled' })) },
    speak(u: any) { live = u; said.push(`${u.voice.name}@${u.rate}: ${u.text}`); setTimeout(() => { if (live === u) u.onboundary?.({ name: 'word', charIndex: u.text.indexOf(' ') + 1 }) }, 50); setTimeout(() => { if (live === u) { live = undefined; u.onend?.({}) } }, 700) },
  })
  Object.defineProperty(window, 'speechSynthesis', { value: synth }); Object.assign(window, { SpeechSynthesisUtterance: class { constructor(public text: string) {} }, said })
}
const said = (page: Page) => page.evaluate(() => (window as any).said as string[])
test('books from before are offered a better reading, once', async ({ browser, baseURL, request }) => {
  // The offline helper would answer before the made-up reply below can.
  const context = await browser.newContext({ serviceWorkers: 'block', baseURL: baseURL! }), page = await context.newPage()
  const mine: string[] = []; for (const name of ['first', 'second']) mine.push((await (await request.post(`/api/v1/documents?name=${name}.md`, { data: Buffer.from(`# The ${name} old book\n\nIt came before.`) })).json()).document.id)
  // Every book says it is old until it has been read again.
  const done = new Set<string>(); page.on('request', r => { const id = /documents\/([^/]+)\/reread/.exec(r.url())?.[1]; if (id) done.add(id) })
  await page.route('**/api/v1/documents', async route => { if (route.request().method() !== 'GET') return route.continue(); const r = await route.fetch(); await route.fulfill({ json: (await r.json()).map((b: { id: string }) => ({ ...b, older: mine.includes(b.id) && !done.has(b.id) })) }) })
  await page.goto('/'); const offer = page.getByRole('region', { name: 'Better reading' }); await expect(offer).toContainText('2 books in your library came before that')
  await page.screenshot({ path: '.data/look-older.png' }); const { violations } = await new AxeBuilder({ page }).include('.notice').analyze(); expect(violations.map(v => v.id)).toEqual([])
  await offer.getByRole('button', { name: 'Read them again' }).click(); await expect(page.getByText('Nothing needed to change.')).toBeVisible({ timeout: 20_000 }); expect(done.size).toBe(2); await expect(offer).toHaveCount(0)
  done.clear(); await page.reload(); await offer.getByRole('button', { name: 'Not now' }).click(); await expect(offer).toHaveCount(0); await page.reload(); await expect(page.getByRole('heading', { name: 'Library' })).toBeVisible(); await expect(offer).toHaveCount(0)
  for (const id of mine) await request.delete(`/api/v1/documents/${id}`); await context.close()
})
test('a voice of the device reads, moves on, and is never swapped', async ({ page }) => {
  await page.addInitScript(phone); const audio: string[] = []; page.on('request', r => { if (r.url().includes('/audio')) audio.push(r.url()) })
  await page.goto('/'); await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.locator('input[type=file][multiple]').setInputFiles({ name: 'casa.md', mimeType: 'text/markdown', buffer: Buffer.from('# La casa\n\nUna lámpara al 5% [3]. Dos barcos. Tres casas. Cuatro calles.\n\n| A | B |\n|-|-|\n| 1 | 2 |\n\nFin del libro.') }); await expect(page.locator('.current')).toBeVisible()
  await page.getByRole('button', { name: 'Heart' }).click(); const dialog = page.getByRole('dialog'); await expect(dialog.getByText('Voices on this device')).toBeVisible(); await expect(dialog.getByText('Far away')).toHaveCount(0)
  await dialog.getByLabel('Language').selectOption('es'); await dialog.getByRole('button', { name: /^Hear Ana/ }).click(); await expect.poll(() => said(page)).toEqual(['Ana@1: Ana']); await dialog.getByRole('button', { name: /^Ana/ }).click(); await expect(dialog.getByRole('button', { name: /^Ana/ })).toHaveAttribute('aria-pressed', 'true'); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect.poll(async () => (await said(page)).length).toBeGreaterThan(3)
  // Spanish keeps its percent sign, the reference is left out, and the word is marked.
  expect((await said(page)).slice(1, 4)).toEqual(['Ana@1: La casa', 'Ana@1: Una lámpara al 5%.', 'Ana@1: Dos barcos.']); await expect.poll(() => page.evaluate(() => { const r = [...((CSS as any).highlights.get('word') ?? [])][0]; return r ? String(r) : '' })).not.toBe('')
  await page.getByLabel('Playback speed').selectOption('1.5'); await expect.poll(async () => (await said(page)).at(-1)).toContain('@1.5: ')
  await page.getByRole('button', { name: 'Pause' }).click(); const place = await at(page), count = (await said(page)).length; await page.waitForTimeout(900); expect((await said(page)).length).toBe(count); expect(await at(page)).toBe(place)
  await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect.poll(async () => (await said(page)).at(-1), { timeout: 10_000 }).toContain('Fin del libro.'); expect((await said(page)).join()).not.toContain('|'); await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible(); expect(audio).toEqual([])
  // It is remembered here. If it goes away, Audre says so.
  await page.reload(); await expect(page.getByRole('button', { name: 'Ana' })).toBeVisible(); await page.evaluate(() => { localStorage.setItem('audre.device', 'v-gone') }); await page.reload(); await page.getByRole('button', { name: 'Play', exact: true }).click(); await expect(page.getByText('is not on this device any more')).toBeVisible()
})
test('ask about a book: connect a service, get an answer, look at its passage without losing the place', async ({ page, request }) => {
  const asked: { messages: { content: string }[] }[] = [], ai = createServer((q, r) => { let b = ''; q.on('data', d => { b += d }); q.on('end', () => { asked.push(JSON.parse(b)); r.end(JSON.stringify({ choices: [{ message: { content: 'A White Rabbit with pink eyes ran by her [1]. <b>Bold</b> stays text.' }, finish_reason: 'stop' }] })) }) })
  await new Promise<void>(r => ai.listen(0, '127.0.0.1', r)); const { document } = await (await request.post('/api/v1/documents?name=rabbit.md', { data: Buffer.from(`${BOOK}\n\nThe pool was salt.`) })).json()
  await page.goto(`/#/book/${document.id}`); await page.locator('.current').waitFor(); await page.keyboard.press('a'); await expect(page.getByText('sends nothing until you ask')).toBeVisible(); await page.getByRole('link', { name: 'Open Settings' }).click()
  await page.getByRole('button', { name: 'Connect an AI service' }).click(); const f = page.locator('form', { hasText: 'Stop after this many' }); await f.getByLabel('Name').fill('Mine'); await f.getByLabel('Address').fill(`http://127.0.0.1:${(ai.address() as AddressInfo).port}/v1`); await f.getByLabel('Model').fill('m'); await f.getByRole('checkbox').check(); await f.getByRole('button', { name: 'Connect' }).click(); await expect(page.getByText('characters this month').first()).toBeVisible()
  await page.goto(`/#/book/${document.id}`); await page.getByLabel('Position in book').fill('9'); await expect.poll(() => at(page)).toBe(9); const n = asked.length
  await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('button', { name: 'Ask about this book' }).click(); await page.getByLabel('Your question').fill('Who ran by her?'); expect(asked.length).toBe(n); await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await expect(page.locator('.answer')).toContainText('<b>Bold</b> stays text.'); expect(asked.length).toBe(n + 1); expect(asked.at(-1)!.messages.at(-1)!.content).not.toContain('salt'); await page.screenshot({ path: '.data/ask.png' })
  await page.getByRole('button', { name: 'Show passage 1' }).click(); await expect(page.locator('.found').first()).toBeVisible(); await expect(page.locator('.found', { hasText: 'White Rabbit' })).toBeVisible(); expect(await page.locator('.current').count()).toBe(0); await page.screenshot({ path: '.data/found.png' })
  await page.getByRole('button', { name: 'Return to where you are' }).click(); expect(await at(page)).toBe(9); await expect(page.locator('.found')).toHaveCount(0)
  await page.keyboard.press('a'); await expect(page.locator('.answer')).toBeVisible(); await page.keyboard.press('Escape'); await request.delete('/api/v1/assistant'); ai.closeAllConnections(); ai.close()
})
test('typefaces made for easier reading come with the app', async ({ page, request }) => {
  const { document } = await (await request.post('/api/v1/documents?name=type.md', { data: Buffer.from(`${BOOK}\n\nType.`) })).json(); await page.goto(`/#/book/${document.id}`)
  for (const [value, family] of [['clear', 'Atkinson Hyperlegible'], ['dyslexic', 'OpenDyslexic']] as const) { await page.getByRole('button', { name: 'Text and display' }).click(); await page.getByLabel('Typeface').selectOption(value); await page.keyboard.press('Escape'); await expect.poll(() => page.evaluate(f => [...document.fonts].some(x => x.family.replace(/["']/g, '') === f && x.status === 'loaded'), family)).toBe(true); await page.screenshot({ path: `.data/type-${value}.png` }) }
})

test('each paragraph reads in its own direction', async ({ page, request }) => {
  const text = '# Harbor\n\nThe lamp was lit.\n\nكانت القوارب تعود إلى الميناء ببطء. ثم أطفأ الرجل المصباح.\n\n> הסירות חזרו לנמל. הזקן ספר אותן.\n\nNobody spoke, and he wrote “مصباح” in the book.\n'
  const { document: { id } } = await (await request.post('/api/v1/documents?name=directions.md', { data: Buffer.from(text) })).json(); await page.goto(`/#/book/${id}`)
  const way = (words: string) => page.getByText(words).first().evaluate(e => { const block = e.closest('p, blockquote, h1')!, s = getComputedStyle(block); return [s.direction, parseFloat(s.borderRightWidth) > 0] })
  expect(await way('The lamp was lit.')).toEqual(['ltr', false]); expect(await way('كانت القوارب')).toEqual(['rtl', false]); expect(await way('הסירות חזרו')).toEqual(['rtl', true]); expect(await way('Nobody spoke')).toEqual(['ltr', false])
  // Two sentences each, so the marks of the script were understood.
  await expect(page.locator('p', { hasText: 'كانت' }).locator('[data-s]')).toHaveCount(2); await page.screenshot({ path: 'test-results/directions.png' }); await request.delete(`/api/v1/documents/${id}`)
})
test('a book of three million characters opens, jumps and is searched without a wait', async ({ page, request }) => {
  const lines = ['The harbor was quiet, and the lamps were lit along the wall.', 'He counted the boats twice, as he did every night, and wrote the number in a small green book.', '“One is still out,” she said.', 'Mr. Hale paid $3.50 for it in 1884.'], filler = `<p>${lines.join(' ')}</p>`.repeat(40)
  const file = epub(Object.fromEntries(Array.from({ length: 360 }, (_, i) => [`c${String(i).padStart(3, '0')}.xhtml`, `<html><body><h1>Chapter ${i + 1}</h1><p>This is evening ${i + 1}.</p>${filler}</body></html>`])))
  const { document: book } = await (await request.post('/api/v1/documents?name=long.epub', { data: Buffer.from(file) })).json(); expect(book.characterCount).toBeGreaterThan(3e6)
  const quick = async (what: () => Promise<unknown>) => { const from = Date.now(); await what(); expect(Date.now() - from).toBeLessThan(4000) }
  await quick(async () => { await page.goto(`/#/book/${book.id}`); await page.locator('[data-s]').first().waitFor() }); const place = Math.floor(book.sentenceCount * 0.7)
  await quick(async () => { await page.getByLabel('Position in book').fill(String(place)); await expect(page.locator('.current')).toHaveAttribute('data-s', String(place)) })
  await quick(async () => { await page.getByRole('button', { name: 'Search in this book' }).click(); await page.getByRole('searchbox').fill('evening 299'); await expect(page.getByText('This is evening 299.').last()).toBeVisible() }); await request.delete(`/api/v1/documents/${book.id}`)
})

test('a poem keeps its lines, a list its numbers, and the search finds words across lines', async ({ page, request }) => {
  const html = '<title>Verse</title><h1>Chapter I<br>The Lamp</h1><p>Tyger Tyger, burning <span class="pagenum">[Pg 12]</span>bright,<br>In the forests of the night;</p><ol start="7"><li>Bake it.</li></ol>'
  const { document } = await (await request.post('/api/v1/documents?name=verse.html', { data: Buffer.from(html) })).json() as { document: { id: string } }
  await page.goto(`/#/book/${document.id}`); const poem = page.locator('.text p').filter({ hasText: 'Tyger' }); await expect(poem).toHaveText(/burning bright,\s+In the forests/)
  const line = (await poem.evaluate(e => { const r = document.createRange(); r.selectNodeContents(e); return new Set([...r.getClientRects()].map(x => Math.round(x.top))).size })); expect(line).toBe(2)
  await expect(page.locator('.text .numbered')).toHaveText('7. Bake it.'); await expect(page.getByText('Pg 12')).toHaveCount(0)
  await page.getByRole('button', { name: /^Search/ }).first().click(); await page.getByRole('searchbox').fill('bright, in the'); await expect(page.getByRole('status').filter({ hasText: '1 passage' })).toBeVisible()
  await request.delete(`/api/v1/documents/${document.id}`)
})

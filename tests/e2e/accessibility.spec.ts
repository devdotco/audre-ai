// SPDX-License-Identifier: AGPL-3.0-only
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'

// The offline helper would answer before the made-up replies below can.
test.use({ serviceWorkers: 'block' })
for (const theme of ['light', 'dark'] as const) for (const width of [1200, 390]) test(`WCAG 2.2 AA checks, ${theme}, ${width}px`, async ({ page, request }) => {
  await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' }); await page.setViewportSize({ width, height: 800 })
  const { document: { id } } = await (await request.post('/api/v1/documents/text', { data: { title: 'Access', text: 'Chapter 1\n\nOne here. Two here.\n\nChapter 2\n\nThree here.' } })).json()
  await request.patch(`/api/v1/documents/${id}`, { data: { folder: 'A folder with a rather long name, to see that it fits' } })
  await request.post(`/api/v1/documents/${id}/annotations`, { data: { kind: 'highlight', sentence: 1, endSentence: 2 } })
  const check = async (name: string) => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(violations.map(v => `${name}: ${v.id} ${v.nodes.map(n => n.target.join(' ')).slice(0, 3)}`)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true)
  }
  await page.goto('/'); await page.getByRole('heading', { name: 'Library' }).waitFor(); await check('library'); await page.getByRole('button', { name: /^A folder/ }).click(); await check('folder'); await page.getByRole('button', { name: 'Rename folder' }).click(); await check('rename'); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByText('Or start with a free classic').click(); await check('add'); await page.keyboard.press('Escape')
  await page.goto('/#/settings'); await page.getByRole('heading', { name: 'Settings' }).waitFor(); await page.getByRole('button', { name: 'Connect a service' }).click(); await page.getByRole('button', { name: 'Connect an account' }).click(); await page.getByRole('button', { name: 'Connect an AI service' }).click(); await check('settings')
  await page.route('**/api/v1/feeds/read', route => route.fulfill({ json: { title: 'Shelf', url: 'https://a.test/', next: 'https://a.test/2', entries: ['page', 'book', 'catalog', 'other'].map(kind => ({ title: `A ${kind}`, author: 'Ann Lee', summary: 'A few words about it.', published: '2026-12-01T00:00:00Z', url: `https://a.test/${kind}`, kind })) } }))
  await page.goto('/#/feeds'); await page.getByLabel('Address of the feed').fill('https://a.test/'); await check('feeds'); await page.getByRole('button', { name: 'Follow' }).click(); await page.getByRole('heading', { name: 'Shelf' }).waitFor(); await check('one feed')
  await page.goto(`/#/book/${id}`); await page.locator('.current').waitFor(); await check('reader')
  for (const [button, name] of [['Contents', 'contents'], ['Bookmarks and notes', 'notes'], ['Text and display', 'display'], ['Export audio', 'export'], ['Sleep timer', 'sleep']] as const) { await page.getByRole('button', { name: button }).click(); await page.locator('dialog[open]').waitFor(); await check(name); await page.keyboard.press('Escape'); await page.locator('dialog[open]').waitFor({ state: 'detached' }) }
  await page.locator('.left .text-button').click(); await page.locator('.pick').first().waitFor(); await check('voices')
  // A paper of its own: the same one would be the same book, which the first run to finish deletes.
  const paper = `<h1>Lamps</h1><p>They are warm, ${theme} at ${width}.<sup><a href="#n">1</a></sup></p><aside role="doc-footnote" id="n">Mostly.</aside><math display="block"><mi>e</mi><mo>=</mo><mi>m</mi></math><h2>References</h2>${[1, 2, 3].map(n => `<p>[${n}] A. Lamp. 199${n}.</p>`).join('')}`, made = await (await request.post(`/api/v1/documents?name=paper-${theme}-${width}.html`, { data: Buffer.from(paper) })).json()
  await page.goto(`/#/book/${made.document.id}`); await expect(page.getByText('Footnote, not read aloud')).toBeVisible(); await expect(page.getByText('Formula or chart, not read aloud')).toBeVisible(); await expect(page.getByText('This list of references is not read aloud.')).toBeVisible(); await check('notes and references'); await request.delete(`/api/v1/documents/${made.document.id}`)
  await page.goto(`/#/book/${id}`); await page.locator('.current').waitFor()
  // An answer, without a service behind it.
  await page.route('**/api/v1/settings', async route => { const r = await route.fetch(); await route.fulfill({ json: { ...await r.json(), assistant: { name: 'Mine', baseUrl: 'https://a.test/v1', model: 'm', monthlyCharacterLimit: 9, consentedAt: '2026-12-29T00:00:00Z' } } }) })
  await page.route('**/questions', route => route.fulfill({ json: { answer: 'Two sentences [1].', passages: [{ n: 1, sentence: 1, endSentence: 2, chapter: 'Chapter 1', text: 'One here. Two here.' }], read: { passages: 1, of: 3, characters: 9 }, cut: false } }))
  await page.goto('/'); await page.goto(`/#/book/${id}`); await page.reload(); await page.locator('.current').waitFor(); await page.keyboard.press('a'); await page.getByLabel('Your question').fill('How many?'); await page.getByRole('button', { name: 'Ask', exact: true }).click(); await page.getByText(/passage it points to/).click(); await check('ask'); await page.getByRole('button', { name: 'Show passage 1' }).click(); await check('found')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

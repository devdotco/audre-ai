// SPDX-License-Identifier: AGPL-3.0-only
/** Listening over the internet, where the sentences are one sound. A locked phone goes on only while that sound does. */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

// Tones of 0.8, 1.2 and 2 seconds, made with the encoder of the hosted service.
const TONES = [800, 1200, 2000].map(ms => readFileSync(join(import.meta.dirname, `tones/${ms}.mp3`)))
interface Seen { log: string[]; audio: HTMLAudioElement }
const seen = (page: Page) => page.evaluate(() => { const { log, audio } = (window as unknown as { seen: Seen }).seen; return { log: [...log], time: audio.currentTime, paused: audio.paused, short: audio.duration < 5 } })
const at = (page: Page) => page.locator('.current').getAttribute('data-s').then(Number)
// The service worker would answer before the stand-in here, so playwright.config.ts turns it off for this file.
/** Opens a book as the hosted service would, with an answer of our own for each sentence. */
async function open(page: Page, request: APIRequestContext, text: string, answer: (n: number, tries: number) => { wait?: number; status?: number; wav?: boolean } = () => ({})) {
  const { document } = await (await request.post('/api/v1/documents?name=short.md', { data: Buffer.from(text) })).json() as { document: { id: string } }, asked: number[] = []
  await page.addInitScript(() => {
    const Plain = window.Audio, log: string[] = []
    window.Audio = function () { const a = new Plain(); (window as unknown as { seen: Seen }).seen = { log, audio: a }; for (const e of ['loadstart', 'ended', 'pause', 'error']) a.addEventListener(e, () => log.push(e)); return a } as unknown as typeof Audio
  })
  await page.route('**/api/v1/status', async route => { const r = await route.fetch(); await route.fulfill({ response: r, json: { ...await r.json(), hosted: { hoursUsed: 0, hours: 10 } } }) })
  await page.route('**/sentences/*/audio?*', async route => {
    const n = Number(/sentences\/(\d+)/.exec(route.request().url())![1]), { wait = 30, status = 200, wav } = answer(n, asked.filter(a => a === n).length); asked.push(n); await new Promise(r => setTimeout(r, wait))
    if (wav) return route.continue()
    await route.fulfill(status === 200 ? { status, contentType: 'audio/mpeg', headers: { 'x-audre-words': '' }, body: TONES[n % 3]! } : { status, json: { error: { code: 'busy', message: 'Audre is very busy.' } } }).catch(() => {})
  })
  await page.goto(`/#/book/${document.id}`); return { asked, done: () => request.delete(`/api/v1/documents/${document.id}`) }
}
const play = (page: Page) => page.getByRole('button', { name: 'Play', exact: true })
// The same words would be the same book, and tests side by side would share its place.
let lamp = Math.floor(Math.random() * 1e6)
const short = (n: number) => Array.from({ length: n }, () => `Lamp ${++lamp}.`).join(' ')

test('short sentences are one sound that never stops, though the server is slow and fails for a while', async ({ page, request }) => {
  const { done } = await open(page, request, short(12), (n, tries) => n === 5 ? tries < 2 ? { status: 503 } : { wait: 1500 } : {})
  try {
    await play(page).click(); const heard = new Set<number>(); let last = -1, still = 0
    await expect.poll(async () => { const s = await seen(page); heard.add(await at(page)); still = s.time === last ? still + 1 : 0; last = s.time; expect(still, 'the sound stood still').toBeLessThan(5); return s.log.includes('ended') }, { timeout: 40_000, intervals: [120] }).toBe(true)
    expect([...heard]).toEqual([...heard].toSorted((a, b) => a - b)); expect(heard.size).toBe(12)
    // One file, begun once, and no stop before the end.
    const { log } = await seen(page); expect(log.filter(e => e === 'loadstart')).toHaveLength(1); expect(log.slice(0, log.indexOf('ended')).filter(e => e !== 'loadstart' && e !== 'pause')).toEqual([]); expect(log.filter(e => e === 'pause').length).toBeLessThan(2)
    await expect(play(page)).toBeVisible(); await expect(page.getByRole('alert')).toHaveCount(0)
    // From the beginning again.
    await play(page).click(); await expect.poll(() => at(page)).toBeGreaterThan(0); expect(await at(page)).toBeLessThan(6)
  } finally { await done() }
})
test('stopping, going back and forward, another speed and the end of a chapter', async ({ page, request }) => {
  const { done } = await open(page, request, `# One\n\n${short(8)}\n\n# Two\n\n${short(8)}`)
  try {
    await play(page).click(); await expect.poll(() => at(page)).toBeGreaterThanOrEqual(3); expect((await seen(page)).short).toBe(false)
    await page.getByRole('button', { name: 'Pause' }).click(); const place = await at(page), { time } = await seen(page); await page.waitForTimeout(700); expect(await at(page)).toBe(place)
    await play(page).click(); await page.waitForTimeout(250); expect((await seen(page)).time).toBeGreaterThanOrEqual(time); expect(await at(page)).toBeLessThanOrEqual(place + 1)
    await page.locator('[data-s="1"]').first().click(); await expect.poll(() => at(page), { intervals: [50] }).toBe(1); await expect.poll(() => at(page)).toBe(2)
    await page.keyboard.press('ArrowRight'); expect(await at(page)).toBeGreaterThanOrEqual(3); expect((await seen(page)).log.filter(e => e === 'loadstart')).toHaveLength(1)
    await page.getByRole('button', { name: 'Sleep timer' }).click(); await page.getByRole('button', { name: 'This chapter' }).click(); await page.getByLabel('Playback speed').selectOption('3')
    await expect(play(page)).toBeVisible({ timeout: 15_000 }); await expect(page.locator('.current')).toHaveText('Two')
    await page.waitForTimeout(500); expect((await seen(page)).paused).toBe(true); await play(page).click(); await expect.poll(() => at(page)).toBeGreaterThan(9)
  } finally { await done() }
})
test('at twice the speed, a voice that is made more slowly is slowed down and does not stop', async ({ page, request }) => {
  // One sentence after the other, each in two thirds of the time it lasts, as on a small server.
  let free = 0; const { done } = await open(page, request, short(24), n => { const began = Math.max(free, Date.now()); free = began + [800, 1200, 2000][n % 3]! / 1.5; return { wait: free - Date.now() } })
  try {
    await page.getByLabel('Playback speed').selectOption('2'); await play(page).click(); await expect.poll(() => at(page)).toBeGreaterThan(1)
    await expect(page.getByText(/× for now/)).toBeVisible(); let quiet = 0, looks = 0, last = -1
    for (const end = Date.now() + 12_000; Date.now() < end; looks++) { const now = await page.evaluate(() => { const { audio } = (window as unknown as { seen: Seen }).seen; return { rate: audio.playbackRate, dry: !!document.querySelector('.spin') } }); expect(now.rate).toBeGreaterThanOrEqual(1); expect(now.rate).toBeLessThan(2); if (now.dry) quiet++; await page.waitForTimeout(100); last = await at(page) }
    expect(quiet / looks, 'time without a voice').toBeLessThan(0.05); expect(last).toBeGreaterThan(8); await expect(page.getByLabel('Playback speed')).toHaveValue('2')
    // Everything is there, so it is heard at the speed that was chosen.
    await expect.poll(() => page.evaluate(() => (window as unknown as { seen: Seen }).seen.audio.playbackRate), { timeout: 15_000 }).toBe(2); await expect(page.getByText(/× for now/)).toHaveCount(0)
  } finally { await done() }
})
test('what cannot be made is said when it is reached, and not before', async ({ page, request }) => {
  const { done } = await open(page, request, short(8), n => n === 4 ? { status: 402 } : {})
  try {
    await play(page).click(); await expect.poll(() => at(page), { intervals: [100] }).toBe(3); await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByRole('alert')).toHaveText('Audre is very busy.'); expect(await at(page)).toBe(4); await expect(play(page)).toBeVisible()
  } finally { await done() }
})
test('a server that only has large files is heard one sentence at a time', async ({ page, request }) => {
  const { done } = await open(page, request, 'Good night. Sleep well. The end.', () => ({ wav: true }))
  try { await play(page).click(); await expect.poll(() => at(page), { timeout: 30_000 }).toBe(2); await expect(play(page)).toBeVisible({ timeout: 15_000 }); await expect(page.getByRole('alert')).toHaveCount(0); expect((await seen(page)).log.filter(e => e === 'ended').length).toBeGreaterThan(1) } finally { await done() }
})
test('if the one sound breaks, the book goes on one sentence at a time', async ({ page, request }) => {
  await page.addInitScript(() => { const add = SourceBuffer.prototype.appendBuffer; let n = 0; SourceBuffer.prototype.appendBuffer = function (d) { if (++n > 3) throw new DOMException('Full', 'QuotaExceededError'); add.call(this, d) } })
  const { done } = await open(page, request, short(5))
  try { await play(page).click(); await expect.poll(() => at(page), { timeout: 20_000 }).toBe(4); await expect(play(page)).toBeVisible({ timeout: 10_000 }); await expect(page.getByRole('alert')).toHaveCount(0) } finally { await done() }
})

// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Takes the website's pictures of the app. Start Audre with a library that holds the eight books below, then:
 * node apps/marketing/scripts/screens.ts http://localhost:4747
 */
import { join } from 'node:path'
import { chromium } from '@playwright/test'
import { writeFileSync } from 'node:fs'

const CHAPTER = /^Chapter V(?![IX])/
const B = process.argv[2] ?? 'http://localhost:4747', out = join(import.meta.dirname, '../public/screens'), READ: [string, number][] = [['Time Machine', 0], ['Walden', .41], ['Dorian', 0], ['Dracula', .31], ['Sherlock', .12], ['Alice', .02], ['Wuthering', .62]]
const call = (path: string, body: object, method = 'PUT') => fetch(`${B}/api/v1${path}`, { method, headers: { 'content-type': 'application/json', origin: B }, body: JSON.stringify(body) })
const books = await (await fetch(`${B}/api/v1/documents`)).json() as { id: string; title: string; sentenceCount: number }[]
for (const [name, part] of READ) { const b = books.find(x => x.title.includes(name)); if (!b) throw new Error(`${name} is not in the library.`); if (part) { const r = await call(`/documents/${b.id}/position`, { sentence: Math.round(b.sentenceCount * part) }); if (!r.ok) throw new Error(`${name}: ${r.status}`) } }
const book = books.find(b => b.title === 'Frankenstein')!, browser = await chromium.launch(process.env.AUDRE_CHROMIUM ? { executablePath: process.env.AUDRE_CHROMIUM } : {}), blank = await browser.newPage()
/** Chromium makes the WebP, so nothing else has to be installed. */
async function save(name: string, png: Buffer) {
  const url = await blank.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; c.getContext('2d')!.drawImage(i, 0, 0); return c.toDataURL('image/webp', .86) }, `data:image/png;base64,${png.toString('base64')}`)
  writeFileSync(join(out, `${name}.webp`), Buffer.from(url.split(',')[1]!, 'base64'))
}
const open = async (width: number, height: number, colorScheme: 'light' | 'dark', deviceScaleFactor = 1.5) => {
  const page = await (await browser.newContext({ viewport: { width, height }, colorScheme, deviceScaleFactor, reducedMotion: 'reduce' })).newPage(); page.setDefaultTimeout(8000)
  await page.goto(`${B}/#/book/${book.id}`); await page.getByRole('button', { name: 'Contents' }).click(); await page.locator('.contents button').filter({ hasText: CHAPTER }).first().click()
  // The second sentence of the chapter.
  const first = page.locator('.text [data-s]', { hasText: 'With an anxiety that almost amounted to agony' }).first(); await first.waitFor(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.waitForTimeout(500)
  await page.evaluate(() => scrollTo(0, 0)); await page.mouse.move(2, 2); await page.waitForTimeout(400); return page
}
await Promise.all(([['desk', 1280, 800, 'light'], ['dark', 1280, 800, 'dark'], ['phone', 390, 844, 'light'], ['phone-dark', 390, 844, 'dark']] as const).map(async ([name, width, height, scheme]) => {
  const page = await open(width, height, scheme), shots: [string, Buffer][] = [[`${name}-reader`, await page.screenshot()]]
  if (!name.startsWith('phone')) {
    await page.locator('.left .text-button').first().click(); await page.waitForTimeout(600); shots.push([`${name}-voices`, await page.screenshot()])
    const close = await open(width, height, scheme, 2); await close.getByRole('button', { name: /Export/ }).first().click(); await close.locator('dialog[open] select').first().selectOption({ label: 'The whole book' }); await close.evaluate(() => (document.activeElement as HTMLElement | null)?.blur()); await close.waitForTimeout(300)
    const d = (await close.locator('dialog[open]').boundingBox())!; shots.push([`${name}-export`, await close.screenshot({ clip: { x: d.x + d.width / 2 - 300, y: Math.max(0, d.y + d.height / 2 - 240), width: 600, height: 480 } })])
  }
  await page.goto('about:blank'); await page.goto(`${B}/#/`); await page.locator('.books li').nth(7).waitFor(); await page.waitForTimeout(500); shots.push([`${name}-library`, await page.screenshot()])
  for (const [n, png] of shots) await save(n, png)
}))
await browser.close()

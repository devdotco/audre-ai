// SPDX-License-Identifier: AGPL-3.0-only
// Drives the packaged app, not the source. Usage: node tests/desktop.mjs <executable> <folder with an installed voice model>
import assert from 'node:assert/strict'
import { cpSync, constants, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron } from '@playwright/test'
import { epub, pdf, SCAN, scan } from '../packages/ingest/test/fixtures.ts'

const [executable, models] = process.argv.slice(2).map(p => resolve(p)), data = mkdtempSync(join(tmpdir(), 'audre-desktop-'))
cpSync(models, join(data, 'models/kokoro-v1.0'), { recursive: true, mode: constants.COPYFILE_FICLONE })
const launch = async () => { const app = await _electron.launch({ executablePath: executable, args: ['--mute-audio'], env: { ...process.env, AUDRE_DATA_DIR: data } }); running = app; return { app, page: await app.firstWindow() } }
const step = (await import('node:timers')).setTimeout(() => { console.error('Timed out.'); running?.process().kill(); process.exit(1) }, 80_000)
let running
try {
  let { app, page } = await launch()
  const add = async (name, buffer) => { await page.locator('.top .primary').click(); await page.locator('input[type=file][multiple]').setInputFiles({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(buffer) }) }
  await add('b.epub', epub({ 'a.xhtml': '<h1>One</h1><p>The kettle sang on the stove. Nobody moved. Then the door opened.</p>' }))
  await page.getByText('The kettle sang on the stove.').click()
  await page.waitForFunction(() => Number(document.querySelector('.current')?.dataset.s) >= 2, null, { timeout: 30_000 })
  console.log('ok  EPUB opens and plays'); await page.locator('.play').click()
  const place = await page.locator('.current').getAttribute('data-s')
  await page.locator('[aria-label="Back to the library"]').click(); await add('p.pdf', pdf([[{ x: 72, y: 600, size: 11, text: 'A page from a real PDF file.' }]]))
  await page.getByText('A page from a real PDF file.').first().waitFor(); console.log('ok  PDF opens')
  await page.locator('[aria-label="Back to the library"]').click(); await add('old.pdf', Buffer.from(scan([SCAN[0]]))); await page.getByRole('button', { name: 'Read the pictures' }).click(); await page.getByText('Read 1 scanned page').waitFor({ timeout: 30_000 }); console.log('ok  a scanned page is read'); await page.getByRole('link', { name: /Test & Book/ }).waitFor()
  assert.equal(await page.evaluate(() => typeof globalThis.require + typeof globalThis.process), 'undefinedundefined'); console.log('ok  the page has no access to Node')
  assert.equal(await page.evaluate(() => fetch('https://example.com').then(() => 'open', () => 'blocked')), 'blocked'); console.log('ok  the page cannot reach the internet')
  // A made-up key for a service that is never called. Where the system has a key store, the file must not show it.
  const call = (method, path, body) => page.evaluate(async ([method, path, body]) => { const r = await fetch(`/api/v1${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) }); return r.status === 204 ? null : r.json() }, [method, path, body])
  const { keychain } = await call('GET', '/status'), files = () => readdirSync(data).filter(f => f.startsWith('secrets'))
  await call('POST', '/providers', { id: 'custom-test', name: 'Test', baseUrl: 'https://voice.example/v1', model: 'm', voices: ['a'], apiKey: 'made-up-key', consent: true })
  assert.deepEqual(files(), [keychain ? 'secrets.sealed' : 'secrets.json']); assert.equal(readFileSync(join(data, files()[0]), 'utf8').includes('made-up-key'), !keychain)
  await app.close(); ({ app, page } = await launch())
  if (keychain) assert.equal(await app.evaluate(async ({ safeStorage }, sealed) => (await safeStorage.decryptStringAsync(Buffer.from(sealed, 'base64'))).result, readFileSync(join(data, 'secrets.sealed'), 'utf8')), '{"custom-test":"made-up-key"}')
  console.log(keychain ? 'ok  a saved key is sealed by the system and opens after quitting' : 'ok  a saved key is kept in a private file, as this system has no key store')
  await page.getByRole('link', { name: /Test & Book/ }).click(); assert.equal(await page.locator('.current').getAttribute('data-s'), place); console.log('ok  the place is kept after quitting')
  assert.ok(!readdirSync(data).some(f => /Cache|Cookies|Local Storage/.test(f))); console.log('ok  the library folder holds only the library'); await app.close()
  // Quitting while speech is being made must still end the process.
  ;({ app, page } = await launch()); await page.getByRole('link', { name: /Test & Book/ }).click(); await page.locator('.play').click()
  // On Windows the process Playwright knows is a shell, and there is no polite signal. There the app is told to quit, and is watched by its own number.
  const windows = process.platform === 'win32', pid = await app.evaluate(() => process.pid), alive = () => { try { process.kill(pid, 0); return true } catch { return false } }
  const gone = (async () => { while (alive()) await new Promise(r => setTimeout(r, 100)) })()
  if (windows) void app.evaluate(({ app }) => { app.quit() }).catch(() => {}); else app.process().kill('SIGTERM')
  assert.equal(await Promise.race([gone.then(() => 'quit'), new Promise(r => setTimeout(() => r('hung'), 12_000))]), 'quit'); console.log('ok  quits while speaking')
} finally { clearTimeout(step); rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) }

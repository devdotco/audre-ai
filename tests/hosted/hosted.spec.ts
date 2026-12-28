// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { codeFor, stepAt } from '../../apps/cloud/src/two-step.ts'

const invites = JSON.parse(readFileSync(join(import.meta.dirname, '../../test-results/invites.json'), 'utf8')) as string[], PASSWORD = 'correct horse battery'
async function join_(page: Page, n: number, email: string) {
  await page.goto(invites[n]!); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PASSWORD); await page.getByLabel(/I understand/).check(); await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'What would you like to hear?' }).waitFor(); expect(page.url()).not.toContain('join')
}
async function addText(page: Page, title: string, text: string) { await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByLabel('Paste text').fill(text); await page.getByLabel('Title (optional)').fill(title); await page.getByRole('button', { name: 'Add text' }).click(); await page.locator('.current').waitFor() }

test('join, listen with the real voice, export, sign out and back in, delete', async ({ page }) => {
  await join_(page, 0, 'ann@example.com'); await expect(page.getByText('Your files stay on this computer')).toHaveCount(0)
  await addText(page, 'Lamp', 'The lamp was lit. The kettle was on. Nobody spoke for a long while.')
  const audio = page.waitForResponse(r => r.url().includes('/sentences/') && r.status() === 200); await page.getByRole('button', { name: 'Play', exact: true }).click(); expect((await audio).headers()['content-type']).toBe('audio/wav')
  await expect(page.locator('.current')).toHaveText(/Nobody spoke/, { timeout: 20_000 })
  await page.locator('.left .text-button').click(); await expect(page.getByText('Made by your Audre account.')).toBeVisible(); const sample = page.waitForResponse(r => r.url().includes('/voices/sample')); await page.getByRole('button', { name: 'Hear Audre' }).click(); expect((await sample).status()).toBe(200); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Export audio' }).click(); await page.getByRole('button', { name: 'Export', exact: true }).click(); const saved = page.waitForEvent('download'); await page.getByRole('link', { name: 'Save' }).click({ timeout: 30_000 }); expect((await saved).suggestedFilename()).toBe('Lamp.m4b')
  await page.goto('/#/settings'); await expect(page.getByText('Signed in as ann@example.com')).toBeVisible(); for (const local of ['Online voice services', 'Delete saved audio', 'Download']) await expect(page.getByText(local, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Create an access key' }).click(); await page.getByLabel('Name').fill('script'); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Create', exact: true }).click(); const key = await page.getByRole('textbox', { name: 'Access key', exact: true }).inputValue(); await page.keyboard.press('Escape')
  const ask = () => page.context().request.fetch('/api/v1/documents', { headers: { authorization: `Bearer ${key}`, cookie: '' } }); expect((await ask()).status()).toBe(200); await page.getByRole('button', { name: /^Sign out script/ }).click(); await expect(page.getByText('Signed out there.')).toBeVisible(); expect((await ask()).status()).toBe(401)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByLabel('Email').fill('ann@example.com'); await page.getByLabel('Password').fill('not my password'); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('alert')).toContainText('do not match')
  await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click()
  await page.getByRole('button', { name: 'Delete account…' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Delete everything' }).click(); await page.getByRole('heading', { name: 'Open your library' }).waitFor()
  await page.getByLabel('Email').fill('ann@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByRole('alert')).toContainText('do not match')
})

test('two people on one service see only their own books', async ({ browser }) => {
  const [a, b] = await Promise.all([1, 2].map(async n => { const page = await (await browser.newContext()).newPage(); await join_(page, n, `reader${n}@example.com`); return page })) as [Page, Page]
  await addText(a, 'Private diary', 'Nobody else may read this.'); const address = a.url(); await b.goto(address); await expect(b.getByRole('alert')).toContainText('not found'); await b.goto('/'); await expect(b.getByRole('heading', { name: 'What would you like to hear?' })).toBeVisible()
})

test('two-step sign-in, from the picture to a recovery code', async ({ page }) => {
  await join_(page, 5, 'two@example.com'); await page.goto('/#/settings'); await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible(); const { violations } = await new AxeBuilder({ page }).analyze(); expect(violations.map(v => v.id)).toEqual([]); await page.screenshot({ path: 'test-results/hosted-two-step.png' })
  const secret = new URL((await page.getByRole('link', { name: 'open your authenticator app' }).getAttribute('href'))!).searchParams.get('secret')!, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret].map(l => letters.indexOf(l).toString(2).padStart(5, '0')).join('')
  await page.getByLabel('Code', { exact: true }).fill(codeFor(Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)), stepAt())); await page.getByRole('button', { name: 'Turn on', exact: true }).click()
  const shown = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem'); await expect(shown).toHaveCount(8); const [spare] = await shown.allTextContents(); await page.getByRole('button', { name: 'I saved them' }).click(); await expect(page.getByRole('button', { name: 'Turn off two-step sign-in' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByLabel('Email').fill('two@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in' }).click(); await page.getByLabel('Code', { exact: true }).fill(spare!); await page.getByRole('button', { name: 'Sign in' }).click(); await expect(page.getByText('Signed in as two@example.com')).toBeVisible()
})

test('the app on a computer follows the account, and the other way round', async ({ browser }) => {
  const home = spawn(process.execPath, [join(import.meta.dirname, '../../apps/server/src/main.ts')], { env: { ...process.env, AUDRE_PORT: '4794', AUDRE_DATA_DIR: mkdtempSync(join(tmpdir(), 'audre-home-')) }, stdio: 'ignore' })
  try {
    const cloud = await (await browser.newContext()).newPage(), app = await (await browser.newContext({ baseURL: 'http://localhost:4794' })).newPage()
    await join_(cloud, 6, 'sync@example.com'); await addText(cloud, 'Lamp', 'The lamp was lit. The kettle was on. Nobody spoke.'); await cloud.goto('/#/settings'); await cloud.getByRole('button', { name: 'Create an access key' }).click(); await cloud.getByLabel('Name').fill('app'); await cloud.getByLabel('Current password').fill(PASSWORD); await cloud.getByRole('button', { name: 'Create', exact: true }).click(); const key = await cloud.getByRole('textbox', { name: 'Access key', exact: true }).inputValue()
    await expect(async () => { await app.goto('/#/settings') }).toPass(); await app.getByRole('button', { name: 'Connect an account' }).click(); await app.getByLabel('Address', { exact: true }).fill('http://localhost:4793'); await app.getByLabel('Access key').fill(key); await app.getByLabel('Whole books too').check()
    await app.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(app.getByText('Connected to')).toHaveCount(0); await app.getByLabel(/^I understand that all books/).check(); await app.getByRole('button', { name: 'Connect', exact: true }).click(); await expect(app.getByText(/^Up to date at/)).toBeVisible({ timeout: 15_000 })
    const { violations } = await new AxeBuilder({ page: app }).analyze(); expect(violations.map(v => v.id)).toEqual([]); await app.screenshot({ path: 'test-results/hosted-sync.png', fullPage: true })
    await app.goto('/#/'); await app.getByRole('link', { name: /Lamp/ }).click(); await app.getByText('Nobody spoke.').click(); await expect(app.locator('.current')).toHaveText(/Nobody spoke/); await app.waitForTimeout(1500); await app.goto('/#/settings'); await app.getByRole('button', { name: 'Sync now' }).click(); await expect(app.getByRole('button', { name: 'Sync now' })).toBeEnabled()
    await cloud.goto('/#/'); await cloud.reload(); await cloud.getByRole('link', { name: /Lamp/ }).click(); await expect(cloud.locator('.current')).toHaveText(/Nobody spoke/)
  } finally { home.kill() }
})

for (const [n, scheme, width] of [[3, 'light', 1200], [4, 'dark', 390]] as const) test(`WCAG 2.2 AA checks, ${scheme}, ${width}px`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' }); await page.setViewportSize({ width, height: 800 })
  const check = async (name: string) => {
    const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map(v => `${name}: ${v.id} ${v.nodes.map(x => x.target.join(' ')).slice(0, 3)}`)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits the screen`).toBe(true); await page.screenshot({ path: `test-results/hosted-${name}-${scheme}.png`, fullPage: true })
  }
  await page.goto('/'); await page.getByLabel('Email').waitFor(); await check('sign-in'); await page.goto(invites[n]!); await page.getByLabel(/I understand/).waitFor(); await check('join'); await page.goto('/#/reset/x'); await page.getByLabel('New password').waitFor(); await check('reset')
  await join_(page, n, `access${n}@example.com`); await page.goto('/#/settings'); await page.getByText('Signed in as').waitFor(); await check('settings')
  for (const [button, name] of [['Change password', 'password'], ['Create an access key', 'key'], ['Delete account…', 'delete']] as const) { await page.getByRole('button', { name: button }).click(); await page.locator('dialog').waitFor(); await check(name); await page.keyboard.press('Escape'); await page.locator('dialog').waitFor({ state: 'detached' }) }
})

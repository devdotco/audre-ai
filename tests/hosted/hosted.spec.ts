// SPDX-License-Identifier: AGPL-3.0-only
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { codeFor, stepAt } from '../../apps/cloud/src/two-step.ts'

const invites = JSON.parse(readFileSync(join(import.meta.dirname, '../../test-results/invites.json'), 'utf8')) as string[], PASSWORD = 'correct horse battery'
async function join_(page: Page, n: number, email: string) {
  await page.goto(invites[n]!); await page.getByLabel('Email').fill(email); await page.getByLabel('Password').fill(PASSWORD); await page.getByLabel(/I understand/).check(); await page.getByLabel(/I accept/).check(); await page.getByRole('button', { name: 'Create account' }).click()
  await page.getByRole('heading', { name: 'What would you like to hear?' }).waitFor(); expect(page.url()).not.toContain('join')
}
async function addText(page: Page, title: string, text: string) { await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByLabel('Paste text').fill(text); await page.getByLabel('Title (optional)').fill(title); await page.getByRole('button', { name: 'Add text' }).click(); await page.locator('.current').waitFor({ timeout: 15_000 }) }

/** The operator's commands, as on the server. */
const operate = (...args: string[]) => { const r = spawnSync(process.execPath, [join(import.meta.dirname, '../../apps/cloud/src/main.ts'), ...args], { env: { ...process.env, ...JSON.parse(readFileSync(join(import.meta.dirname, '../../test-results/operator.json'), 'utf8')) }, encoding: 'utf8' }); expect(r.status, r.stderr).toBe(0); return r.stdout }
test('join, listen with the real voice, export, sign out and back in, delete', async ({ page }) => {
  await join_(page, 0, 'ann@example.com'); await expect(page.getByText('Your files stay on this computer')).toHaveCount(0)
  await addText(page, 'Lamp', 'The lamp was lit. The kettle was on. Nobody spoke for a long while.')
  const audio = page.waitForResponse(r => r.url().includes('/sentences/') && r.status() === 200, { timeout: 20_000 }); await page.getByRole('button', { name: 'Play', exact: true }).click(); expect((await audio).headers()['content-type']).toBe('audio/mpeg')
  await expect(page.locator('.current')).toHaveText(/Nobody spoke/, { timeout: 20_000 })
  await page.locator('.left .text-button').click(); await expect(page.getByText('Made by your Audre account.')).toBeVisible(); const sample = page.waitForResponse(r => r.url().includes('/voices/sample'), { timeout: 20_000 }); await page.getByRole('button', { name: 'Hear Audre' }).click(); expect((await sample).status()).toBe(200); await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Export audio' }).click(); await page.getByRole('button', { name: 'Export', exact: true }).click(); const saved = page.waitForEvent('download'); await page.getByRole('link', { name: 'Save' }).click({ timeout: 30_000 }); expect((await saved).suggestedFilename()).toBe('Lamp.m4b')
  await page.goto('/#/settings'); await expect(page.getByText('Signed in as ann@example.com')).toBeVisible(); for (const local of ['Delete saved audio', 'Download']) await expect(page.getByText(local, { exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Create an access key' }).click(); await page.getByLabel('Name').fill('script'); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Create', exact: true }).click(); const key = await page.getByRole('textbox', { name: 'Access key', exact: true }).inputValue(); await page.keyboard.press('Escape')
  const ask = () => page.context().request.fetch('/api/v1/documents', { headers: { authorization: `Bearer ${key}`, cookie: '' } }); expect((await ask()).status()).toBe(200); await page.getByRole('button', { name: /^Sign out script/ }).click(); await expect(page.getByText('Signed out there.')).toBeVisible(); expect((await ask()).status()).toBe(401)
  // An assistant's key reads, at its own address only. The command shown is the one to use.
  await page.getByRole('button', { name: 'Create an access key' }).click(); await page.getByLabel('An AI assistant, only to read').check(); await expect(page.getByText('The company behind it receives every passage it reads.')).toBeVisible(); await page.getByLabel('Name').fill('Claude'); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Create', exact: true }).click()
  const command = await page.getByRole('textbox', { name: 'Command' }).inputValue(), [, mcp, auth] = /audre (\S+) --header "Authorization: (Bearer \S+)"/.exec(command)!; await page.keyboard.press('Escape'); await expect(page.getByText('Assistant, only reads.')).toBeVisible()
  const books = await page.context().request.post(mcp!, { headers: { authorization: auth!, cookie: '' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_books' } } }); expect(await books.text()).toContain('Lamp'); expect((await page.context().request.fetch('/api/v1/documents', { headers: { authorization: auth!, cookie: '' } })).status()).toBe(401)
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByLabel('Email').fill('ann@example.com'); await page.getByLabel('Password').fill('not my password'); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('do not match')
  await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.getByRole('button', { name: 'Delete account…' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Delete everything' }).click(); await page.getByRole('heading', { name: 'Open your library' }).waitFor()
  await page.getByLabel('Email').fill('ann@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await expect(page.getByRole('alert')).toContainText('do not match')
})

test('two people on one service see only their own books', async ({ browser }) => {
  const [a, b] = await Promise.all([1, 2].map(async n => { const page = await (await browser.newContext()).newPage(); await join_(page, n, `reader${n}@example.com`); return page })) as [Page, Page]
  await addText(a, 'Private diary', 'Nobody else may read this.'); const address = a.url(); await b.goto(address); await expect(b.getByRole('alert')).toContainText('not found'); await b.goto('/'); await expect(b.getByRole('heading', { name: 'What would you like to hear?' })).toBeVisible()
})

async function letter(to: string, subject: string): Promise<string> {
  let found: { text: string } | undefined
  await expect.poll(() => { found = readFileSync(join(import.meta.dirname, '../../test-results/mail.jsonl'), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l) as { to: string; subject: string; text: string }).findLast(m => m.to === to && m.subject === subject); return !!found }, { timeout: 10_000 }).toBe(true)
  return found!.text
}
const linkIn = (text: string) => /http:\/\/\S+/.exec(text)![0]
test('sign up by email, buy a plan, fail a payment, cancel, and forget the password', async ({ page }) => {
  await page.goto('/'); await page.getByRole('button', { name: 'Create an account' }).click(); await page.getByLabel('Email').fill('pat@example.com'); await page.getByRole('button', { name: 'Send the link' }).click(); await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible()
  await page.goto(linkIn(await letter('pat@example.com', 'Create your Audre account'))); await expect(page.getByLabel('Email')).toHaveCount(0); await page.getByLabel('Password').fill(PASSWORD); await page.getByLabel(/I understand/).check()
  await page.getByRole('button', { name: 'Create account' }).click(); await expect(page.getByRole('heading', { name: 'Create your account' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'terms of service' })).toHaveAttribute('href', 'https://example.com/terms'); await page.getByLabel(/I accept/).check(); await page.getByRole('button', { name: 'Create account' }).click(); await page.getByRole('heading', { name: 'What would you like to hear?' }).waitFor()
  // Without a plan there is no room for books, and the reader says what to do.
  await page.getByRole('button', { name: 'Add', exact: true }).click(); await page.getByLabel('Paste text').fill('The lamp was lit.'); await page.getByRole('button', { name: 'Add text' }).click(); await expect(page.getByText('Choose a plan under Settings first')).toBeVisible(); await page.keyboard.press('Escape')
  await page.goto('/#/settings'); await expect(page.getByText('$7.99 a month')).toBeVisible(); await expect(page.getByText('It may show the name Our Company')).toBeVisible(); await page.screenshot({ path: 'test-results/hosted-plans.png', fullPage: true })
  // Back from Stripe without a payment: nothing is claimed, and nobody is told to pay twice.
  await page.goto('/?checkout=done#/settings'); await expect(page.getByText('Checking your payment')).toBeVisible(); await expect(page.getByText('please do not pay again')).toBeVisible({ timeout: 30_000 }); expect(page.url()).not.toContain('checkout=')
  // Stripe's page, then the browser's own Back button: the buttons work again.
  await page.getByRole('button', { name: 'Choose TLK.ai Books', exact: true }).click(); await expect(page.getByText(/charged every month/)).toBeVisible(); await page.goBack(); await expect(page.getByRole('button', { name: 'Choose TLK.ai Books', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Choose TLK.ai Books', exact: true }).click(); await expect(page.getByText(/charged every month/)).toBeVisible(); expect(page.url()).toContain('127.0.0.1'); await page.getByRole('button', { name: 'pay' }).click()
  await expect(page.getByText(/TLK.ai Books, \$7\.99 a month\. Renews on/)).toBeVisible({ timeout: 10_000 }); await expect(page.getByText(/of 50 h/)).toBeVisible(); expect(page.url()).not.toContain('checkout='); expect(await letter('pat@example.com', 'Your TLK.ai Books plan has started')).toContain('until you cancel')
  await page.goto('/#/'); await addText(page, 'Lamp', 'The lamp was lit.'); await page.goto('/#/settings')
  await page.getByRole('button', { name: 'Delete account…' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Delete everything' }).click(); await expect(page.getByText('Cancel your plan first')).toBeVisible(); await page.keyboard.press('Escape')
  const manage = async (what: string) => { await page.getByRole('button', { name: 'Manage plan' }).click(); await page.getByRole('button', { name: what, exact: true }).click(); await page.getByRole('heading', { name: 'Settings' }).waitFor() }
  await manage('fail'); await letter('pat@example.com', 'Your Audre payment did not go through'); await page.reload(); await expect(page.getByText('Your last payment did not go through')).toBeVisible()
  await manage('cancel'); await letter('pat@example.com', 'Your Audre plan will not renew'); await page.reload(); await expect(page.getByText(/Canceled\. Ends on/)).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByRole('button', { name: 'Forgot your password?' }).click(); await page.getByLabel('Email').fill('pat@example.com'); await page.getByRole('button', { name: 'Send the link' }).click()
  await page.goto(linkIn(await letter('pat@example.com', 'Choose a new Audre password'))); await page.getByLabel('New password').fill('a different password'); await page.getByRole('button', { name: 'Save and sign in' }).click(); await expect(page.getByRole('link', { name: /Lamp/ })).toBeVisible()
})
test('two-step sign-in, from the picture to a recovery code', async ({ page }) => {
  await join_(page, 5, 'two@example.com'); await page.goto('/#/settings'); await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('img', { name: 'QR code' })).toBeVisible(); const { violations } = await new AxeBuilder({ page }).analyze(); expect(violations.map(v => v.id)).toEqual([]); await page.screenshot({ path: 'test-results/hosted-two-step.png' })
  const secret = new URL((await page.getByRole('link', { name: 'open your authenticator app' }).getAttribute('href'))!).searchParams.get('secret')!, letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', bits = [...secret].map(l => letters.indexOf(l).toString(2).padStart(5, '0')).join('')
  await page.getByLabel('Code', { exact: true }).fill(codeFor(Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)), stepAt())); await page.getByRole('button', { name: 'Turn on', exact: true }).click()
  const shown = page.getByRole('list', { name: 'Recovery codes' }).getByRole('listitem'); await expect(shown).toHaveCount(8); const [spare, second] = await shown.allTextContents(); await page.getByRole('button', { name: 'I saved them' }).click(); await expect(page.getByRole('button', { name: 'Turn off two-step sign-in' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByLabel('Email').fill('two@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByLabel('Code', { exact: true }).fill(spare!); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await expect(page.getByText('Signed in as two@example.com')).toBeVisible()
  // The person can see all of it, and hears about a browser that is new to the account.
  await page.getByText('Recent account activity').click(); const list = page.locator('details', { hasText: 'Recent account activity' }).getByRole('listitem'); await expect(list).toHaveText([/^Signed in with your password and a code Chrome on /, /^Two-step sign-in turned on /, /^Account created /])
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([]); await page.screenshot({ path: 'test-results/hosted-activity.png', fullPage: true })
  await page.context().clearCookies(); await page.goto('/'); await page.getByLabel('Email').fill('two@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByLabel('Code', { exact: true }).fill(second!); await page.getByRole('button', { name: 'Sign in', exact: true }).click(); await page.getByRole('heading', { name: 'What would you like to hear?' }).waitFor()
  expect(await letter('two@example.com', 'New sign-in to your Audre account')).toContain('Chrome on ')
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
  await page.goto('/'); await page.getByLabel('Email').waitFor(); await check('sign-in'); await page.getByRole('button', { name: 'Create an account' }).click(); await check('sign-up'); await page.goto(invites[n]!); await page.getByLabel(/I understand/).waitFor(); await check('join'); await page.goto('/#/email/x'); await page.getByRole('button', { name: 'Use this address' }).waitFor(); await check('new-address'); await page.goto('/#/reset/x'); await page.getByLabel('New password').waitFor(); await check('reset')
  await join_(page, n, `access${n}@example.com`); await page.goto('/#/settings'); await page.getByText('Signed in as').waitFor(); await page.getByText('$7.99 a month').waitFor(); await check('settings')
  for (const [button, name] of [['Change password', 'password'], ['Change email', 'email'], ['Create an access key', 'key'], ['Delete account…', 'delete']] as const) { await page.getByRole('button', { name: button }).click(); await page.locator('dialog').waitFor(); await check(name); await page.keyboard.press('Escape'); await page.locator('dialog').waitFor({ state: 'detached' }) }
})

test('a book is blocked after a complaint, its owner is told, and it comes back', async ({ page }) => {
  await join_(page, 19, 'blocked@example.com'); await addText(page, 'Lamp', 'The lamp was lit.'); await page.goto('/#/'); const link = page.getByRole('link', { name: /Lamp/ }), address = new URL((await link.getAttribute('href'))!, page.url()).href
  operate('block', 'blocked@example.com', address); expect(operate('blocked')).toContain('blocked@example.com'); const told = await letter('blocked@example.com', 'A book in your Audre library was blocked'); expect(told).toContain('/#/settings'); expect(told).not.toContain('Lamp')
  await page.reload(); await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); await expect(link).toHaveCount(0); await page.goto('/#/settings'); await expect(page.getByRole('heading', { name: 'Blocked books' })).toBeVisible(); await expect(page.getByText('Lamp', { exact: true })).toBeVisible()
  expect((await new AxeBuilder({ page }).analyze()).violations.map(v => v.id)).toEqual([]); await page.screenshot({ path: 'test-results/hosted-blocked.png', fullPage: true })
  operate('unblock', 'blocked@example.com', address); await letter('blocked@example.com', 'A book in your Audre library is available again'); await page.goto('/#/'); await page.reload(); await link.click(); await expect(page.getByText('The lamp was lit.')).toBeVisible()
})
test('the admin page: two-step first, then invite, change, lock and look back', async ({ page, browser }) => {
  await join_(page, 7, 'boss@example.com'); await page.goto('/#/admin'); await expect(page.getByRole('heading', { name: 'Admin' })).toHaveCount(0)
  operate('admin', 'boss@example.com')
  await page.goto('/#/settings'); await page.reload(); await page.getByRole('link', { name: 'Admin page' }).click(); await expect(page.getByRole('alert')).toContainText('two-step sign-in'); await page.getByRole('link', { name: 'Open Settings' }).click()
  await page.getByRole('button', { name: 'Turn on two-step sign-in' }).click(); await page.getByLabel('Current password').fill(PASSWORD); await page.getByRole('button', { name: 'Continue' }).click()
  const secret = new URL((await page.getByRole('link', { name: 'open your authenticator app' }).getAttribute('href'))!).searchParams.get('secret')!, bits = [...secret].map(l => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(l).toString(2).padStart(5, '0')).join('')
  await page.getByLabel('Code', { exact: true }).fill(codeFor(Uint8Array.from({ length: 20 }, (_, i) => parseInt(bits.slice(i * 8, i * 8 + 8), 2)), stepAt())); await page.getByRole('button', { name: 'Turn on', exact: true }).click(); await page.getByRole('button', { name: 'I saved them' }).click()
  await page.getByRole('link', { name: 'Admin page' }).click(); await expect(page.getByRole('heading', { name: 'This service' })).toBeVisible()
  await page.getByRole('button', { name: 'Invite someone' }).click(); await page.getByLabel('Email', { exact: true }).fill('guest@example.com'); await page.getByRole('button', { name: 'Send the invitation' }).click(); await expect(page.getByRole('status')).toContainText('Sent to guest@example.com')
  const guest = await (await browser.newContext()).newPage(), link = /http\S+/.exec(await letter('guest@example.com', 'Your invitation to Audre'))![0]
  await guest.goto(link); await guest.getByLabel('Email').fill('guest@example.com'); await guest.getByLabel('Password').fill(PASSWORD); await guest.getByLabel(/I understand/).check(); await guest.getByLabel(/I accept/).check(); await guest.getByRole('button', { name: 'Create account' }).click(); await guest.getByRole('heading', { name: 'What would you like to hear?' }).waitFor()
  await page.getByLabel('Search by email').fill('guest@'); await page.getByRole('button', { name: 'Change guest@example.com' }).click(); await page.getByLabel('Storage in GB').fill('3'); await page.getByRole('button', { name: 'Save', exact: true }).click(); await expect(page.getByText('set the limits of guest@example.com (5 h, 3 GB)')).toBeVisible()
  await page.getByRole('button', { name: 'Change guest@example.com' }).click(); await page.getByRole('button', { name: 'Lock the account' }).click(); await expect(page.getByText('· Locked')).toBeVisible(); await guest.reload(); await expect(guest.getByRole('heading', { name: 'Open your library' })).toBeVisible()
  for (const [scheme, width] of [['light', 1200], ['dark', 390]] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' }); await page.setViewportSize({ width, height: 800 })
    const check = async (name: string) => { const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map(v => `${name}: ${v.id} ${v.nodes.map(x => x.target.join(' ')).slice(0, 3)}`)).toEqual([]); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name} fits`).toBe(true); await page.screenshot({ path: `test-results/hosted-${name}-${scheme}.png`, fullPage: true }) }
    await check('admin'); await page.getByRole('button', { name: 'Change guest@example.com' }).click(); await check('admin-change'); await page.keyboard.press('Escape')
  }
})

test('an assistant asks for access, and gets it only after a yes', async ({ page }) => {
  const got: string[] = [], server = createServer((q, r) => { got.push(q.url!); r.end('Connected.') }).listen(0, '127.0.0.1'); await new Promise(r => server.once('listening', r)); const back = `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`
  try {
    await join_(page, 18, 'asked@example.com'); const { client_id } = await (await page.context().request.post('/oauth/register', { data: { client_name: 'Desk helper', redirect_uris: ['http://127.0.0.1/callback'] } })).json()
    const verifier = randomBytes(32).toString('base64url'), go = `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id, redirect_uri: back, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', state: 's1' })}`
    // Signed out, a person signs in first and lands on the question.
    await page.goto('/#/settings'); await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await page.getByRole('heading', { name: 'Open your library' }).waitFor(); const opened = await page.goto(go); expect(opened!.headers()['cross-origin-opener-policy']).toBe('unsafe-none'); await page.getByLabel('Email').fill('asked@example.com'); await page.getByLabel('Password').fill(PASSWORD); await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await expect(page.getByRole('heading', { name: 'Let a program on this computer read your library?' })).toBeVisible(); await expect(page.getByText('Desk helper')).toBeVisible(); await expect(page.getByText('Signed in as asked@example.com')).toBeVisible()
    for (const [scheme, width] of [['light', 1200], ['dark', 390]] as const) { await page.emulateMedia({ colorScheme: scheme }); await page.setViewportSize({ width, height: 800 }); const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map(v => v.id)).toEqual([]); if (process.env.AUDRE_SHOTS) await page.screenshot({ path: `${process.env.AUDRE_SHOTS}/allow-${scheme}.png` }) }
    await page.getByRole('button', { name: 'Cancel' }).click(); await page.waitForURL(/error=access_denied/); await page.goto(go); await page.getByRole('button', { name: 'Allow' }).click(); await page.waitForURL(/code=/); const code = new URL(page.url()).searchParams.get('code')!
    const { access_token } = await (await page.context().request.post('/oauth/token', { form: { grant_type: 'authorization_code', code, client_id, redirect_uri: back, code_verifier: verifier } })).json(), call = () => page.context().request.post('/api/v1/mcp', { headers: { authorization: `Bearer ${access_token}`, cookie: '' }, data: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }); expect((await call()).status()).toBe(200)
    await page.goto('/#/settings'); await page.getByRole('button', { name: /^Sign out Desk helper \(this computer\)/ }).click(); await expect(page.getByText('Signed out there.')).toBeVisible(); expect((await call()).status()).toBe(401)
    await page.goto(go.replace('127.0.0.1', 'evil.example')); await expect(page.getByRole('alert')).toBeVisible(); await expect(page.getByRole('button', { name: 'Allow' })).toHaveCount(0); expect(got.some(u => u.includes('code='))).toBe(true)
  } finally { server.closeAllConnections(); server.close() }
})

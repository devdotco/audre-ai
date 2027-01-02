// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { dress, messages } from '../src/mail.ts'
import { createHmac } from 'node:crypto'
import { FILES, nameIn, page, partOf, readPass } from '../src/part-of.ts'

const web = join(import.meta.dirname, '../../web')
test('the program takes the name of TLK.ai, but the free app keeps its own', () => {
  expect(nameIn('You already have an Audre account')).toBe('You already have a TLK.ai Books account')
  expect(nameIn('The free Audre app.')).toBe('The free Audre app.')
  expect(partOf('')).toBeUndefined(); expect(partOf('tlk')).toBe('tlk'); expect(() => partOf('other')).toThrow('AUDRE_PART_OF')
})
test('every message says the same in TLK.ai’s look, and a link stays exactly as it was', () => {
  const link = 'https://app.test/#/reset/abc_DEF-123', all = [messages.signUp('https://app.test/#/start/x'), messages.invited('https://app.test/#/join/x'), messages.haveOne('https://app.test'), messages.reset(link), messages.newAddress('https://app.test/#/email/x'), messages.addressChanged(), messages.newBrowser('Firefox', 'today', 'https://app.test'), messages.passwordChanged('https://app.test'), messages.keyCreated('https://app.test'), messages.passkeyAdded('https://app.test'), messages.assistant('a<b>.test', 'https://app.test'), messages.blocked('https://app.test', 'https://tlk.ai/books/terms'), messages.unblocked('https://app.test'), messages.twoStep(true, 'https://app.test'), messages.failed('https://app.test'), messages.canceled('May 1', 'https://app.test'), messages.started('TLK.ai Books', '$7.99', 'https://app.test', 'DEV.co'), messages.ended('https://app.test')]
  for (const m of all) { const d = dress({ to: 'a@b.c', ...m }); for (const t of [d.subject, d.text, d.html!]) { expect(t).not.toMatch(/\bAudre\b(?! app)/); expect(t).not.toMatch(/\ban TLK/) } expect(d.html).not.toContain('<b>') }
  const d = dress({ to: 'a@b.c', ...messages.reset(link) }); expect(d.text).toContain(link); expect(d.html).toContain(`href="${link}"`); expect(d.html).toContain('Choose a password</a>')
})
test('the page and the home screen carry the name, and each branded file exists', () => {
  const html = page(readFileSync(join(web, 'index.html'), 'utf8')); expect(html).toContain('data-part-of="tlk"'); expect(html).not.toMatch(/Audre/)
  for (const f of FILES) expect(readFileSync(join(web, 'public/tlk', f)).length).toBeGreaterThan(100)
  expect(JSON.parse(readFileSync(join(web, 'public/tlk/app.webmanifest'), 'utf8'))).toMatchObject({ name: 'TLK.ai Books', id: '/', start_url: '/' })
})

const SECRET = 'only-for-these-tests-0123456789abcdef', HOME = 'https://app.test'
/** The same few lines as lib/books/pass.ts in TLK.ai. */
const write = (p: object, secret = SECRET) => { const b = Buffer.from(JSON.stringify(p)).toString('base64url'); return `${b}.${createHmac('sha256', secret).update(`tlk-books-pass.${b}`).digest('base64url')}` }
const good = (more: object = {}) => ({ email: 'Ann@Example.com', state: 's'.repeat(32), id: crypto.randomUUID(), to: HOME, until: Date.now() + 60_000, ...more })
test('a pass counts only when it is ours, for here, and fresh', () => {
  expect(readPass(SECRET, write(good()), HOME)?.email).toBe('ann@example.com')
  for (const bad of [write(good(), 'another secret that is long enough'), write(good({ to: 'https://else.test' })), write(good({ until: Date.now() - 1 })), write(good({ until: Date.now() + 9e6 })), write(good({ id: 'short' })), `${write(good())}x`, 'x.y', '', '.']) expect(readPass(SECRET, bad, HOME)).toBeUndefined()
  const [, mark] = write(good()).split('.'); expect(readPass(SECRET, `${Buffer.from(JSON.stringify(good({ email: 'boss@example.com' }))).toString('base64url')}.${mark}`, HOME)).toBeUndefined()
})

// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { dress, messages } from '../src/mail.ts'
import { FILES, nameIn, page, partOf } from '../src/part-of.ts'

const web = join(import.meta.dirname, '../../web')
test('the program takes the name of TLK.ai, but plans and the free app keep theirs', () => {
  expect(nameIn('You already have an Audre account')).toBe('You already have a TLK.ai Books account')
  expect(nameIn('Your Audre Cloud plan. The free Audre app.')).toBe('Your Audre Cloud plan. The free Audre app.')
  expect(partOf('')).toBeUndefined(); expect(partOf('tlk')).toBe('tlk'); expect(() => partOf('other')).toThrow('AUDRE_PART_OF')
})
test('every message says the same in TLK.ai’s look, and a link stays exactly as it was', () => {
  const link = 'https://app.test/#/reset/abc_DEF-123', all = [messages.signUp('https://app.test/#/start/x'), messages.invited('https://app.test/#/join/x'), messages.haveOne('https://app.test'), messages.reset(link), messages.newAddress('https://app.test/#/email/x'), messages.addressChanged(), messages.newBrowser('Firefox', 'today', 'https://app.test'), messages.passwordChanged('https://app.test'), messages.keyCreated('https://app.test'), messages.passkeyAdded('https://app.test'), messages.assistant('a<b>.test', 'https://app.test'), messages.blocked('https://app.test', 'https://tlk.ai/books/terms'), messages.unblocked('https://app.test'), messages.twoStep(true, 'https://app.test'), messages.failed('https://app.test'), messages.canceled('May 1', 'https://app.test'), messages.started('Audre Cloud', '$7.99', 'https://app.test', 'DEV.co'), messages.ended('https://app.test')]
  for (const m of all) { const d = dress({ to: 'a@b.c', ...m }); for (const t of [d.subject, d.text, d.html!]) { expect(t).not.toMatch(/\bAudre\b(?! (app|Cloud))/); expect(t).not.toMatch(/\ban TLK/) } expect(d.html).not.toContain('<b>') }
  const d = dress({ to: 'a@b.c', ...messages.reset(link) }); expect(d.text).toContain(link); expect(d.html).toContain(`href="${link}"`); expect(d.html).toContain('Choose a password</a>')
})
test('the page and the home screen carry the name, and each branded file exists', () => {
  const html = page(readFileSync(join(web, 'index.html'), 'utf8')); expect(html).toContain('data-part-of="tlk"'); expect(html).not.toMatch(/Audre/)
  for (const f of FILES) expect(readFileSync(join(web, 'public/tlk', f)).length).toBeGreaterThan(100)
  expect(JSON.parse(readFileSync(join(web, 'public/tlk/app.webmanifest'), 'utf8'))).toMatchObject({ name: 'TLK.ai Books', id: '/', start_url: '/' })
})

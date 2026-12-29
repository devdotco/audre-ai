// SPDX-License-Identifier: AGPL-3.0-only
/** Lets people notice when someone else gets in: what happened to their account lately, which browsers it knows, and whether a new password is already on a leaked list. */
import { createHash, randomBytes } from 'node:crypto'
import type { Database } from './db.ts'

export const KINDS = ['joined', 'signed_in', 'code_refused', 'password_changed', 'password_reset', 'email_changed', 'two_step_on', 'two_step_off', 'passkey_added', 'passkey_removed', 'key_created', 'assistant_allowed'] as const
export type HappeningKind = typeof KINDS[number]
export interface Happening { at: string; kind: HappeningKind; detail: string; device: string }
/** How long the list goes back. The privacy policy says the same. */
const DAYS = 90, KNOWN_DAYS = 400

/** Only the family of browser and system, never the whole line a browser sends, which can point to one person. */
export function deviceName(agent = ''): string {
  const first = (names: [RegExp, string][]) => names.find(([p]) => p.test(agent))?.[1]
  const system = first([[/iPhone|iPod/, 'an iPhone'], [/iPad/, 'an iPad'], [/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'a Chromebook'], [/Macintosh|Mac OS X/, 'a Mac'], [/Linux|X11/, 'Linux']])
  const browser = first([[/\bEdg(?:e|A|iOS)?\//, 'Edge'], [/\bOPR\//, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/\b(?:Firefox|FxiOS)\//, 'Firefox'], [/\b(?:(?:Headless)?Chrome|CriOS|Chromium)\//, 'Chrome'], [/\bVersion\/.*Safari\//, 'Safari']])
  return browser && system ? `${browser} on ${system}` : browser ?? (system ? `A browser on ${system}` : 'An app or a script')
}

export const newDevice = () => randomBytes(24).toString('base64url')
export class Safety {
  readonly #db: Database
  constructor(db: Database) { this.#db = db }
  /** `detail` is ours or the person's own words, never the text of a book. */
  async note(account: string, kind: HappeningKind, device: string, detail = ''): Promise<void> { await this.#db.as(account, q => q.query('INSERT INTO activity (account_id, kind, device, detail) VALUES ($1, $2, $3, $4)', [account, kind, device, detail.slice(0, 200)])) }
  /** The code was wrong, so nobody is signed in and only the address is known. */
  async refused(email: string, device: string): Promise<void> { const { rows: [a] } = await this.#db.pool.query('SELECT id FROM accounts WHERE email = $1', [email.trim().toLowerCase()]); if (a) await this.note(a.id, 'code_refused', device) }
  /**
   * After any way in. Says whose account it is, and whether this browser has opened it before.
   * The mark kept for a browser differs for each account, so it cannot tell which accounts share one.
   */
  async arrived(token: string, browser: string, device: string): Promise<{ account: string; email: string; known: boolean } | undefined> {
    const { rows: [a] } = await this.#db.pool.query('UPDATE sessions s SET device = $2 FROM accounts a WHERE a.id = s.account_id AND s.hash = $1 RETURNING a.id, a.email', [createHash('sha256').update(token).digest('hex'), device]); if (!a) return undefined
    const mark = createHash('sha256').update(`${a.id} ${browser}`).digest('hex')
    const { rows: [r] } = await this.#db.as(a.id, q => q.query('INSERT INTO devices (account_id, mark) VALUES ($1, $2) ON CONFLICT (account_id, mark) DO UPDATE SET seen_at = now() RETURNING xmax = 0 AS fresh', [a.id, mark]))
    return { account: a.id, email: a.email, known: !r.fresh }
  }
  async list(account: string): Promise<Happening[]> { return (await this.#db.as(account, q => q.query('SELECT at, kind, detail, device FROM activity WHERE account_id = $1 AND at > now() - make_interval(days => $2) ORDER BY at DESC, id DESC LIMIT 50', [account, DAYS]))).rows.map(r => ({ ...r, at: r.at.toISOString() })) }
}
export async function sweepSafety(db: Database): Promise<void> {
  await db.system(async q => { await q.query('DELETE FROM activity WHERE at < now() - make_interval(days => $1)', [DAYS]); await q.query('DELETE FROM devices WHERE seen_at < now() - make_interval(days => $1)', [KNOWN_DAYS]) })
}

/**
 * Asks Have I Been Pwned whether a password is on a public list of leaked ones. It is sent only the first 5 of the 40 characters of a scrambled form,
 * which hundreds of passwords share, and never who is asking. If it cannot answer, the password is allowed.
 */
export const leakedPasswords = (get: typeof fetch = fetch) => async (password: string): Promise<boolean> => {
  const scrambled = createHash('sha1').update(password).digest('hex').toUpperCase()
  try {
    const r = await get(`https://api.pwnedpasswords.com/range/${scrambled.slice(0, 5)}`, { headers: { 'Add-Padding': 'true', 'User-Agent': 'Audre' }, redirect: 'error', signal: AbortSignal.timeout(3000) }); if (!r.ok) throw new Error('refused')
    // Padding lines have a count of zero.
    return (await r.text()).split(/\r?\n/).some(l => { const [rest, count] = l.split(':'); return rest === scrambled.slice(5) && Number(count) > 0 })
  } catch { console.error('[audre] the list of leaked passwords did not answer'); return false }
}

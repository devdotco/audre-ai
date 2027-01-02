// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Database } from './db.ts'
import { base32, matchingStep, recoveryCodes, recoveryHash, type Seal } from './two-step.ts'

export class CloudError extends Error { readonly status: 400 | 401 | 402 | 403 | 404 | 405 | 409 | 413 | 422 | 429 | 500 | 501 | 502 | 503; readonly code: string; constructor(status: CloudError['status'], code: string, message: string) { super(message); this.status = status; this.code = code } }
/** Someone without a plan has not filled anything up. */
export const noRoom = (limit: number) => limit > 0 ? new CloudError(413, 'storage_full', 'Your storage is full. Delete a book or an audiobook, then try again.') : new CloudError(402, 'no_plan', 'Choose a plan under Settings first. Then you can add books and make speech here.')
const hash = (token: string) => createHash('sha256').update(token).digest('hex'), token = () => randomBytes(32).toString('base64url')
/** Checking a password takes a processor core and memory for a moment. Only a few at a time, so a crowd at the door cannot stop those inside. */
let checking = 0; const line: (() => void)[] = []
async function inTurn<T>(work: () => Promise<T>): Promise<T> {
  if (checking >= 2) { if (line.length >= 100) throw new CloudError(503, 'busy', 'Many people are signing in right now. Try again in a minute.'); await new Promise<void>(go => line.push(go)) } else checking++
  try { return await work() } finally { const next = line.shift(); if (next) next(); else checking-- }
}
const N = 2 ** 15, derive = (password: string, salt: Buffer, n = N) => inTurn(() => new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, { N: n, r: 8, p: 3, maxmem: 256 * 1024 * 1024 }, (e, key) => e ? reject(e) : resolve(key))))
const seal = async (password: string) => { const salt = randomBytes(16); return `scrypt$${N}$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}` }
const opens = async (password: string, sealed: string) => { const [, n, salt, key] = sealed.split('$'); return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64'), Number(n)), Buffer.from(key!, 'base64')) }
let decoy: Promise<string> | undefined
const SESSION_DAYS = 30

export interface Account { id: string; email: string; hours: number; storageGigabytes: number; twoStep: boolean; /** This visit began with a passkey, or with a code after the password. */ strong: boolean; /** Has at least one passkey. */ passkeys: boolean; /** Signed in with an access key, not a password. */ key: boolean; admin: boolean }
export class Accounts {
  readonly #db: Database
  readonly #seal: Seal | undefined
  constructor(db: Database, seal?: Seal) { this.#db = db; this.#seal = seal }
  get twoStepAvailable(): boolean { return !!this.#seal }

  /** Counts tries in the database, so the limit holds across every server. */
  async limit(key: string, most: number, seconds: number): Promise<void> {
    const { rows: [r] } = await this.#db.pool.query(`INSERT INTO attempts VALUES ($1, 1, now() + make_interval(secs => $2)) ON CONFLICT (key) DO UPDATE SET count = CASE WHEN attempts.resets_at < now() THEN 1 ELSE attempts.count + 1 END, resets_at = CASE WHEN attempts.resets_at < now() THEN excluded.resets_at ELSE attempts.resets_at END RETURNING count`, [hash(key), seconds])
    if (r.count > most) throw new CloudError(429, 'slow_down', 'Too many attempts. Wait a while, then try again.')
  }
  /** `sealed` is the password that was checked. If it was changed or the account was locked in the meantime, no session begins. */
  async #session(account: string, { name = null, days = SESSION_DAYS, strong = false, reading = false, sealed }: { name?: string | null; days?: number; strong?: boolean; reading?: boolean; sealed?: string } = {}): Promise<string> {
    const t = token(), r = await this.#db.pool.query('INSERT INTO sessions (hash, account_id, name, expires_at, strong, reading) SELECT $1, id, $3, now() + make_interval(days => $4), $5, $7 FROM accounts WHERE id = $2 AND NOT disabled AND ($6::text IS NULL OR password = $6) FOR SHARE', [hash(t), account, name, days, strong, sealed ?? null, reading])
    if (!r.rowCount) throw new CloudError(401, 'wrong_password', 'That email and password do not match an account.'); return t
  }

  async signIn(email: string, password: string, from: string, code = ''): Promise<string> {
    email = email.trim().toLowerCase()
    await this.limit(`from ${from}`, 30, 900); await this.limit(`email ${email}`, 10, 900)
    const { rows: [a] } = await this.#db.pool.query('SELECT id, password, disabled, totp FROM accounts WHERE email = $1', [email])
    // The same work is done for an unknown address, so timing does not reveal who has an account.
    const right = await opens(password, a?.password ?? await (decoy ??= seal(token())))
    if (!a || !right || a.disabled) throw new CloudError(401, 'wrong_password', 'That email and password do not match an account.')
    if (a.totp) {
      if (!code.trim()) throw new CloudError(401, 'code_needed', 'Enter the code from your authenticator app.')
      if (!await this.#passes(a.id, code)) throw new CloudError(401, 'wrong_code', 'That code is not right, or was already used. Wait for the next one, or use a recovery code.')
    }
    await this.#db.pool.query('DELETE FROM attempts WHERE key = $1', [hash(`email ${email}`)])
    return this.#session(a.id, { strong: !!a.totp, sealed: a.password })
  }
  /**
   * TLK.ai vouches for the address, as an emailed link would. Two-step sign-in is still asked for, and a locked account stays locked.
   * Someone new gets an account with a password nobody knows. They can choose one later with an emailed link.
   */
  async vouched(pass: { email: string; id: string }, from: string, { code = '', terms, start }: { code?: string | undefined; terms?: string | undefined; start?: { hours: number; storageGigabytes: number } | undefined }): Promise<{ session: string; joined: boolean }> {
    await this.limit(`from ${from}`, 30, 900)
    const find = async () => (await this.#db.pool.query('SELECT id, disabled, totp, password FROM accounts WHERE email = $1', [pass.email])).rows[0]
    let a = await find(); const joined = !a
    if (a?.disabled) throw new CloudError(403, 'locked', 'This account is locked. Contact us if you think that is a mistake.')
    if (a?.totp) {
      await this.limit(`email ${pass.email}`, 10, 900)
      if (!code.trim()) throw new CloudError(401, 'code_needed', 'Enter the code from your authenticator app.')
      if (!await this.#passes(a.id, code)) throw new CloudError(401, 'wrong_code', 'That code is not right, or was already used. Wait for the next one, or use a recovery code.')
    }
    if (!a && !start) throw new CloudError(403, 'closed', 'New accounts need an invitation.')
    if (!a && !terms) throw new CloudError(409, 'terms', 'Accept the terms and privacy policy to continue.')
    // Counting to one is what uses a pass up.
    await this.limit(`pass ${pass.id}`, 1, 600)
    if (!a) { await this.#db.pool.query('INSERT INTO accounts (email, password, hours, storage_gb, terms, terms_at) VALUES ($1, $2, $3, $4, $5, now()) ON CONFLICT DO NOTHING', [pass.email, await seal(token()), start!.hours, start!.storageGigabytes, terms]); a = await find() }
    return { session: await this.#session(a.id, { strong: !!a.totp, sealed: a.password }), joined }
  }
  /** An assistant's key is nobody, except where `reading` is asked for. There, every other key is nobody. */
  async who(t: string | undefined, reading = false): Promise<Account | undefined> {
    if (!t) return undefined
    const { rows: [r] } = await this.#db.pool.query(`SELECT a.id, a.email, a.hours, a.storage_gb, a.totp IS NOT NULL AS two_step, s.strong, EXISTS (SELECT 1 FROM passkeys p WHERE p.account_id = a.id) AS passkeys, a.admin, s.hash, s.name, s.used_at < now() - interval '1 day' AS stale FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.hash = $1 AND s.reading = $2 AND s.expires_at > now() AND NOT a.disabled`, [hash(t), reading])
    if (r?.stale) await this.#db.pool.query(`UPDATE sessions SET used_at = now(), expires_at = CASE WHEN name IS NULL THEN now() + make_interval(days => $2) ELSE expires_at END WHERE hash = $1`, [r.hash, SESSION_DAYS])
    return r && { id: r.id, email: r.email, hours: r.hours, storageGigabytes: r.storage_gb, twoStep: r.two_step, strong: r.strong, passkeys: r.passkeys, key: r.name !== null, admin: r.admin }
  }
  async signOut(t: string): Promise<void> { await this.#db.pool.query('DELETE FROM sessions WHERE hash = $1', [hash(t)]) }
  async sessions(account: string, current: string): Promise<object[]> { return (await this.#db.pool.query('SELECT left(hash, 16) AS id, name, device, reading, created_at, used_at, hash = $2 AS current FROM sessions WHERE account_id = $1 AND expires_at > now() ORDER BY used_at DESC', [account, hash(current)])).rows.map(r => ({ id: r.id, name: r.name, device: r.device, reading: r.reading, createdAt: r.created_at, usedAt: r.used_at, current: r.current })) }
  async revoke(account: string, id: string): Promise<boolean> { return ((await this.#db.pool.query('DELETE FROM sessions WHERE account_id = $1 AND left(hash, 16) = $2', [account, id])).rowCount ?? 0) > 0 }
  /** After the passkey itself was checked. */
  passkeySession(account: string): Promise<string> { return this.#session(account, { strong: true }) }
  /** For scripts. Shown once, and can be revoked like any session. */
  createToken(account: string, name: string, sealed: string, reading = false): Promise<string> { return this.#session(account, { name, days: 365, sealed, reading }) }

  async invite(email: string | null, hours: number, storageGigabytes: number, days = 14): Promise<string> { const t = token(); await this.#db.pool.query("INSERT INTO links (hash, kind, email, hours, storage_gb, expires_at) VALUES ($1, 'invite', $2, $3, $4, now() + make_interval(days => $5))", [hash(t), email?.trim().toLowerCase() ?? null, hours, storageGigabytes, days]); return t }
  /** Counts before sending any message, whether or not the address has an account, so the answer reveals nothing. */
  async mayWrite(email: string, from: string): Promise<void> { await this.limit(`mail from ${from}`, 10, 3600); await this.limit(`mail to ${email.trim().toLowerCase()}`, 3, 3600) }
  /** Counted only when a message really goes out, and apart for each kind, so a robot that asks for made-up addresses cannot use up everyone's password links. */
  mayPost(kind: string): Promise<void> { return this.limit(`mail to everyone ${kind}`, 300, 3600) }
  async has(email: string): Promise<boolean> { return !!(await this.#db.pool.query('SELECT 1 FROM accounts WHERE email = $1', [email.trim().toLowerCase()])).rowCount }
  /** An invitation bound to an address already proves it, so `email` may be left out for those. */
  async join(invite: string, email: string | undefined, password: string, from: string, terms?: string): Promise<string> {
    email = email?.trim().toLowerCase(); await this.limit(`from ${from}`, 30, 900)
    const sealed = await seal(password), c = await this.#db.pool.connect()
    try {
      await c.query('BEGIN')
      // Deleting the invitation is what uses it up, so two people cannot both get in with one.
      const { rows: [i] } = await c.query("DELETE FROM links WHERE hash = $1 AND kind = 'invite' AND expires_at > now() AND coalesce(email, $2) = coalesce($2, email) RETURNING email, hours, storage_gb", [hash(invite), email ?? null])
      if (!i) throw new CloudError(403, 'invalid_invite', 'This invitation is not valid for that email address, or it has been used.')
      const { rows: [a] } = await c.query('INSERT INTO accounts (email, password, hours, storage_gb, terms, terms_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $5::text IS NOT NULL THEN now() END) ON CONFLICT DO NOTHING RETURNING id', [email ?? i.email, sealed, i.hours, i.storage_gb, terms ?? null])
      if (!a) throw new CloudError(409, 'exists', 'There is already an account with that email address. Sign in instead.')
      await c.query('COMMIT'); return await this.#session(a.id)
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  }
  /** Returns the password as it is kept, for `createToken`. */
  async confirm(account: string, password: string): Promise<string> {
    await this.limit(`confirm ${account}`, 10, 900)
    const { rows: [a] } = await this.#db.pool.query('SELECT password FROM accounts WHERE id = $1', [account])
    if (!a || !await opens(password, a.password)) throw new CloudError(403, 'wrong_password', 'That is not your current password.'); return a.password
  }
  /** Signs out everywhere, tokens included, and forgets which browsers were known. The password changes first, so that a sign-in going on at that moment either sees the new one or is ended here. */
  async #change(account: string, password: string): Promise<void> {
    const sealed = await seal(password), c = await this.#db.pool.connect()
    try { await c.query('BEGIN'); await c.query('UPDATE accounts SET password = $2 WHERE id = $1', [account, sealed]); await c.query('DELETE FROM sessions WHERE account_id = $1', [account]); await c.query('DELETE FROM connections WHERE account_id = $1', [account]); await c.query('DELETE FROM links WHERE account_id = $1', [account]); await c.query("SELECT set_config('audre.account', $1, true)", [account]); await c.query('DELETE FROM devices WHERE account_id = $1', [account]); await c.query('COMMIT') } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  }
  /** Then starts one new session, as strong as the one that asked. */
  async setPassword(account: string, password: string, strong = false): Promise<string> { await this.#change(account, password); return this.#session(account, { strong }) }
  async resetLink(email: string): Promise<string> { const t = token(), r = await this.#db.pool.query("INSERT INTO links (hash, kind, account_id, expires_at) SELECT $1, 'reset', id, now() + interval '1 hour' FROM accounts WHERE email = $2", [hash(t), email.trim().toLowerCase()]); if (!r.rowCount) throw new Error('No account has that email address.'); return t }
  /** Nothing changes until the new address opens its link. */
  async startEmail(account: string, email: string): Promise<string> { const t = token(); await this.#db.pool.query("WITH old AS (DELETE FROM links WHERE account_id = $2 AND kind = 'email') INSERT INTO links (hash, kind, account_id, email, expires_at) VALUES ($1, 'email', $2, $3, now() + interval '1 day')", [hash(t), account, email.trim().toLowerCase()]); return t }
  /** `old` is the address that was replaced. */
  async finishEmail(t: string, from: string): Promise<{ account: string; old: string }> {
    await this.limit(`from ${from}`, 30, 900)
    const { rows: [l] } = await this.#db.pool.query("DELETE FROM links WHERE hash = $1 AND kind = 'email' AND expires_at > now() RETURNING account_id, email", [hash(t)]); if (!l) throw new CloudError(403, 'invalid_link', 'This link has expired or was already used.')
    const { rows: [old] } = await this.#db.pool.query('SELECT email FROM accounts WHERE id = $1', [l.account_id])
    // A reset link sent to the old address must stop working too.
    try { await this.#db.pool.query("WITH old AS (DELETE FROM links WHERE account_id = $1) UPDATE accounts SET email = $2 WHERE id = $1", [l.account_id, l.email]) } catch (e) { if ((e as { code?: string }).code === '23505') throw new CloudError(409, 'exists', 'Another account uses that address.'); throw e }
    return { account: l.account_id, old: old.email }
  }
  /** Someone with two-step sign-in still needs their code, so for them a reset ends at the sign-in page. */
  async reset(t: string, password: string, from: string): Promise<{ account: string; email: string; session?: string }> {
    await this.limit(`from ${from}`, 30, 900)
    const { rows: [l] } = await this.#db.pool.query("DELETE FROM links WHERE hash = $1 AND kind = 'reset' AND expires_at > now() RETURNING account_id", [hash(t)])
    if (!l) throw new CloudError(403, 'invalid_link', 'This link has expired or was already used.')
    // Whoever lost control of an account gets all of it back, including from a passkey someone else added.
    await this.#change(l.account_id, password); await this.#db.pool.query('DELETE FROM passkeys WHERE account_id = $1', [l.account_id])
    // An email address alone must not lead to the admin page.
    const { rows: [a] } = await this.#db.pool.query('UPDATE accounts SET admin = admin AND totp IS NOT NULL WHERE id = $1 RETURNING email, totp IS NOT NULL AS two_step', [l.account_id])
    return { account: l.account_id, email: a.email, ...(a.two_step ? {} : { session: await this.#session(l.account_id) }) }
  }
  /** Checks a code and uses it up in one statement, so the same code cannot pass twice at the same moment. */
  async #passes(account: string, code: string): Promise<boolean> {
    code = code.replace(/\s/g, '')
    const { rows: [a] } = await this.#db.pool.query('SELECT totp, totp_step FROM accounts WHERE id = $1', [account]); if (!a?.totp || !this.#seal) return false
    const step = matchingStep(this.#seal.open(a.totp, account), code, Number(a.totp_step))
    if (step !== undefined) return !!(await this.#db.pool.query('UPDATE accounts SET totp_step = $2 WHERE id = $1 AND totp_step < $2', [account, step])).rowCount
    return !!(await this.#db.pool.query('UPDATE accounts SET recovery = array_remove(recovery, $2) WHERE id = $1 AND $2 = ANY(recovery)', [account, recoveryHash(code)])).rowCount
  }
  /** Nothing changes until a code from the app proves that the secret arrived. */
  async startTwoStep(account: string): Promise<string> {
    if (!this.#seal) throw new CloudError(501, 'unavailable', 'Two-step sign-in is not set up on this server.')
    const secret = randomBytes(20), r = await this.#db.pool.query('UPDATE accounts SET totp_pending = $2 WHERE id = $1 AND totp IS NULL', [account, this.#seal.close(secret, account)])
    if (!r.rowCount) throw new CloudError(409, 'already_on', 'Two-step sign-in is already on.')
    return base32(secret)
  }
  /** Returns the recovery codes, once. Every other session ends, because it began without a code. */
  async finishTwoStep(account: string, code: string, current: string): Promise<string[]> {
    await this.limit(`confirm ${account}`, 10, 900)
    const { rows: [a] } = await this.#db.pool.query('SELECT totp_pending FROM accounts WHERE id = $1 AND totp IS NULL', [account]); if (!a?.totp_pending || !this.#seal) throw new CloudError(409, 'not_started', 'Start again.')
    const step = matchingStep(this.#seal.open(a.totp_pending, account), code.replace(/\s/g, ''), 0); if (step === undefined) throw new CloudError(422, 'wrong_code', 'That code is not right. Check that your phone’s clock is correct, then try the next one.')
    const codes = recoveryCodes(), r = await this.#db.pool.query('UPDATE accounts SET totp = totp_pending, totp_pending = NULL, totp_step = $2, recovery = $3 WHERE id = $1 AND totp_pending = $4', [account, step, codes.map(recoveryHash), a.totp_pending])
    if (!r.rowCount) throw new CloudError(409, 'not_started', 'Start again.')
    await this.#db.pool.query('DELETE FROM sessions WHERE account_id = $1 AND hash <> $2', [account, hash(current)]); await this.#db.pool.query('DELETE FROM connections WHERE account_id = $1', [account]); await this.#db.pool.query('UPDATE sessions SET strong = true WHERE hash = $1', [hash(current)]); return codes
  }
  async stopTwoStep(account: string, code: string): Promise<void> { await this.limit(`confirm ${account}`, 10, 900); if (!await this.#passes(account, code)) throw new CloudError(403, 'wrong_code', 'That code is not right, or was already used.'); await this.#clearTwoStep('id', account) }
  /** For the operator, after making sure who is asking. */
  async clearTwoStep(email: string): Promise<void> { if (!await this.#clearTwoStep('email', email.trim().toLowerCase())) throw new Error('No account has that email address.') }
  async #clearTwoStep(by: 'id' | 'email', value: string): Promise<boolean> { return !!(await this.#db.pool.query(`UPDATE accounts SET totp = NULL, totp_pending = NULL, totp_step = 0, recovery = '{}' WHERE ${by} = $1`, [value])).rowCount }
  /** Only from the command line. The admin page also needs two-step sign-in to be on. */
  async setAdmin(email: string, admin: boolean): Promise<void> { if (admin && !this.#seal) throw new Error('Set AUDRE_SECRET first. Admins need two-step sign-in.'); if (!(await this.#db.pool.query('UPDATE accounts SET admin = $2 WHERE email = $1', [email.trim().toLowerCase(), admin])).rowCount) throw new Error('No account has that email address.') }
  async disable(email: string, disabled: boolean): Promise<void> { const r = await this.#db.pool.query('UPDATE accounts SET disabled = $2 WHERE email = $1 RETURNING id', [email.trim().toLowerCase(), disabled]); if (!r.rowCount) throw new Error('No account has that email address.'); if (disabled) for (const t of ['sessions', 'connections']) await this.#db.pool.query(`DELETE FROM ${t} WHERE account_id = $1`, [r.rows[0].id]) }
  /** Rows go at once. Files are listed for deletion in the same transaction, and the worker removes them. */
  async remove(account: string): Promise<void> { await this.#db.as(account, async q => { await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [`a/${account}/`]); await q.query('DELETE FROM accounts WHERE id = $1', [account]) }) }
}

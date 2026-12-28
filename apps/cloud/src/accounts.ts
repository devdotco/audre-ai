// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { Database } from './db.ts'

export class CloudError extends Error { readonly status: 400 | 401 | 402 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 501 | 503; readonly code: string; constructor(status: CloudError['status'], code: string, message: string) { super(message); this.status = status; this.code = code } }
const hash = (token: string) => createHash('sha256').update(token).digest('hex'), token = () => randomBytes(32).toString('base64url')
const N = 2 ** 15, derive = (password: string, salt: Buffer, n = N) => new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, { N: n, r: 8, p: 3, maxmem: 256 * 1024 * 1024 }, (e, key) => e ? reject(e) : resolve(key)))
const seal = async (password: string) => { const salt = randomBytes(16); return `scrypt$${N}$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}` }
const opens = async (password: string, sealed: string) => { const [, n, salt, key] = sealed.split('$'); return timingSafeEqual(await derive(password, Buffer.from(salt!, 'base64'), Number(n)), Buffer.from(key!, 'base64')) }
let decoy: Promise<string> | undefined
const SESSION_DAYS = 30

export interface Account { id: string; email: string; hours: number; storageGigabytes: number }
export class Accounts {
  readonly #db: Database
  constructor(db: Database) { this.#db = db }

  /** Counts tries in the database, so the limit holds across every server. */
  async limit(key: string, most: number, seconds: number): Promise<void> {
    const { rows: [r] } = await this.#db.pool.query(`INSERT INTO attempts VALUES ($1, 1, now() + make_interval(secs => $2)) ON CONFLICT (key) DO UPDATE SET count = CASE WHEN attempts.resets_at < now() THEN 1 ELSE attempts.count + 1 END, resets_at = CASE WHEN attempts.resets_at < now() THEN excluded.resets_at ELSE attempts.resets_at END RETURNING count`, [hash(key), seconds])
    if (r.count > most) throw new CloudError(429, 'slow_down', 'Too many attempts. Wait a while, then try again.')
  }
  async #session(account: string, name: string | null, days: number): Promise<string> { const t = token(); await this.#db.pool.query('INSERT INTO sessions (hash, account_id, name, expires_at) VALUES ($1, $2, $3, now() + make_interval(days => $4))', [hash(t), account, name, days]); return t }

  async signIn(email: string, password: string, from: string): Promise<string> {
    email = email.trim().toLowerCase()
    await this.limit(`from ${from}`, 30, 900); await this.limit(`email ${email}`, 10, 900)
    const { rows: [a] } = await this.#db.pool.query('SELECT id, password, disabled FROM accounts WHERE email = $1', [email])
    // The same work is done for an unknown address, so timing does not reveal who has an account.
    const right = await opens(password, a?.password ?? await (decoy ??= seal(token())))
    if (!a || !right || a.disabled) throw new CloudError(401, 'wrong_password', 'That email and password do not match an account.')
    await this.#db.pool.query('DELETE FROM attempts WHERE key = $1', [hash(`email ${email}`)])
    return this.#session(a.id, null, SESSION_DAYS)
  }
  async who(t: string | undefined): Promise<Account | undefined> {
    if (!t) return undefined
    const { rows: [r] } = await this.#db.pool.query(`SELECT a.id, a.email, a.hours, a.storage_gb, s.hash, s.name, s.used_at < now() - interval '1 day' AS stale FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.hash = $1 AND s.expires_at > now() AND NOT a.disabled`, [hash(t)])
    if (r?.stale) await this.#db.pool.query(`UPDATE sessions SET used_at = now(), expires_at = CASE WHEN name IS NULL THEN now() + make_interval(days => $2) ELSE expires_at END WHERE hash = $1`, [r.hash, SESSION_DAYS])
    return r && { id: r.id, email: r.email, hours: r.hours, storageGigabytes: r.storage_gb }
  }
  async signOut(t: string): Promise<void> { await this.#db.pool.query('DELETE FROM sessions WHERE hash = $1', [hash(t)]) }
  async sessions(account: string, current: string): Promise<object[]> { return (await this.#db.pool.query('SELECT left(hash, 16) AS id, name, created_at, used_at, hash = $2 AS current FROM sessions WHERE account_id = $1 AND expires_at > now() ORDER BY used_at DESC', [account, hash(current)])).rows.map(r => ({ id: r.id, name: r.name, createdAt: r.created_at, usedAt: r.used_at, current: r.current })) }
  async revoke(account: string, id: string): Promise<boolean> { return ((await this.#db.pool.query('DELETE FROM sessions WHERE account_id = $1 AND left(hash, 16) = $2', [account, id])).rowCount ?? 0) > 0 }
  /** For scripts. Shown once, and can be revoked like any session. */
  createToken(account: string, name: string): Promise<string> { return this.#session(account, name, 365) }

  async invite(email: string | null, hours: number, storageGigabytes: number, days = 14): Promise<string> { const t = token(); await this.#db.pool.query("INSERT INTO links (hash, kind, email, hours, storage_gb, expires_at) VALUES ($1, 'invite', $2, $3, $4, now() + make_interval(days => $5))", [hash(t), email?.trim().toLowerCase() ?? null, hours, storageGigabytes, days]); return t }
  async join(invite: string, email: string, password: string, from: string): Promise<string> {
    email = email.trim().toLowerCase(); await this.limit(`from ${from}`, 30, 900)
    const sealed = await seal(password), c = await this.#db.pool.connect()
    try {
      await c.query('BEGIN')
      // Deleting the invitation is what uses it up, so two people cannot both get in with one.
      const { rows: [i] } = await c.query("DELETE FROM links WHERE hash = $1 AND kind = 'invite' AND expires_at > now() AND (email IS NULL OR email = $2) RETURNING hours, storage_gb", [hash(invite), email])
      if (!i) throw new CloudError(403, 'invalid_invite', 'This invitation is not valid for that email address, or it has been used.')
      const { rows: [a] } = await c.query('INSERT INTO accounts (email, password, hours, storage_gb) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id', [email, sealed, i.hours, i.storage_gb])
      if (!a) throw new CloudError(409, 'exists', 'There is already an account with that email address. Sign in instead.')
      await c.query('COMMIT'); return await this.#session(a.id, null, SESSION_DAYS)
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e } finally { c.release() }
  }
  async confirm(account: string, password: string): Promise<void> {
    await this.limit(`confirm ${account}`, 10, 900)
    const { rows: [a] } = await this.#db.pool.query('SELECT password FROM accounts WHERE id = $1', [account])
    if (!a || !await opens(password, a.password)) throw new CloudError(403, 'wrong_password', 'That is not your current password.')
  }
  /** Signs out everywhere, tokens included, then starts one new session. */
  async setPassword(account: string, password: string): Promise<string> {
    const sealed = await seal(password); await this.#db.pool.query('WITH gone AS (DELETE FROM sessions WHERE account_id = $1), old AS (DELETE FROM links WHERE account_id = $1) UPDATE accounts SET password = $2 WHERE id = $1', [account, sealed])
    return this.#session(account, null, SESSION_DAYS)
  }
  async resetLink(email: string): Promise<string> { const t = token(), r = await this.#db.pool.query("INSERT INTO links (hash, kind, account_id, expires_at) SELECT $1, 'reset', id, now() + interval '1 hour' FROM accounts WHERE email = $2", [hash(t), email.trim().toLowerCase()]); if (!r.rowCount) throw new Error('No account has that email address.'); return t }
  async reset(t: string, password: string, from: string): Promise<string> {
    await this.limit(`from ${from}`, 30, 900)
    const { rows: [l] } = await this.#db.pool.query("DELETE FROM links WHERE hash = $1 AND kind = 'reset' AND expires_at > now() RETURNING account_id", [hash(t)])
    if (!l) throw new CloudError(403, 'invalid_link', 'This link has expired or was already used.')
    return this.setPassword(l.account_id, password)
  }
  async disable(email: string, disabled: boolean): Promise<void> { const r = await this.#db.pool.query('UPDATE accounts SET disabled = $2 WHERE email = $1 RETURNING id', [email.trim().toLowerCase(), disabled]); if (!r.rowCount) throw new Error('No account has that email address.'); if (disabled) await this.#db.pool.query('DELETE FROM sessions WHERE account_id = $1', [r.rows[0].id]) }
  /** Rows go at once. Files are listed for deletion in the same transaction, and the worker removes them. */
  async remove(account: string): Promise<void> { await this.#db.as(account, async q => { await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [`a/${account}/`]); await q.query('DELETE FROM accounts WHERE id = $1', [account]) }) }
}

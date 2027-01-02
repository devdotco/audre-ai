// SPDX-License-Identifier: AGPL-3.0-only
/** Sign-in with a fingerprint, a face or a security key. The private half never leaves the person's device, so there is nothing here worth stealing. */
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server'
import { z } from 'zod'
import { CloudError, type Accounts } from './accounts.ts'
import type { Database } from './db.ts'

const Part = z.string().max(20_000), Shape = <T extends z.ZodRawShape>(response: T) => z.object({ id: z.string().min(1).max(1400), rawId: z.string().max(1400), type: z.literal('public-key'), authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional().catch(undefined), clientExtensionResults: z.looseObject({}), response: z.object(response) })
export const NewPasskey = Shape({ clientDataJSON: Part, attestationObject: Part, transports: z.array(z.string().max(30)).max(10).optional() })
export const UsedPasskey = Shape({ clientDataJSON: Part, authenticatorData: Part, signature: Part, userHandle: z.string().max(200).optional() })
export interface Passkey { id: string; name: string; createdAt: string; usedAt: string | null }
const MOST = 10, failed = () => new CloudError(400, 'passkey_failed', 'That passkey could not be checked. Try again.')

export class Passkeys {
  readonly #db: Database; readonly #accounts: Accounts; readonly #origin: string; readonly #site: string
  readonly #name: string
  constructor(db: Database, accounts: Accounts, origin: string, name = 'Audre') { this.#name = name; this.#db = db; this.#accounts = accounts; this.#origin = origin; this.#site = new URL(origin).hostname }
  /** Each question can be answered once, within five minutes. */
  async #ask(challenge: string, account: string | null): Promise<void> { await this.#db.pool.query('WITH old AS (DELETE FROM challenges WHERE expires_at < now()) INSERT INTO challenges VALUES ($1, $2, now() + interval \'5 minutes\')', [challenge, account]) }
  #answered(account: string | null) { return async (challenge: string) => !!(await this.#db.pool.query('DELETE FROM challenges WHERE challenge = $1 AND account_id IS NOT DISTINCT FROM $2 AND expires_at > now()', [challenge, account])).rowCount }

  async list(account: string): Promise<Passkey[]> { return (await this.#db.pool.query('SELECT id, name, created_at, used_at FROM passkeys WHERE account_id = $1 ORDER BY created_at', [account])).rows.map(r => ({ id: r.id, name: r.name, createdAt: r.created_at.toISOString(), usedAt: r.used_at?.toISOString() ?? null })) }
  /** The caller has checked the password. */
  async start(account: string, email: string) {
    const { rows } = await this.#db.pool.query('SELECT id, transports FROM passkeys WHERE account_id = $1', [account]); if (rows.length >= MOST) throw new CloudError(409, 'too_many', `You can have ${MOST} passkeys. Remove one first.`)
    const options = await generateRegistrationOptions({ rpName: this.#name, rpID: this.#site, userName: email, userID: new TextEncoder().encode(account), attestationType: 'none', excludeCredentials: rows, authenticatorSelection: { residentKey: 'required', userVerification: 'required' } })
    await this.#ask(options.challenge, account); return options
  }
  async finish(account: string, name: string, response: z.infer<typeof NewPasskey>): Promise<void> {
    const { verified, registrationInfo: r } = await verifyRegistrationResponse({ response, expectedChallenge: this.#answered(account), expectedOrigin: this.#origin, expectedRPID: this.#site, requireUserVerification: true }).catch(() => { throw failed() }); if (!verified || !r) throw failed()
    const { id, publicKey, counter, transports } = r.credential
    const { rowCount } = await this.#db.pool.query('INSERT INTO passkeys (id, account_id, public_key, counter, transports, name) SELECT $1,$2,$3,$4,$5,$6 WHERE (SELECT count(*) FROM passkeys WHERE account_id = $2) < $7 ON CONFLICT DO NOTHING', [id, account, Buffer.from(publicKey), counter, transports ?? [], name, MOST])
    if (!rowCount) throw new CloudError(409, 'exists', 'That passkey is already here.')
  }
  async remove(account: string, id: string): Promise<boolean> { return !!(await this.#db.pool.query('DELETE FROM passkeys WHERE account_id = $1 AND id = $2', [account, id])).rowCount }

  /** Asks for any passkey of this site, so nobody has to type an address first and nothing is revealed about who has one. */
  async question(from: string) {
    await this.#accounts.limit(`passkey ${from}`, 60, 900); const options = await generateAuthenticationOptions({ rpID: this.#site, userVerification: 'required' })
    await this.#ask(options.challenge, null); return options
  }
  /** The device checked a fingerprint, face or PIN, so this counts as two steps and no code is asked for. */
  async signIn(response: z.infer<typeof UsedPasskey>, from: string): Promise<string> {
    await this.#accounts.limit(`from ${from}`, 30, 900)
    const { rows: [k] } = await this.#db.pool.query('SELECT p.* FROM passkeys p JOIN accounts a ON a.id = p.account_id WHERE p.id = $1 AND NOT a.disabled', [response.id]); if (!k) throw new CloudError(401, 'unknown_passkey', 'That passkey does not open an account here. It may have been removed.')
    if (response.response.userHandle && Buffer.from(response.response.userHandle, 'base64url').toString() !== k.account_id) throw failed()
    const { verified, authenticationInfo: { newCounter } } = await verifyAuthenticationResponse({ response, expectedChallenge: this.#answered(null), expectedOrigin: this.#origin, expectedRPID: this.#site, requireUserVerification: true, credential: { id: k.id, publicKey: new Uint8Array(k.public_key), counter: Number(k.counter), transports: k.transports } }).catch(() => { throw failed() }); if (!verified) throw failed()
    // A copied key would report an old count. The check and the change are one statement.
    if (!(await this.#db.pool.query('UPDATE passkeys SET counter = $2, used_at = now() WHERE id = $1 AND (counter < $2 OR (counter = 0 AND $2 = 0))', [k.id, newCounter])).rowCount) throw failed()
    return this.#accounts.passkeySession(k.account_id)
  }
}

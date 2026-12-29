// SPDX-License-Identifier: AGPL-3.0-only
/** Online voices a person connects with their own key. The key is sealed, never returned, and only sent to the address it was entered for. */
import { postPublic, type PostOptions } from '@audre/ingest'
import { RemoteProvider } from '@audre/library'
import { OpenAiCompatibleProvider } from '@audre/providers'
import { SpeechError, type SpeechProvider } from '@audre/tts-contract'
import { CloudError } from './accounts.ts'
import type { Database } from './db.ts'
import { month, PROVIDER } from './store.ts'
import type { Seal } from './two-step.ts'

export interface OwnVoice { config: RemoteProvider; speech: SpeechProvider }
/** Longer than any sentence takes, and short enough that a stuck service does not hold a place in line. */
const PATIENCE = 45_000, LARGEST = 40e6

export class Services {
  readonly #db: Database; readonly #seal: Seal; readonly #reach: Pick<PostOptions, 'allow' | 'plain'>
  constructor(db: Database, seal: Seal, /** For tests. */ reach: Pick<PostOptions, 'allow' | 'plain'> = {}) { this.#db = db; this.#seal = seal; this.#reach = reach }
  #open(config: RemoteProvider, key: string | undefined): OwnVoice {
    return { config, speech: new OpenAiCompatibleProvider({ ...config, apiKey: () => key, timeoutMs: PATIENCE, post: (url, body, headers, signal) => postPublic(url, body, headers, { ...this.#reach, signal, timeoutMs: PATIENCE, maxBytes: LARGEST }) }) }
  }
  /** Says one word first, so a wrong key or address is noticed now and not in the middle of a book. */
  async add(account: string, config: RemoteProvider, key: string | undefined, ownHost: string): Promise<void> {
    const url = new URL(config.baseUrl)
    if (url.protocol !== 'https:' && !this.#reach.plain) throw new CloudError(422, 'https_only', 'Use an address that starts with https://. Your key and text are sent there.')
    if (url.host === ownHost) throw new CloudError(422, 'own_address', 'That is this service. Its voices are already here.')
    await this.reserve(account, config, 6)
    try { await this.#open(config, key).speech.synthesize({ text: 'Hello.', voice: config.voices[0]!, locale: 'en', rate: 1 }) } catch (e) { throw new CloudError(422, 'cannot_connect', `${e instanceof SpeechError ? e.message : 'It did not send sound that Audre can use.'} Nothing was saved.`) }
    await this.#db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 7))', [account])
      if (Number((await q.query('SELECT count(*) AS n FROM services WHERE id <> $1', [config.id])).rows[0].n) >= 10) throw new CloudError(409, 'too_many', 'You can connect 10 services. Remove one first.')
      await q.query('INSERT INTO services (account_id, id, config, key) VALUES ($1,$2,$3,$4) ON CONFLICT (account_id, id) DO UPDATE SET config = excluded.config, key = excluded.key', [account, config.id, JSON.stringify(config), key ? this.#seal.close(Buffer.from(key), `service ${account} ${config.id}`) : null])
    })
  }
  async remove(account: string, id: string): Promise<boolean> {
    return this.#db.as(account, async q => {
      if (!(await q.query('DELETE FROM services WHERE id = $1', [id])).rowCount) return false
      await q.query("UPDATE accounts SET settings = settings || $3::jsonb WHERE id = $1 AND settings->>'provider' = $2", [account, id, JSON.stringify({ provider: PROVIDER, voice: 'af_heart' })]); return true
    })
  }
  async find(account: string, id: string): Promise<OwnVoice | undefined> {
    const { rows: [r] } = await this.#db.as(account, q => q.query('SELECT config, key FROM services WHERE id = $1', [id]))
    return r && this.#open(RemoteProvider.parse(r.config), r.key ? this.#seal.open(r.key, `service ${account} ${id}`).toString() : undefined)
  }
  /** Counted before anything is sent, and never given back, because the service may have charged for it. */
  async reserve(account: string, { id, name, monthlyCharacterLimit: most }: RemoteProvider, characters: number): Promise<void> {
    const kept = characters <= most && (await this.#db.as(account, q => q.query('INSERT INTO service_use VALUES ($1,$2,$3,$4) ON CONFLICT (account_id, id, month) DO UPDATE SET characters = service_use.characters + $4 WHERE service_use.characters + $4 <= $5', [account, id, month(), characters, most]))).rowCount
    if (!kept) throw new CloudError(402, 'own_limit', `${name} has reached the monthly limit you set (${most.toLocaleString('en-US')} characters).`)
  }
  async used(account: string): Promise<Map<string, number>> { return new Map((await this.#db.as(account, q => q.query('SELECT id, characters FROM service_use WHERE month = $1', [month()]))).rows.map(r => [r.id, Number(r.characters)])) }
}

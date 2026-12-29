// SPDX-License-Identifier: AGPL-3.0-only
/** Daily totals for the people who run the service. No account, book or address is part of them, so they cannot say what anyone did. */
import type { Database } from './db.ts'

/** The upper ends of the waiting times that are counted, in milliseconds. */
const STEPS = [250, 500, 1000, 2000, 4000, 8000, 16_000, 32_000, 64_000]
export interface Totals { books: number; bytes: number; booksAdded: number; importsFailed: number; questions: number; speechPlayed: number; /** The share that was made before, from 0 to 1. */ kept: number | null; /** What most people wait for new speech, in seconds: half, and 19 of 20, wait no longer. */ usualWait: number | null; longWait: number | null }

export class Figures {
  readonly #db: Database; #new = new Map<string, number>(); #saving: Promise<void> = Promise.resolve(); #timer: ReturnType<typeof setTimeout> | undefined; #counted = 0; readonly #every: number
  constructor(db: Database, every = 10_000) { this.#db = db; this.#every = every }
  add(name: string, n = 1): void { this.#new.set(name, (this.#new.get(name) ?? 0) + n); this.#timer ??= setTimeout(() => void this.save(), this.#every).unref() }
  /** How long someone waited for speech that had to be made. */
  waited(ms: number): void { this.add('made'); this.add(`wait ${STEPS.find(s => ms <= s) ?? STEPS.at(-1)}`) }
  /** Losing a few counts is fine. Holding up a reader is not. */
  save(): Promise<void> {
    clearTimeout(this.#timer); this.#timer = undefined; const these = [...this.#new]; this.#new = new Map(); if (!these.length) return this.#saving
    return this.#saving = this.#saving.then(async () => { await this.#db.pool.query('INSERT INTO daily (day, name, n) SELECT current_date, * FROM unnest($1::text[], $2::bigint[]) ON CONFLICT (day, name) DO UPDATE SET n = daily.n + excluded.n', [these.map(t => t[0]), these.map(t => t[1])]) }).catch((e: Error) => console.error(`[audre] daily totals were not saved: ${e.name}`))
  }
  /** Books and storage, counted once an hour, because each account has to be asked by itself. Old days are dropped. */
  async count(every = 3_600_000): Promise<void> {
    if (Date.now() - this.#counted < every) return; this.#counted = Date.now(); let books = 0, bytes = 0
    for (const { id } of (await this.#db.pool.query('SELECT id FROM accounts')).rows) { const { rows: [r] } = await this.#db.as(id, q => q.query("SELECT (SELECT count(*) FROM documents) AS books, (SELECT coalesce(sum(bytes), 0) FROM documents) + (SELECT coalesce(sum(bytes), 0) FROM audio) + (SELECT coalesce(sum(bytes), 0) FROM jobs WHERE kind = 'export') AS bytes")); books += Number(r.books); bytes += Number(r.bytes) }
    for (const [name, n] of [['books', books], ['bytes', bytes]] as const) await this.#db.pool.query('INSERT INTO daily (day, name, n) VALUES (current_date, $1, $2) ON CONFLICT (day, name) DO UPDATE SET n = excluded.n', [name, n])
    await this.#db.pool.query("DELETE FROM daily WHERE day < current_date - 400")
  }
  async last30(): Promise<Totals> {
    const { rows } = await this.#db.pool.query("SELECT name, sum(n)::float AS n FROM daily WHERE day > current_date - 30 GROUP BY name"), sum = new Map<string, number>(rows.map(r => [r.name, r.n])), of = (name: string) => sum.get(name) ?? 0
    const now = new Map<string, number>((await this.#db.pool.query("SELECT DISTINCT ON (name) name, n::float FROM daily WHERE name IN ('books', 'bytes') ORDER BY name, day DESC")).rows.map(r => [r.name, r.n]))
    const waits = STEPS.map(s => of(`wait ${s}`)), all = waits.reduce((a, b) => a + b, 0), within = (share: number) => { let n = 0; for (const [i, w] of waits.entries()) { n += w; if (all && n >= all * share) return STEPS[i]! / 1000 } return null }
    const played = of('kept') + of('made')
    return { books: now.get('books') ?? 0, bytes: now.get('bytes') ?? 0, booksAdded: of('added'), importsFailed: of('not added'), questions: of('question'), speechPlayed: played, kept: played ? of('kept') / played : null, usualWait: within(0.5), longWait: within(0.95) }
  }
}

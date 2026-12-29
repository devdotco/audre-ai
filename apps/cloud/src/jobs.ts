// SPDX-License-Identifier: AGPL-3.0-only
/** Work that outlives a request. Jobs name a book and a sentence, and never contain its text. */
import { randomUUID } from 'node:crypto'
import { CloudError, noRoom } from './accounts.ts'
import type { Database, Query } from './db.ts'

export type Kind = 'speech' | 'say' | 'import' | 'scan' | 'export' | 'backup' | 'restore' | 'notify'
export interface Job { id: string; accountId: string; documentId: string | null; kind: Kind; input: any; result: any; error: { status: number; code: string; message: string } | null; status: 'queued' | 'running' | 'done' | 'failed' | 'cancelled'; done: number; total: number; attempts: number; createdAt: string }
const job = (r: any): Job => ({ id: r.id, accountId: r.account_id, documentId: r.document_id, kind: r.kind, input: r.input, result: r.result, error: r.error, status: r.status, done: r.done, total: r.total, attempts: r.attempts, createdAt: r.created_at.toISOString() })
/** Someone's own server may be down for a while, so messages to it are tried for about three hours. */
const TRIES = 3, NOTICES = 8, LEASE = 60, tries = (k: Kind) => k === 'notify' ? NOTICES : TRIES
/** How much one account may have waiting, and how much everyone may. */
const MOST: Record<Kind, number> = { speech: 12, say: 3, import: 20, scan: 1, export: 10, backup: 1, restore: 1, notify: 50 }, MOST_SPEECH = 400

/** What an account's books, audiobooks and unfinished uploads take. */
export const storage = async (q: Query): Promise<number> => Number((await q.query("SELECT (SELECT coalesce(sum(bytes), 0) FROM documents) + (SELECT coalesce(sum(bytes), 0) FROM jobs WHERE kind = 'export' OR status IN ('queued','running')) AS n")).rows[0].n)

export class Jobs {
  readonly db: Database
  readonly #waiting = new Map<string, Set<() => void>>(); #stop: (() => Promise<void>) | undefined
  readonly #retrySeconds: number
  constructor(db: Database, retrySeconds = 2) { this.db = db; this.#retrySeconds = retrySeconds }
  #listen() { this.#stop ??= this.db.listen(id => this.#waiting.get(id)?.forEach(f => f())) }

  /** `in` holds what was uploaded for a job, or what it made for someone to fetch once. */
  incoming(account: string, id: string): string { return `a/${account}/in/${id}` }
  async #drop(q: Query, account: string, id: string): Promise<void> { await q.query('UPDATE deletions SET created_at = now(), again = false WHERE prefix = $1', [this.incoming(account, id)]) }
  /** A job with a file. Its place and room are taken first, under a lock, so that what is refused is never stored. */
  async upload(account: string, kind: Kind, input: object, { bytes, limit, put }: { bytes: number; limit: number; put: (name: string) => Promise<void> }): Promise<Job> {
    const id = randomUUID(), name = this.incoming(account, id)
    const made = await this.db.as(account, async q => {
      await this.#room(q, account, kind); if (await storage(q) + bytes > limit) throw noRoom(limit)
      await q.query("INSERT INTO deletions (prefix, created_at) VALUES ($1, now() + interval '1 day')", [name])
      // Nobody takes it before its file has arrived. If the upload stops half way, it fails by itself.
      return job((await q.query("INSERT INTO jobs (id, account_id, kind, input, bytes, run_after) VALUES ($1,$2,$3,$4,$5, now() + interval '10 minutes') RETURNING *", [id, account, kind, JSON.stringify(input), bytes])).rows[0])
    })
    try { await put(name) } catch (e) { await this.db.as(account, async q => { await q.query('DELETE FROM jobs WHERE id = $1', [id]); await this.#drop(q, account, id) }); throw e }
    await this.db.as(account, async q => { await q.query('UPDATE jobs SET run_after = now() WHERE id = $1', [id]); await q.query("SELECT pg_notify('audre_jobs', 'new')") }); return made
  }
  /** Takes the account's lock, and checks how much it has waiting. */
  async #room(q: Query, account: string, kind: Kind): Promise<void> {
    await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 3))', [account])
    if (Number((await q.query("SELECT count(*) AS n FROM jobs WHERE kind = $1 AND status IN ('queued','running')", [kind])).rows[0].n) >= MOST[kind]) throw new CloudError(429, 'too_many', 'Too much is waiting already. Let some of it finish first.')
  }
  /** Asking twice for the same unfinished work returns the same job. */
  async add(account: string, kind: Kind, input: object, { document = null, same = null, before }: { document?: string | null; same?: string | null; before?: (id: string) => Promise<void> } = {}): Promise<Job> {
    // Files a job needs are stored before anyone can take the job.
    const id = randomUUID(); await before?.(id)
    if (kind === 'speech' && Number((await this.db.system(q => q.query("SELECT count(*) AS n FROM jobs WHERE kind = 'speech' AND status = 'queued'"))).rows[0].n) >= MOST_SPEECH) throw new CloudError(503, 'busy', 'Audre is very busy right now. Try again in a minute.')
    return this.db.as(account, async q => {
      await q.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 3))', [account])
      if (same) { const { rows: [r] } = await q.query("SELECT * FROM jobs WHERE kind = $1 AND same = $2 AND status IN ('queued','running')", [kind, same]); if (r) return job(r) }
      await this.#room(q, account, kind)
      const { rows: [r] } = await q.query('INSERT INTO jobs (id, account_id, document_id, kind, same, input) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *', [id, account, document, kind, same, JSON.stringify(input)])
      await q.query("SELECT pg_notify('audre_jobs', 'new')"); return job(r)
    })
  }
  get(account: string, id: string): Promise<Job | undefined> { return /^[0-9a-f-]{36}$/.test(id) ? this.db.as(account, async q => { const { rows: [r] } = await q.query('SELECT * FROM jobs WHERE id = $1', [id]); return r && job(r) }) : Promise.resolve(undefined) }
  list(account: string, kind: Kind): Promise<Job[]> { return this.db.as(account, async q => (await q.query('SELECT * FROM jobs WHERE kind = $1 ORDER BY created_at DESC LIMIT 200', [kind])).rows.map(job)) }
  async remove(account: string, id: string, files: string): Promise<void> { await this.db.as(account, async q => { await q.query('INSERT INTO deletions (prefix) VALUES ($1) ON CONFLICT DO NOTHING', [files]); await q.query('DELETE FROM jobs WHERE id = $1', [id]) }) }
  async cancel(account: string, id: string): Promise<void> { await this.db.as(account, async q => { if ((await q.query("UPDATE jobs SET status = 'cancelled' WHERE id = $1 AND status IN ('queued','running')", [id])).rowCount) { await this.#drop(q, account, id); await q.query("SELECT pg_notify('audre_jobs', $1)", [id]) } }) }
  async retry(account: string, id: string): Promise<boolean> { return this.db.as(account, async q => { const { rows: [old] } = await q.query('SELECT kind FROM jobs WHERE id = $1', [id]); if (!old) return false; await this.#room(q, account, old.kind); const r = await q.query("UPDATE jobs SET status = 'queued', attempts = 0, error = NULL, run_after = now() WHERE id = $1 AND status IN ('failed','cancelled')", [id]); await q.query("SELECT pg_notify('audre_jobs', 'new')"); return !!r.rowCount }) }

  /** Waits for a job to finish. If the last person waiting leaves before it starts, it is dropped. */
  async wait(account: string, id: string, { signal, seconds, drop = false, ready }: { signal?: AbortSignal | undefined; seconds: number; drop?: boolean; /** Enough is done, though not all. */ ready?: (j: Job) => boolean }): Promise<Job> {
    this.#listen()
    const until = Date.now() + seconds * 1000, set = this.#waiting.get(id) ?? new Set(); this.#waiting.set(id, set)
    let wake = () => {}; const poke = () => wake(); set.add(poke); signal?.addEventListener('abort', poke)
    try {
      for (;;) {
        const changed = new Promise<void>(r => { const t = setTimeout(r, 1000); wake = () => { clearTimeout(t); r() } })
        const j = await this.get(account, id)
        if (!j) throw new CloudError(404, 'not_found', 'That was deleted.')
        if (j.status === 'done' || ready?.(j)) return j
        if (j.status === 'failed') throw new CloudError((j.error?.status ?? 500) as 500, j.error?.code ?? 'failed', j.error?.message ?? 'Something went wrong.')
        if (j.status === 'cancelled') throw new CloudError(409, 'cancelled', 'That was cancelled.')
        if (signal?.aborted) throw new CloudError(409, 'cancelled', 'That was cancelled.')
        if (Date.now() > until) throw new CloudError(503, 'busy', 'This is taking longer than usual. Try again in a moment.')
        await changed
      }
    } finally {
      set.delete(poke); signal?.removeEventListener('abort', poke)
      if (!set.size) { this.#waiting.delete(id); if (drop && signal?.aborted) await this.db.as(account, q => q.query("UPDATE jobs SET status = 'cancelled' WHERE id = $1 AND status = 'queued'", [id])).catch(() => {}) }
    }
  }

  // For the worker
  /** Takes the next job. People take turns: someone with many jobs waits behind everyone's first. */
  async take(kinds: Kind[], /** Work that waits for someone else's server. One of each kind at a time for each person, so a slow server only holds up its owner. */ outside = false): Promise<Job | undefined> {
    return this.db.system(async q => {
      const error = { status: 500, code: 'failed', message: 'This failed several times and was stopped.' }
      for (const r of (await q.query("UPDATE jobs SET status = 'failed', error = $1 WHERE status = 'running' AND locked_until < now() AND attempts >= CASE kind WHEN 'notify' THEN $3::int ELSE $2::int END RETURNING *", [JSON.stringify(error), TRIES, NOTICES])).rows) { await this.#drop(q, r.account_id, r.id); await this.#announce(q, job(r), 'export.failed', { code: error.code, message: error.message }) }
      const { rows: [r] } = await q.query(`UPDATE jobs SET status = 'running', attempts = attempts + 1, locked_until = now() + make_interval(secs => ${LEASE}) WHERE id = (
        SELECT j.id FROM jobs j WHERE j.kind = ANY($1) AND coalesce((j.input->>'outside')::boolean, false) = $2 AND NOT ($2 AND EXISTS (SELECT 1 FROM jobs o WHERE o.account_id = j.account_id AND o.kind = j.kind AND o.id <> j.id AND o.status = 'running' AND o.locked_until > now() AND o.input->>'outside' = 'true')) AND ((j.status = 'queued' AND j.run_after <= now()) OR (j.status = 'running' AND j.locked_until < now()))
        ORDER BY (SELECT count(*) FROM jobs e WHERE e.account_id = j.account_id AND e.kind = j.kind AND e.status IN ('queued','running') AND (e.created_at, e.id) < (j.created_at, j.id)), j.created_at FOR UPDATE SKIP LOCKED LIMIT 1) RETURNING *`, [kinds, outside])
      return r && job(r)
    })
  }
  /** Only the holder of the current attempt may write. A worker that lost its lease is told so. */
  async #write(j: Job, set: string, values: unknown[], then?: (q: Query) => Promise<void>): Promise<boolean> { return this.db.system(async q => { const r = await q.query(`UPDATE jobs SET ${set} WHERE id = $1 AND attempts = $2 AND status = 'running'`, [j.id, j.attempts, ...values]); if (r.rowCount) { await then?.(q); await q.query("SELECT pg_notify('audre_jobs', $1)", [j.id]) } return !!r.rowCount }) }
  /** Lines up a message for each address the account gave, in the same step that ends the audiobook, so none is lost or sent twice. */
  async #announce(q: Query, j: Job, event: string, extra: object = {}): Promise<void> {
    if (j.kind !== 'export') return
    await q.query("SELECT set_config('audre.account', $1, true)", [j.accountId])
    const sent = await q.query("INSERT INTO jobs (account_id, kind, input) SELECT account_id, 'notify', jsonb_build_object('hook', id, 'event', $1::text, 'data', $2::jsonb) FROM hooks WHERE account_id = $3", [event, JSON.stringify({ id: j.id, documentId: j.documentId, format: j.input.format, ...(Object.keys(extra).length ? { error: extra } : {}) }), j.accountId])
    if (sent.rowCount) await q.query("SELECT pg_notify('audre_jobs', 'new')")
  }
  keep(j: Job): Promise<boolean> { return this.#write(j, `locked_until = now() + make_interval(secs => ${LEASE})`, []) }
  progress(j: Job, done: number, total: number): Promise<boolean> { return this.#write(j, 'done = $3, total = $4', [done, total]) }
  finish(j: Job, result: unknown, bytes = 0): Promise<boolean> { return this.#write(j, "status = 'done', result = $3, bytes = $4, locked_until = NULL", [JSON.stringify(result ?? null), bytes], async q => { if (j.kind !== 'backup') await this.#drop(q, j.accountId, j.id); await this.#announce(q, j, 'export.done') }) }
  /** Its file is in hand and about to become a book, which is counted by itself. */
  claimed(j: Job): Promise<boolean> { return this.#write(j, 'bytes = 0', []) }
  /** Only the newest of the same backup is kept, and for an hour. */
  async replace(j: Job): Promise<void> { await this.db.as(j.accountId, async q => { for (const r of (await q.query("DELETE FROM jobs WHERE kind = $1 AND input = $2 AND id <> $3 AND status NOT IN ('queued','running') RETURNING id", [j.kind, JSON.stringify(j.input), j.id])).rows) await this.#drop(q, j.accountId, r.id) }) }
  /** Stopping the worker is nobody's fault, so it does not count as a try. */
  giveBack(j: Job): Promise<boolean> { return this.#write(j, "status = 'queued', attempts = attempts - 1, locked_until = NULL", []) }
  async fail(j: Job, error: unknown): Promise<void> {
    const known = error instanceof CloudError
    if (!known && j.attempts < tries(j.kind)) { await this.#write(j, "status = 'queued', locked_until = NULL, run_after = now() + make_interval(secs => $3)", [Math.min(7200, this.#retrySeconds * (j.kind === 'notify' ? 4 : 2) ** (j.attempts - 1))]); return }
    const why = known ? { status: error.status, code: error.code, message: error.message } : { status: 500, code: 'failed', message: 'Something went wrong. Your library was not changed.' }
    await this.#write(j, "status = 'failed', locked_until = NULL, error = $3", [JSON.stringify(why)], async q => { await this.#drop(q, j.accountId, j.id); await this.#announce(q, j, 'export.failed', { code: why.code, message: why.message }) })
  }
  /** Finished jobs are forgotten after a day, except audiobooks, which stay until deleted. */
  async sweep(): Promise<void> { await this.db.system(q => q.query("DELETE FROM jobs WHERE kind <> 'export' AND status IN ('done','failed','cancelled') AND created_at < now() - interval '1 day'")) }
  async waiting(): Promise<{ kind: Kind; queued: number; oldestSeconds: number }[]> { return this.db.system(async q => (await q.query("SELECT kind, count(*)::int AS queued, coalesce(extract(epoch FROM now() - min(created_at)), 0)::int AS \"oldestSeconds\" FROM jobs WHERE status = 'queued' GROUP BY kind")).rows) }
  onNew(f: () => void): () => void { this.#listen(); const set = this.#waiting.get('new') ?? new Set(); this.#waiting.set('new', set); set.add(f); return () => { set.delete(f) } }
  async close(): Promise<void> { await this.#stop?.() }
}

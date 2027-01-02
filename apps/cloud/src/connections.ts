// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Lets an assistant ask a person for access on a page of ours, instead of being given a key: OAuth 2.1 as the Model Context Protocol of 2025-11-25 uses it.
 * What is handed out reads books and notes at one address, like an assistant's key, and nothing else. There are no client secrets, so PKCE is required.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { fetchPublic } from '@audre/ingest'
import { CloudError } from './accounts.ts'
import type { Database } from './db.ts'

export const SCOPE = 'library.read', HOUR = 3600
const DAYS = 90, MOST = 20, GRACE = 120, hash = (s: string) => createHash('sha256').update(s).digest('hex'), secret = () => randomBytes(32).toString('base64url')
/** Answered the way OAuth clients expect. */
export class OAuthError extends Error { readonly code: string; constructor(code: string, message: string) { super(message); this.code = code } }

const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/
const place = (s: string) => { try { const u = new URL(s); return !u.username && !u.password && !u.hash && (u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL.test(u.hostname))) ? u : undefined } catch { return undefined } }
const Redirect = z.string().max(500).refine(s => !!place(s), 'Return addresses must use https, or be on this computer.')
/** Without control characters, or the ones that turn text around. */
const Name = z.string().transform(s => s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, 60) || 'An assistant')
export const NewClient = z.object({ client_name: Name.optional(), redirect_uris: z.array(Redirect).min(1).max(10) })
const Published = z.object({ client_id: z.string(), client_name: Name, redirect_uris: z.array(z.string().max(500)).min(1).max(20) })
/** Exactly one that was registered. A program on this computer may use any free port. */
const matches = (known: string, given: string) => { if (known === given) return true; const a = place(known), b = place(given); return !!a && !!b && a.protocol === 'http:' && b.protocol === 'http:' && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search }

export const Asked = z.object({
  response_type: z.literal('code', 'This assistant asked in a way Audre does not support.'), client_id: z.string().min(1).max(500), redirect_uri: Redirect,
  code_challenge: z.string().regex(/^[\w-]{43}$/, 'This assistant did not protect its request.'), code_challenge_method: z.literal('S256', 'This assistant did not protect its request.'),
  state: z.string().max(4000).optional(), resource: z.string().max(500).optional(), scope: z.string().max(1000).optional(),
})
export interface Asking { /** What it calls itself. Anyone can claim any name. */ name: string; /** Where the person is sent afterwards. This cannot be claimed. */ host: string; /** A program on the person's own computer. */ local: boolean }
interface Client { name: string; redirects: string[] }

export class Connections {
  readonly #db: Database; readonly #origin: string; readonly #read: typeof fetchPublic; readonly resource: string
  readonly #name: string
  constructor(db: Database, origin: string, read: typeof fetchPublic = fetchPublic, name = 'Audre') { this.#name = name; this.#db = db; this.#origin = origin; this.#read = read; this.resource = `${origin}/api/v1/mcp` }

  get about() { return { resource: this.resource, authorization_servers: [this.#origin], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: this.#name } }
  get server() {
    return { issuer: this.#origin, authorization_endpoint: `${this.#origin}/oauth/authorize`, token_endpoint: `${this.#origin}/oauth/token`, registration_endpoint: `${this.#origin}/oauth/register`, revocation_endpoint: `${this.#origin}/oauth/revoke`, response_types_supported: ['code'], response_modes_supported: ['query'], grant_types_supported: ['authorization_code', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['none'], revocation_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'], scopes_supported: [SCOPE], client_id_metadata_document_supported: true, authorization_response_iss_parameter_supported: true }
  }
  /** What a caller without a good token is told, so that it can find the rest. */
  challenge(bad: boolean): string { return `Bearer ${bad ? 'error="invalid_token", ' : ''}resource_metadata="${this.#origin}/.well-known/oauth-protected-resource/api/v1/mcp", scope="${SCOPE}"` }
  #ours(resource: string | undefined): boolean { return resource === undefined || resource.replace(/\/$/, '') === this.resource }

  async register(input: unknown): Promise<object> {
    const r = NewClient.safeParse(input); if (!r.success) throw new OAuthError(r.error.issues.some(i => i.path[0] === 'redirect_uris') ? 'invalid_redirect_uri' : 'invalid_client_metadata', r.error.issues[0]!.message)
    const id = `c_${randomBytes(16).toString('base64url')}`, name = r.data.client_name ?? 'An assistant'; await this.#db.pool.query('INSERT INTO clients (id, name, redirects) VALUES ($1, $2, $3)', [id, name, r.data.redirect_uris])
    return { client_id: id, client_id_issued_at: Math.floor(Date.now() / 1000), client_name: name, redirect_uris: r.data.redirect_uris, grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE }
  }
  /** An address as an id leads to a page where the maker describes the client. Only fetched for people who are signed in. */
  async #client(id: string): Promise<Client> {
    const unknown = () => new CloudError(422, 'unknown_client', 'Audre does not know this assistant. Go back to it, remove Audre there, and connect again.')
    if (!id.startsWith('https://')) { const { rows: [r] } = await this.#db.pool.query('UPDATE clients SET used_at = now() WHERE id = $1 RETURNING name, redirects', [id]); if (!r) throw unknown(); return r }
    const at = place(id); if (!at || at.pathname === '/' || at.href !== id) throw unknown()
    try {
      const page = await this.#read(id, { maxBytes: 20_000, timeoutMs: 8000, accept: 'application/json' }); if (page.url !== id) throw unknown()
      const d = Published.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(page.data))); if (d.client_id !== id) throw unknown(); return { name: d.client_name, redirects: d.redirect_uris.filter(u => !!place(u)) }
    } catch (e) { throw e instanceof CloudError ? e : new CloudError(422, 'unknown_client', 'Audre could not check who this assistant is. Try again in a few minutes.') }
  }

  /** Who asks, or why it cannot be granted. Nobody is ever sent to an address the client did not name beforehand. */
  async check(asked: z.infer<typeof Asked>): Promise<Asking> {
    const client = await this.#client(asked.client_id); if (!client.redirects.some(r => matches(r, asked.redirect_uri))) throw new CloudError(422, 'wrong_return', 'This request wants to send you to an address the assistant did not register. It may be a trick, so Audre stopped it.')
    if (!this.#ours(asked.resource)) throw new CloudError(422, 'other_server', 'This request is for a different server.')
    const u = place(asked.redirect_uri)!; return { name: client.name, host: u.host, local: LOCAL.test(u.hostname) }
  }
  #back(asked: z.infer<typeof Asked>, answer: Record<string, string>): string { const u = new URL(asked.redirect_uri); for (const [k, v] of Object.entries({ ...answer, ...(asked.state === undefined ? {} : { state: asked.state }), iss: this.#origin })) u.searchParams.set(k, v); return u.href }
  async refuse(asked: z.infer<typeof Asked>): Promise<string> { await this.check(asked); return this.#back(asked, { error: 'access_denied' }) }
  /** Gives a code that works once, for two minutes, together with the secret only the asker has. */
  async allow(account: string, asked: z.infer<typeof Asked>): Promise<{ go: string; host: string }> {
    const { name, host, local } = await this.check(asked), code = secret()
    const { rows: [{ n }] } = await this.#db.pool.query('SELECT count(*)::int AS n FROM connections WHERE account_id = $1', [account]); if (n >= MOST) throw new CloudError(409, 'too_many', `You can connect ${MOST} assistants. End one under Settings first.`)
    await this.#db.pool.query("INSERT INTO connections (account_id, client, name, host, redirect, challenge, code, code_until) VALUES ($1, $2, $3, $4, $5, $6, $7, now() + interval '2 minutes')", [account, asked.client_id, name, local ? 'this computer' : host, asked.redirect_uri, asked.code_challenge, hash(code)])
    return { go: this.#back(asked, { code }), host: local ? 'a program on your computer' : host }
  }

  async token(form: URLSearchParams): Promise<object> {
    const field = (name: string) => { const all = form.getAll(name); if (all.length > 1) throw new OAuthError('invalid_request', `${name} was sent twice.`); return all[0] || undefined }, need = (name: string) => { const v = field(name); if (!v) throw new OAuthError('invalid_request', `${name} is missing.`); return v }
    const kind = need('grant_type'); if (!this.#ours(field('resource'))) throw new OAuthError('invalid_target', 'This server only has one resource.')
    if (kind === 'authorization_code') return this.#begin(need('code'), need('client_id'), need('redirect_uri'), need('code_verifier'))
    if (kind === 'refresh_token') return this.#renew(need('refresh_token'), need('client_id'))
    throw new OAuthError('unsupported_grant_type', 'Use a code or a refresh token.')
  }
  async #begin(code: string, client: string, redirect: string, verifier: string): Promise<object> {
    const dead = () => new OAuthError('invalid_grant', 'That code does not work any more.')
    // One use, whatever comes of it.
    const { rows: [c] } = await this.#db.pool.query('UPDATE connections c SET started = true FROM accounts a WHERE c.code = $1 AND NOT c.started AND c.code_until > now() AND a.id = c.account_id AND NOT a.disabled RETURNING c.id, c.client, c.redirect, c.challenge', [hash(code)])
    // A code that comes back was copied by someone. Nobody can tell who was first, so the connection ends.
    if (!c) { await this.#db.pool.query('DELETE FROM connections WHERE code = $1', [hash(code)]); throw dead() }
    const proof = Buffer.from(createHash('sha256').update(verifier).digest('base64url')), wanted = Buffer.from(c.challenge as string)
    if (c.client !== client || c.redirect !== redirect || !/^[\w.~-]{43,128}$/.test(verifier) || proof.length !== wanted.length || !timingSafeEqual(proof, wanted)) { await this.#db.pool.query('DELETE FROM connections WHERE id = $1', [c.id]); throw dead() }
    return this.#passes(c.id)
  }
  async #renew(token: string, client: string): Promise<object> {
    const dead = () => new OAuthError('invalid_grant', 'This connection has ended. Connect again.')
    const { rows: [p] } = await this.#db.pool.query('UPDATE passes p SET spent_at = coalesce(p.spent_at, now()) FROM connections c JOIN accounts a ON a.id = c.account_id WHERE p.hash = $1 AND p.refresh AND p.expires_at > now() AND c.id = p.connection_id AND c.client = $2 AND NOT a.disabled RETURNING c.id, p.spent_at < now() - make_interval(secs => $3) AS late', [hash(token), client, GRACE])
    if (!p) throw dead()
    // An answer can get lost, so asking again at once is fine. Later, someone else has a copy.
    if (p.late) { await this.#db.pool.query('DELETE FROM connections WHERE id = $1', [p.id]); throw dead() }
    return this.#passes(p.id)
  }
  async #passes(connection: string): Promise<object> {
    const access = secret(), refresh = secret()
    // Finds nothing if the person ended the connection in the meantime.
    const r = await this.#db.pool.query('WITH c AS (UPDATE connections SET used_at = now() WHERE id = $1 RETURNING id) INSERT INTO passes (hash, connection_id, refresh, expires_at) SELECT v.hash, c.id, v.refresh, now() + make_interval(secs => v.secs) FROM c, (VALUES ($2::text, false, $4::int), ($3::text, true, $5::int)) AS v (hash, refresh, secs)', [connection, hash(access), hash(refresh), HOUR, DAYS * 86400])
    if (!r.rowCount) throw new OAuthError('invalid_grant', 'This connection has ended. Connect again.')
    return { access_token: access, token_type: 'Bearer', expires_in: HOUR, refresh_token: refresh, scope: SCOPE }
  }
  /** The account an assistant may read, if its pass is good. */
  async who(token: string | undefined): Promise<{ id: string } | undefined> {
    if (!token) return undefined
    const { rows: [r] } = await this.#db.pool.query("SELECT a.id, c.id AS connection, c.used_at < now() - interval '1 day' AS stale FROM passes p JOIN connections c ON c.id = p.connection_id JOIN accounts a ON a.id = c.account_id WHERE p.hash = $1 AND NOT p.refresh AND p.expires_at > now() AND NOT a.disabled", [hash(token)])
    if (r?.stale) await this.#db.pool.query('UPDATE connections SET used_at = now() WHERE id = $1', [r.connection]); return r && { id: r.id }
  }
  async end(token: string): Promise<void> { await this.#db.pool.query('DELETE FROM connections WHERE id = (SELECT connection_id FROM passes WHERE hash = $1)', [hash(token)]) }

  async list(account: string): Promise<{ id: string; name: string; reading: true; createdAt: string; usedAt: string; current: false }[]> { return (await this.#db.pool.query('SELECT id, name, host, created_at, used_at FROM connections WHERE account_id = $1 AND started ORDER BY used_at DESC', [account])).rows.map(r => ({ id: r.id, name: `${r.name} (${r.host})`, reading: true, createdAt: r.created_at, usedAt: r.used_at, current: false })) }
  async remove(account: string, id: string): Promise<boolean> { return z.uuid().safeParse(id).success && !!(await this.#db.pool.query('DELETE FROM connections WHERE account_id = $1 AND id = $2', [account, id])).rowCount }
}
/** What nobody finished, used or needs any more. */
export async function sweepConnections(db: Database): Promise<void> {
  await db.pool.query("DELETE FROM connections c WHERE (NOT started AND code_until < now() - interval '10 minutes') OR (started AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.connection_id = c.id AND p.refresh AND p.spent_at IS NULL AND p.expires_at > now()) AND used_at < now() - interval '1 day')")
  await db.pool.query("DELETE FROM passes WHERE expires_at < now() OR spent_at < now() - interval '30 days'")
  await db.pool.query("DELETE FROM clients WHERE used_at < now() - interval '30 days' AND NOT EXISTS (SELECT 1 FROM connections WHERE client = clients.id)")
}

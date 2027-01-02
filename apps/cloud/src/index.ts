// SPDX-License-Identifier: AGPL-3.0-only
/** The hosted Audre. It answers the same addresses as the local server, so the same reader works with both. */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { extname, join, resolve, sep } from 'node:path'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { getCookie, setCookie } from 'hono/cookie'
import { z } from 'zod'
import { canReread, findIn, listSentences, type AudreDocument, type SentenceRef } from '@audre/document-format'
import { ImportError, readFeed } from '@audre/ingest'
import { ALL_VOICES } from '@audre/kokoro'
import { ASSISTANT, SyncBooks, type DocumentSummary } from '@audre/library'
import { askBook } from '@audre/providers'
import { findFfmpeg, pauseAfter, SOUND_TYPES, soundStream, spokenText, smallSpeech } from '@audre/narration'
import { decodeWav, encodeWav, SpeechError } from '@audre/tts-contract'
import { answer, type Message } from '@audre/mcp'
import { Details, FeedAddress, NewAnnotation, NewAssistant, NewExport, NewProvider, NewQuestion, NewSpeech, NewText, NewUrl, Note, openapi, placedAt, Position, ROUTES, SearchQuery, SettingsChange, SpeechQuery, VoiceQuery, type Route } from '@audre/server/openapi'
import { headers } from '@audre/server/security'
import { Admin } from './admin.ts'
import type { Figures } from './figures.ts'
import { Accounts, CloudError, type Account } from './accounts.ts'
import { Asked, Connections, OAuthError, SCOPE } from './connections.ts'
import type { Hooks } from './hooks.ts'
import type { Job, Jobs } from './jobs.ts'
import type { Allowances } from './limits.ts'
import { messages, type Mail, type Send } from './mail.ts'
import { ENTRANCE, FILES, page, readPass, type PartOf } from './part-of.ts'
import { NewPasskey, Passkeys, UsedPasskey } from './passkeys.ts'
import { deviceName, newDevice, Safety, type HappeningKind } from './safety.ts'
import type { Services } from './services.ts'
import { PROVIDER, type Ledger, type Store } from './store.ts'
import { exportFolder, sampleName, sayFolder, speechKey, withVoice, type HostedVoice, type Limits } from './worker.ts'

export * from './accounts.ts'; export * from './admin.ts'; export * from './connections.ts'; export * from './db.ts'; export * from './figures.ts'; export * from './hooks.ts'; export * from './jobs.ts'; export * from './limits.ts'; export * from './mail.ts'; export * from './objects.ts'; export * from './part-of.ts'; export * from './passkeys.ts'; export * from './safety.ts'; export * from './services.ts'; export * from './store.ts'; export * from './two-step.ts'; export * from './worker.ts'

export interface CloudOptions {
  accounts: Accounts; store: Store; jobs: Jobs; ledger: Ledger; limits: (account: Account) => Promise<Limits>
  /** The engine version the workers use. Part of every speech key. */
  engine: string
  /** The one public address, such as https://app.audre.ai. */
  origin: string; version: string; source: string; webDir?: string | undefined
  /** Believe the last X-Forwarded-For entry. Only right behind a proxy that writes it. */
  trustProxy?: boolean
  /** True when the account has a plan that would keep charging after the account is gone. */
  paying?: (account: string) => Promise<boolean>
  /** Sends messages. Without it, the operator hands out links. */
  mail?: Send | undefined
  /** Lets anyone with an email address make an account, with this to start. Needs `mail` and `legal`. */
  signUp?: Limits | undefined
  /** What people accept when they join. The version is kept with their account. */
  legal?: { terms: string; privacy: string; version: string } | undefined
  billing?: Allowances | undefined
  /** Lets people have their own server told when an audiobook is ready. */
  hooks?: Hooks | undefined
  /** Daily totals for the admin page. */
  figures?: Figures | undefined
  /** Lets people connect an online voice or an AI service with their own key. */
  services?: Services | undefined
  /** Says whether a password is on a public list of leaked ones. */
  leaked?: ((password: string) => Promise<boolean>) | undefined
  /** Lets assistants ask people for access. */
  connections?: Connections | undefined
  /** The larger site this copy is a part of, whose name and look it takes. */
  partOf?: PartOf | undefined
  /** Shared with that site, whose sign-in then opens an account here too. */
  passSecret?: string | undefined
}
type Env = { Variables: { account: Account; token: string }; Bindings: { incoming?: { socket: { remoteAddress?: string } } } }
const NewHook = z.object({ url: z.url({ protocol: /^https?$/, message: 'Enter a full address, starting with https://.' }).max(500) }), Told = z.object({ id: z.string(), url: z.string(), createdAt: z.string(), lastStatus: z.number().nullable().describe('What your server answered last. 0 means it could not be reached'), lastAt: z.string().nullable() })
const HOOKS: Record<string, Route> = {
  'GET /hooks': { summary: 'The addresses that are told when an audiobook is done or fails', gives: z.array(Told) },
  'POST /hooks': { summary: 'Add an address. Its signing secret is shown once', body: NewHook, status: 201, gives: Told.extend({ secret: z.string() }) },
  'POST /hooks/:id/test': { summary: 'Send it a test message', status: 202 },
  'DELETE /hooks/:id': { summary: 'Remove an address', status: 204 },
}
const MAX_UPLOAD = 100e6, Password = z.string().min(12, 'Use at least 12 characters.').max(200), Email = z.email('Enter a valid email address.').max(254).toLowerCase()
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2' }

/** Limits count one connection as one visitor. With IPv6, a home or a phone has a whole /64 of addresses to itself. */
export function visitor(address: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address); if (mapped) return mapped[1]!
  if (!address.includes(':')) return address
  const [head = '', tail] = address.toLowerCase().split('%')[0]!.split('::'), left = head ? head.split(':') : [], right = tail ? tail.split(':') : []
  return [...left, ...Array<string>(tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length)).fill('0'), ...right].slice(0, 4).map(p => p.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

export function createCloud(o: CloudOptions): Hono<Env> {
  const { accounts, store, jobs, ledger } = o, secure = o.origin.startsWith('https://'), host = new URL(o.origin).host, COOKIE = secure ? '__Host-audre' : 'audre', BROWSER = `${COOKIE}-browser`
  if (o.signUp && !(o.mail && o.legal)) throw new Error('Open sign-up needs a mail service, and terms and a privacy policy to accept.')
  const app = new Hono<Env>()
  const fail = (c: Context, e: CloudError) => c.json({ error: { code: e.code, message: e.message } }, e.status)
  // The page that asks about an assistant may have been opened by that assistant's own window, which waits for it to come back.
  app.use('/oauth/authorize', async (c, next) => { await next(); c.header('Cross-Origin-Opener-Policy', 'unsafe-none') })
  app.use(headers); if (secure) app.use(async (c, next) => { await next(); c.header('Strict-Transport-Security', 'max-age=31536000') })
  app.onError((e, c) => {
    if (e instanceof CloudError) return fail(c, e)
    if (e instanceof z.ZodError) return fail(c, new CloudError(422, 'invalid_request', e.issues.map(i => `${i.path.join('.') || 'request'}: ${i.message}`).join('; ')))
    // Only where it happened. Messages could contain book text.
    console.error(`[audre] ${c.req.method} ${c.req.path}\n${e.stack?.split('\n').slice(1, 6).join('\n')}`)
    return fail(c, new CloudError(500, 'internal', 'Something went wrong. Your library was not changed.'))
  })
  app.use(async (c, next) => {
    if (c.req.path === '/api/v1/health' || c.req.path === '/api/v1/ready') return next()
    if (c.req.header('host') !== host) throw new CloudError(403, 'forbidden_host', 'This address is not allowed.')
    if (!['GET', 'HEAD'].includes(c.req.method)) { const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site'); if ((origin && origin !== o.origin) || (site && !['same-origin', 'none'].includes(site))) throw new CloudError(403, 'cross_site', 'Requests from other websites are not allowed.') }
    await next()
  })
  const json = bodyLimit({ maxSize: 6e6, onError: () => { throw new CloudError(413, 'too_large', 'That is too long.') } }), big = bodyLimit({ maxSize: MAX_UPLOAD, onError: () => { throw new CloudError(413, 'too_large', `This file is larger than ${MAX_UPLOAD / 1e6} MB.`) } })
  const body = async <T extends z.ZodType>(c: Context, s: T): Promise<z.infer<T>> => s.parse(await c.req.json().catch(e => { throw e instanceof CloudError ? e : new CloudError(400, 'invalid_json', 'The request is not valid JSON.') }))
  const from = (c: Context<Env>) => visitor((o.trustProxy && c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim()) || c.env?.incoming?.socket.remoteAddress || 'unknown')
  const safety = new Safety(store.db), device = (c: Context) => deviceName(c.req.header('user-agent')), note = (c: Context, account: string, kind: HappeningKind, detail = '') => safety.note(account, kind, device(c), detail)
  /** Signs this browser in. It keeps a mark of its own, also after signing out, so that a sign-in from any other browser stands out. */
  const enter = async (c: Context<Env>, t: string, { how, notice = false }: { how?: string; notice?: boolean } = {}) => {
    setCookie(c, COOKIE, t, { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: 30 * 86400, secure })
    const had = getCookie(c, BROWSER), browser = had && /^[\w-]{32}$/.test(had) ? had : newDevice(), name = device(c); setCookie(c, BROWSER, browser, { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: 400 * 86400, secure })
    const a = await safety.arrived(t, browser, name); if (!a) return; if (how) await note(c, a.account, 'signed_in', how)
    if (notice && !a.known && o.mail) later(async () => { await accounts.limit(`notice ${a.account}`, 10, 86400); return { to: a.email, ...messages.newBrowser(name, `${new Date().toLocaleString('en-US', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' })} UTC`, o.origin) } })
  }
  const later = (work: () => Promise<Mail | undefined>) => { void work().then(m => m && o.mail!(m)).catch((e: Error) => console.error(`[audre] a message was not sent: ${e.name}`)) }
  /** Before a link is used up, so that the person can try another password with it. */
  const fresh = async (c: Context<Env>, password: string) => { if (!o.leaked) return; await accounts.limit(`leaked ${from(c)}`, 30, 900); if (await o.leaked(password)) throw new CloudError(422, 'leaked_password', 'This password is on a public list of leaked passwords, which people who break into accounts try first. Choose another one.') }
  const leave = (c: Context) => setCookie(c, COOKIE, '', { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: 0, secure })
  const token = (c: Context) => /^Bearer (\S+)$/.exec(c.req.header('authorization') ?? '')?.[1] ?? getCookie(c, COOKIE)

  const api = new Hono<Env>()
  api.get('/health', c => c.json({ ok: true, version: o.version }))
  api.get('/ready', async c => { await store.db.pool.query('SELECT 1'); return c.json({ ok: true, waiting: await jobs.waiting() }) })
  api.get('/session', async c => { const a = await accounts.who(token(c)); return c.json({ hosted: true, passwordRequired: true, signedIn: !!a, signUp: !!o.signUp, mail: !!o.mail, legal: o.legal ?? null, ...(o.passSecret ? { entrance: ENTRANCE } : {}), ...(a ? { email: a.email, account: a.id } : {}) }) })
  api.post('/session', json, async c => { const { email, password, code } = await body(c, z.object({ email: z.string().max(254), password: z.string().max(200), code: z.string().max(60).optional() })); const t = await accounts.signIn(email, password, from(c), code).catch(async (e: unknown) => { if (e instanceof CloudError && e.code === 'wrong_code') await safety.refused(email, device(c)); throw e }); await enter(c, t, { how: code?.trim() ? 'code' : 'password', notice: true }); return c.json({ signedIn: true }) })
  api.post('/session/pass', json, async c => {
    const b = await body(c, z.object({ pass: z.string().max(1200), state: z.string().min(20).max(100), code: z.string().max(60).optional(), terms: z.string().max(40).optional() })), pass = o.passSecret ? readPass(o.passSecret, b.pass, o.origin) : undefined
    if (!pass || pass.state !== b.state) throw new CloudError(403, 'invalid_pass', 'That took too long, or was already used. Start again.')
    if (b.terms !== undefined && b.terms !== o.legal?.version) throw new CloudError(422, 'terms', 'Accept the terms and privacy policy to continue.')
    const { session, joined } = await accounts.vouched(pass, from(c), { code: b.code, terms: b.terms, start: o.signUp }).catch(async (e: unknown) => { if (e instanceof CloudError && e.code === 'wrong_code') await safety.refused(pass.email, device(c)); throw e })
    await enter(c, session, joined ? {} : { how: 'tlk', notice: true }); if (joined) await note(c, (await accounts.who(session))!.id, 'joined'); return c.json({ signedIn: true }, joined ? 201 : 200)
  })
  /** What is for sale, for the website's pricing page. Empty unless people can both join and pay. */
  api.get('/plans', async c => c.json({ plans: o.signUp && o.billing ? await o.billing.shown() : [] }, 200, { 'Cache-Control': 'public, max-age=60' }))
  const passkeys = new Passkeys(store.db, accounts, o.origin, o.partOf && 'TLK.ai Books')
  api.post('/session/passkey/question', async c => c.json(await passkeys.question(from(c))))
  api.post('/session/passkey', json, async c => { await enter(c, await passkeys.signIn(await body(c, UsedPasskey), from(c)), { how: 'passkey', notice: true }); return c.json({ signedIn: true }) })
  api.delete('/session', async c => { const t = token(c); if (t) await accounts.signOut(t); leave(c); return c.body(null, 204) })
  api.post('/account', json, async c => { const b = await body(c, z.object({ invite: z.string().max(100), email: Email.optional(), password: Password, terms: z.string().max(40).optional() })); if (o.legal && b.terms !== o.legal.version) throw new CloudError(422, 'terms', 'Accept the terms and privacy policy to continue.'); await fresh(c, b.password); const t = await accounts.join(b.invite, b.email, b.password, from(c), b.terms); await enter(c, t); await note(c, (await accounts.who(t))!.id, 'joined'); return c.json({ signedIn: true }, 201) })
  api.post('/account/reset', json, async c => { const b = await body(c, z.object({ link: z.string().max(100), password: Password })); await fresh(c, b.password); const r = await accounts.reset(b.link, b.password, from(c)); await note(c, r.account, 'password_reset'); if (o.mail) later(async () => ({ to: r.email, ...messages.passwordChanged(o.origin) })); if (r.session) await enter(c, r.session); return c.json({ signedIn: !!r.session }) })
  // These answer the same, and as quickly, whether or not the address has an account. The work happens afterwards.
  const needMail = () => { if (!o.mail) throw new CloudError(501, 'unavailable', 'This server does not send email. Ask whoever runs it for a link.') }
  api.post('/account/sign-up', json, async c => {
    const { email } = await body(c, z.object({ email: Email })); if (!o.signUp) throw new CloudError(403, 'closed', 'New accounts need an invitation.')
    await accounts.mayWrite(email, from(c)); await accounts.mayPost('sign-up'); const { hours, storageGigabytes } = o.signUp
    later(async () => ({ to: email, ...await accounts.has(email) ? messages.haveOne(o.origin) : messages.signUp(`${o.origin}/#/start/${await accounts.invite(email, hours, storageGigabytes, 1)}`) })); return c.body(null, 204)
  })
  api.post('/account/forgot', json, async c => { const { email } = await body(c, z.object({ email: Email })); needMail(); await accounts.mayWrite(email, from(c)); later(async () => { if (!await accounts.has(email)) return undefined; await accounts.mayPost('reset'); return { to: email, ...messages.reset(`${o.origin}/#/reset/${await accounts.resetLink(email)}`) } }); return c.body(null, 204) })
  api.post('/account/email/confirm', json, async c => { const { account, old } = await accounts.finishEmail((await body(c, z.object({ link: z.string().max(100) }))).link, from(c)); await note(c, account, 'email_changed'); if (o.mail) later(async () => ({ to: old, ...messages.addressChanged() })); return c.body(null, 204) })

  let described: object | undefined
  api.get('/openapi.json', c => c.json(described ??= openapi(o.version, { title: 'Audre hosted API', description: 'The same library API as the free app, for an account on this service. May change until version 1.0.', server: `${o.origin}/api/v1`, key: 'An access key from Settings', routes: { ...Object.fromEntries(Object.entries(ROUTES).filter(([k]) => PUBLIC.has(k) && k !== 'POST /session' && k !== 'DELETE /session')), ...HOOKS } })))

  const connections = o.connections ?? new Connections(store.db, o.origin, undefined, o.partOf && 'TLK.ai Books')
  app.get('/.well-known/oauth-protected-resource', c => c.json(connections.about)); app.get('/.well-known/oauth-protected-resource/api/v1/mcp', c => c.json(connections.about)); app.get('/.well-known/oauth-authorization-server', c => c.json(connections.server))
  app.all('/.well-known/*', c => c.json({ error: { code: 'not_found', message: 'There is nothing here.' } }, 404))
  const small = bodyLimit({ maxSize: 20_000, onError: () => { throw new CloudError(413, 'too_large', 'That is too long.') } })
  const oauth = async (c: Context<Env>, work: () => Promise<Response>) => { c.header('Cache-Control', 'no-store'); try { return await work() } catch (e) { if (e instanceof OAuthError) { await accounts.limit(`oauth ${from(c)}`, 600, 900); return c.json({ error: e.code, error_description: e.message }, 400) } throw e } }
  app.post('/oauth/register', small, c => oauth(c, async () => { await accounts.limit(`clients ${from(c)}`, 100, 3600); await accounts.limit('clients', 3000, 86400); return c.json(await connections.register(await c.req.json().catch(() => undefined)), 201) }))
  app.post('/oauth/token', small, c => oauth(c, async () => c.json(await connections.token(new URLSearchParams(await c.req.text())))))
  app.post('/oauth/revoke', small, c => oauth(c, async () => { const t = new URLSearchParams(await c.req.text()).get('token'); if (t) await connections.end(t); return c.json({}) }))
  // For assistants that connect over the internet. Their keys and passes can only read, and only here, so a misled one has nothing else to reach.
  const assistant = async (c: Context<Env>): Promise<{ id: string }> => { const t = /^Bearer (\S+)$/i.exec(c.req.header('authorization') ?? '')?.[1], a = await accounts.who(t, true) ?? await connections.who(t); if (a) return a; c.header('WWW-Authenticate', connections.challenge(!!t)); throw new CloudError(401, 'assistant_key', 'Connect again, or create a key for an assistant under Account.') }
  api.post('/mcp', bodyLimit({ maxSize: 100_000, onError: () => { throw new CloudError(413, 'too_large', 'That is too long.') } }), async c => {
    const a = await assistant(c)
    await accounts.limit(`assistant ${a.id}`, 300, 900)
    const message = await body(c, z.looseObject({ jsonrpc: z.literal('2.0'), id: z.union([z.string().max(200), z.number()]).nullish(), method: z.string().max(200).optional(), params: z.record(z.string(), z.unknown()).optional() }))
    const found = <T,>(work: Promise<T>) => work.catch((e: unknown) => { if (e instanceof CloudError && e.status === 404) return undefined; throw e }), real = (id: string) => z.uuid().safeParse(id).success
    const reply = await answer({ list: () => store.list(a.id), get: async id => real(id) ? found(store.get(a.id, id)) : undefined, content: id => found(store.content(a.id, id)), annotations: id => store.annotations(a.id, id) }, message as Message, { changes: false, version: o.version, scope: SCOPE, shows: () => false })
    return reply ? c.json(reply) : c.body(null, 202)
  })
  api.on(['GET', 'DELETE'], '/mcp', async c => { await assistant(c); c.header('Allow', 'POST'); throw new CloudError(405, 'post_only', 'Send messages with POST.') })
  api.use(async (c, next) => { const t = token(c), a = await accounts.who(t); if (!a) throw new CloudError(401, 'sign_in', 'Sign in to open your library.'); c.set('account', a); c.set('token', t!); await next() })
  const me = (c: Context<Env>) => c.get('account').id, bytes = async (c: Context<Env>) => (await o.limits(c.get('account'))).storageGigabytes * 1e9
  api.get('/account', async c => { const a = c.get('account'), l = await o.limits(a); return c.json({ email: a.email, blocked: await store.blocked(a.id), twoStep: { available: accounts.twoStepAvailable, on: a.twoStep }, usage: { hours: await ledger.usedMs(a.id) / 3_600_000, bytes: await store.storage(a.id) }, limits: l, sessions: [...await accounts.sessions(a.id, c.get('token')), ...await connections.list(a.id)] }) })
  const inPerson = (c: Context<Env>) => { if (c.get('account').key) throw new CloudError(403, 'password_only', 'An access key cannot do this. Sign in with your password.') }
  /** For changing how one gets in. Someone who only knows the password must not be able to add a way in of their own, or move the account to their address. */
  const surely = (c: Context<Env>) => { inPerson(c); const a = c.get('account'); if ((a.passkeys || a.twoStep) && !a.strong) throw new CloudError(403, 'passkey_first', 'Sign out, then sign in with your passkey to change this. If you lost it, choose “Forgot your password?” on the sign-in page.') }
  const tell = (c: Context<Env>, message: { subject: string; text: string }) => { if (o.mail) { const to = c.get('account').email; later(async () => ({ to, ...message })) } }
  api.post('/account/password', json, async c => { inPerson(c); const b = await body(c, z.object({ current: z.string().max(200), password: Password })); await accounts.confirm(me(c), b.current); await fresh(c, b.password); await enter(c, await accounts.setPassword(me(c), b.password, c.get('account').strong)); await note(c, me(c), 'password_changed'); tell(c, messages.passwordChanged(o.origin)); return c.body(null, 204) })
  api.post('/account/email', json, async c => { surely(c); const b = await body(c, z.object({ email: Email, password: z.string().max(200) })); needMail(); await accounts.confirm(me(c), b.password); await accounts.mayWrite(b.email, from(c)); await accounts.mayPost('address'); const id = me(c); later(async () => ({ to: b.email, ...messages.newAddress(`${o.origin}/#/email/${await accounts.startEmail(id, b.email)}`) })); return c.body(null, 204) })
  const shop = (c: Context<Env>) => { if (!o.billing?.sells) throw new CloudError(501, 'unavailable', 'There are no plans on this server.'); if (c.get('account').key) throw new CloudError(403, 'password_only', 'An access key cannot change a plan. Sign in with your password.'); return o.billing }
  api.get('/account/plan', async c => { if (!o.billing?.sells) return c.json(null); const b = shop(c); const [plans, current] = await Promise.all([b.plans(), b.current(me(c))]); return c.json({ plans, current }) })
  api.post('/account/plan/refresh', async c => { const b = shop(c); await accounts.limit(`plan ${me(c)}`, 30, 900); return c.json(await b.refresh(me(c))) })
  api.post('/account/plan/checkout', json, async c => { const b = shop(c), { plan } = await body(c, z.object({ plan: z.string().max(40) })); await accounts.limit(`plan ${me(c)}`, 30, 900); return c.json(await b.checkout(me(c), c.get('account').email, plan)) })
  api.post('/account/plan/portal', async c => { const b = shop(c); await accounts.limit(`plan ${me(c)}`, 30, 900); return c.json(await b.portal(me(c))) })
  api.post('/account/two-step', json, async c => { surely(c); const b = await body(c, z.object({ password: z.string().max(200) })); await accounts.confirm(me(c), b.password); const secret = await accounts.startTwoStep(me(c)); return c.json({ secret, link: `otpauth://totp/${encodeURIComponent(`Audre:${c.get('account').email}`)}?secret=${secret}&issuer=Audre` }) })
  api.put('/account/two-step', json, async c => { surely(c); const recoveryCodes = await accounts.finishTwoStep(me(c), (await body(c, z.object({ code: z.string().max(60) }))).code, c.get('token')); await note(c, me(c), 'two_step_on'); tell(c, messages.twoStep(true, o.origin)); return c.json({ recoveryCodes }) })
  api.delete('/account/two-step', json, async c => { inPerson(c); const b = await body(c, z.object({ password: z.string().max(200), code: z.string().max(60) })); await accounts.confirm(me(c), b.password); await accounts.stopTwoStep(me(c), b.code); await note(c, me(c), 'two_step_off'); tell(c, messages.twoStep(false, o.origin)); return c.body(null, 204) })
  api.get('/account/passkeys', async c => c.json(await passkeys.list(me(c))))
  api.post('/account/passkeys/question', json, async c => { surely(c); await accounts.confirm(me(c), (await body(c, z.object({ password: z.string().max(200) }))).password); return c.json(await passkeys.start(me(c), c.get('account').email)) })
  api.post('/account/passkeys', json, async c => { surely(c); const b = await body(c, z.object({ name: z.string().trim().min(1).max(60), response: NewPasskey })); await passkeys.finish(me(c), b.name, b.response); await note(c, me(c), 'passkey_added', b.name); tell(c, messages.passkeyAdded(o.origin)); return c.json(await passkeys.list(me(c)), 201) })
  api.delete('/account/passkeys/:id', async c => { surely(c); if (!await passkeys.remove(me(c), c.req.param('id'))) throw new CloudError(404, 'not_found', 'That passkey was not found.'); await note(c, me(c), 'passkey_removed'); return c.body(null, 204) })
  // The two halves of our own page for an assistant that asks for access: who is it, and what does the person say.
  api.get('/connect', async c => { inPerson(c); await accounts.limit(`connect ${me(c)}`, 60, 900); return c.json(await connections.check(Asked.parse(c.req.query()))) })
  api.post('/connect', json, async c => {
    inPerson(c); await accounts.limit(`connect ${me(c)}`, 60, 900); const { asked, allow } = await body(c, z.object({ asked: Asked, allow: z.boolean() }))
    if (!allow) return c.json({ go: await connections.refuse(asked) }); const { go, host } = await connections.allow(me(c), asked); await note(c, me(c), 'assistant_allowed', host); tell(c, messages.assistant(host, o.origin)); return c.json({ go })
  })
  api.post('/account/tokens', json, async c => { inPerson(c); const b = await body(c, z.object({ name: z.string().trim().min(1).max(60), password: z.string().max(200), reading: z.boolean().default(false) })); const checked = await accounts.confirm(me(c), b.password); const key = await accounts.createToken(me(c), b.name, checked, b.reading); await note(c, me(c), 'key_created', b.name); tell(c, messages.keyCreated(o.origin)); return c.json({ token: key }, 201) })
  api.get('/account/activity', async c => { inPerson(c); return c.json(await safety.list(me(c))) })
  api.delete('/account/sessions/:id', async c => { inPerson(c); if (!await accounts.revoke(me(c), c.req.param('id')) && !await connections.remove(me(c), c.req.param('id'))) throw new CloudError(404, 'not_found', 'That session was not found.'); return c.body(null, 204) })
  api.delete('/account', json, async c => {
    inPerson(c); const b = await body(c, z.object({ password: z.string().max(200) })); await accounts.confirm(me(c), b.password)
    if (await o.paying?.(me(c))) throw new CloudError(409, 'has_plan', 'Cancel your plan first, so that it does not keep charging you.')
    await accounts.remove(me(c)); leave(c); return c.body(null, 204)
  })

  // To everyone else, these addresses do not exist.
  const admin = new Admin(store.db, jobs, accounts, { figures: o.figures, objects: store.objects, billing: o.billing }), Amount = z.number().min(0).max(10_000)
  api.use('/admin/*', async (c, next) => { const a = c.get('account'); if (!a.admin || a.key) throw new CloudError(404, 'not_found', 'That address does not exist.'); if (!a.strong) throw new CloudError(403, 'two_step', a.passkeys || a.twoStep ? 'Sign out, then sign in with your passkey or a code. The admin page needs one of them.' : 'Sign in with a passkey, or turn on two-step sign-in under Settings first. Admins need one of them.'); await next() })
  api.get('/admin', async c => c.json({ mail: !!o.mail, stats: await admin.stats(), log: await admin.log() }))
  api.get('/admin/accounts', async c => c.json(await admin.find(String(c.req.query('q') ?? '').slice(0, 254))))
  api.patch('/admin/accounts/:id', json, async c => { await admin.change(me(c), c.req.param('id'), await body(c, z.object({ disabled: z.boolean(), hours: Amount, storageGigabytes: Amount }).partial().strict())); return c.json({}) })
  // With email, the link goes to its owner and the admin never sees it.
  api.post('/admin/accounts/:id/reset', async c => { await accounts.limit(`admin ${me(c)}`, 60, 3600); const { email, token: t } = await admin.reset(me(c), c.req.param('id')), link = `${o.origin}/#/reset/${t}`; if (!o.mail) return c.json({ link }); await o.mail({ to: email, ...messages.reset(link) }); return c.json({}) })
  api.post('/admin/invitations', json, async c => {
    const b = await body(c, z.object({ email: Email.optional(), hours: Amount, storageGigabytes: Amount })); await accounts.limit(`admin ${me(c)}`, 60, 3600)
    if (b.email && await accounts.has(b.email)) throw new CloudError(409, 'exists', 'That address already has an account.')
    const link = `${o.origin}/#/join/${await accounts.invite(b.email ?? null, b.hours, b.storageGigabytes)}`; await admin.note(me(c), 'invited', null, `${b.hours} h, ${b.storageGigabytes} GB`)
    if (!b.email || !o.mail) return c.json({ link }); await o.mail({ to: b.email, ...messages.invited(link) }); return c.json({})
  })

  const voices = () => ({ provider: { id: PROVIDER, name: 'TLK.ai Books', local: false, timestamps: 'word', streaming: false, maxInputCharacters: 1200, license: 'Apache-2.0 (weights)' }, ready: true, voices: ALL_VOICES })
  const own = async (c: Context<Env>) => { const { remoteProviders } = await store.settings(me(c)), used = remoteProviders.length ? await o.services?.used(me(c)) : undefined; return remoteProviders.map(p => ({ provider: { id: p.id, name: p.name, local: false, timestamps: 'none', streaming: false, maxInputCharacters: 4000, license: 'Set by the provider', ...(p.usdPerMillionCharacters !== undefined ? { usdPerMillionCharacters: p.usdPerMillionCharacters } : {}) }, voices: p.voices.map(id => ({ id, name: id, locale: 'und' })), charactersThisMonth: used?.get(p.id) ?? 0 })) }
  const services = (c: Context<Env>) => { if (!o.services) throw new CloudError(501, 'unavailable', 'This server cannot keep keys for other services.'); inPerson(c); return o.services }
  api.post('/providers', json, async c => {
    const { apiKey, consent: _, ...input } = await body(c, NewProvider), s = services(c); await accounts.limit(`service ${me(c)}`, 20, 900)
    const provider = { ...input, consentedAt: new Date().toISOString() }; await s.add(me(c), provider, apiKey, host); return c.json(provider, 201)
  })
  api.delete('/providers/:id', async c => { if (!await services(c).remove(me(c), c.req.param('id'))) throw new CloudError(404, 'not_found', 'That service was not found.'); return c.body(null, 204) })
  api.put('/assistant', json, async c => {
    const { apiKey, consent: _, ...input } = await body(c, NewAssistant), s = services(c); await accounts.limit(`service ${me(c)}`, 20, 900)
    const next = { ...input, consentedAt: new Date().toISOString() }; await s.connect(me(c), next, apiKey, host); return c.json(next)
  })
  api.delete('/assistant', async c => { if (!await services(c).remove(me(c), ASSISTANT)) throw new CloudError(404, 'not_found', 'That service was not found.'); return c.body(null, 204) })
  api.post('/documents/:id/questions', json, async c => {
    const s = await book(c), q = await body(c, NewQuestion), { assistant: a } = await store.settings(me(c)); if (!o.services || !a) throw new CloudError(409, 'no_assistant', 'Connect an AI service in Settings first.')
    await accounts.limit(`ask ${me(c)}`, 30, 600); const { document } = await load(me(c), s.id)
    o.figures?.add('question')
    try { return c.json(await askBook(document, q, await o.services.assistant(me(c), a), n => o.services!.reserve(me(c), { ...a, id: ASSISTANT }, n), c.req.raw.signal)) }
    catch (e) { throw e instanceof SpeechError ? new CloudError(502, 'provider_failed', e.message) : e }
  })
  api.get('/status', async c => { const used = await ledger.usedMs(me(c)), l = await o.limits(c.get('account')); return c.json({ assistantCharacters: (await o.services?.used(me(c)))?.get(ASSISTANT) ?? 0, version: o.version, source: o.source, hosted: { hoursUsed: used / 3_600_000, hours: l.hours, services: !!o.services, account: me(c), admin: c.get('account').admin && !c.get('account').key }, ffmpeg: true, keychain: false, audio: { files: 0, bytes: await store.storage(me(c)) }, model: { selected: 'standard', ready: true, variants: [] }, providers: [{ ...voices().provider, ready: true }, ...(await own(c)).map(p => ({ ...p.provider, ready: true, charactersThisMonth: p.charactersThisMonth }))] }) })
  api.get('/voices', async c => c.json([voices(), ...(await own(c)).map(p => ({ provider: p.provider, ready: true, voices: p.voices }))]))
  api.get('/voices/sample', async c => {
    const { voice, service } = await hosted(c, VoiceQuery.parse(c.req.query())); if (service) throw new CloudError(422, 'remote', 'Samples are only made for our own voices, so listening never costs you anything.')
    const name = sampleName(o.engine, voice); let wav = await store.objects.get(name)
    if (!wav) { const job = await jobs.add(me(c), 'speech', { sample: voice }, { same: name }); await jobs.wait(me(c), job.id, { seconds: 60, signal: c.req.raw.signal, drop: true }); wav = await store.objects.get(name) }
    if (!wav) throw new CloudError(503, 'busy', 'The voice is being updated. Try again in a moment.')
    return c.body(new Uint8Array(wav), 200, { 'Content-Type': 'audio/wav' })
  })
  api.get('/settings', async c => c.json(await store.settings(me(c))))
  api.patch('/settings', json, async c => c.json(await store.saveSettings(me(c), await body(c, SettingsChange))))

  // Books that are open are kept briefly, so each sentence does not fetch the whole text again.
  const open = new Map<string, Promise<{ document: AudreDocument; sentences: SentenceRef[] }>>()
  const load = (account: string, id: string) => { const key = `${account}/${id}`; let e = open.get(key); if (!e) { e = store.content(account, id).then(document => ({ document, sentences: listSentences(document) })); e.catch(() => open.delete(key)); if (open.size >= 50) open.delete(open.keys().next().value!); open.set(key, e) } return e }
  const book = (c: Context<Env>): Promise<DocumentSummary> => store.get(me(c), c.req.param('id')!)
  const added = async (c: Context<Env>, job: Job) => { const { result: r } = await jobs.wait(me(c), job.id, { seconds: 180 }); if (r.updated) open.delete(`${me(c)}/${r.id}`); return c.json({ document: await store.get(me(c), r.id), existing: r.existing, updated: !!r.updated, warnings: r.warnings, ...(r.unread ? { unread: r.unread } : {}) }, r.existing ? 200 : 201) }
  /** The upload is stored under the job's own number, then the job is released. */
  const withFile = async (c: Context<Env>, kind: 'import' | 'scan' | 'restore', input: object, data: Uint8Array) => {
    if (!data.length) throw new CloudError(400, 'empty', 'Choose a file.')
    return jobs.upload(me(c), kind, input, { bytes: data.length, limit: await bytes(c), put: name => store.objects.put(name, data) })
  }
  api.get('/documents', async c => c.json(await store.list(me(c))))
  api.post('/documents', big, async c => { const name = z.string().min(1).max(255).parse(c.req.query('name')); return added(c, await withFile(c, 'import', { name }, new Uint8Array(await c.req.arrayBuffer()))) })
  const scan = async (c: Context<Env>, j: Job) => { const state = j.status === 'done' ? 'done' : j.status === 'failed' || j.status === 'cancelled' ? 'failed' : 'reading'; return { id: j.id, name: j.input.name, state, done: j.done, total: j.total, ...(state === 'done' ? { document: await store.get(me(c), j.result.id), warnings: j.result.warnings } : state === 'failed' ? { error: j.status === 'cancelled' ? 'Canceled.' : j.error?.message ?? 'This file could not be read.' } : {}) } }
  const scanned = async (c: Context<Env>): Promise<Job> => { const j = await jobs.get(me(c), c.req.param('id')!); if (j?.kind !== 'scan') throw new CloudError(404, 'not_found', 'That scan was not found.'); return j }
  api.post('/scans', big, async c => { const name = z.string().min(1).max(255).parse(c.req.query('name')); return c.json(await scan(c, await withFile(c, 'scan', { name }, new Uint8Array(await c.req.arrayBuffer()))), 202) })
  api.get('/scans/:id', async c => c.json(await scan(c, await scanned(c))))
  api.delete('/scans/:id', async c => { await jobs.cancel(me(c), (await scanned(c)).id); return c.body(null, 204) })
  api.post('/documents/url', json, async c => added(c, await jobs.add(me(c), 'import', { name: 'page.html', url: (await body(c, NewUrl)).url, outside: true })))
  // One feed at a time for each person, and a few in all: each takes memory while it is read.
  const feeding = new Set<string>()
  const reading = async <T,>(account: string, work: () => Promise<T>): Promise<T> => { if (feeding.has(account) || feeding.size >= 4) throw new CloudError(429, 'busy', 'Another feed is still being read. Try again in a moment.'); feeding.add(account); try { return await work() } finally { feeding.delete(account) } }
  api.post('/feeds/read', json, async c => { const { url } = await body(c, FeedAddress); await accounts.limit(`feeds ${me(c)}`, 120, 900); return c.json(await reading(me(c), () => readFeed(url).catch(e => { throw e instanceof ImportError ? new CloudError(422, 'feed', e.message) : e }))) })
  api.post('/documents/text', json, async c => { const { title, text } = await body(c, NewText), name = title || text.trim().split(/\s+/).slice(0, 7).join(' ').slice(0, 80); return added(c, await withFile(c, 'import', { name: 'pasted.txt', title: name, format: 'text' }, new TextEncoder().encode(text))) })
  api.get('/documents/:id', async c => { const s = await book(c), [{ document }, annotations] = await Promise.all([load(me(c), s.id), store.annotations(me(c), s.id)]); await store.opened(me(c), s.id); return c.json({ summary: s, document, annotations }) })
  api.patch('/documents/:id', json, async c => c.json(await store.update(me(c), (await book(c)).id, await body(c, Details))))
  api.delete('/documents/:id', async c => { const { id } = await book(c); open.delete(`${me(c)}/${id}`); await store.remove(me(c), id); return c.body(null, 204) })
  const image = async (c: Context<Env>, name?: string) => { const a = await store.asset(me(c), c.req.param('id')!, name); return c.body(await store.objects.stream(a.object), 200, { 'Content-Type': a.mime, 'Cache-Control': 'private, max-age=3600' }) }
  api.get('/documents/:id/cover', c => image(c)); api.get('/documents/:id/assets/:name', c => image(c, c.req.param('name')))
  api.put('/documents/:id/cover', bodyLimit({ maxSize: 10e6, onError: () => { throw new CloudError(413, 'too_large', 'Choose a picture smaller than 10 MB.') } }), async c => {
    const { id } = await book(c), data = new Uint8Array(await c.req.arrayBuffer()), hex = Buffer.from(data.subarray(0, 12)).toString('hex'), [mime, extension] = hex.startsWith('ffd8ff') ? ['image/jpeg', 'jpg'] : hex.startsWith('89504e47') ? ['image/png', 'png'] : /^52494646.{8}57454250/.test(hex) ? ['image/webp', 'webp'] : []
    if (!mime) throw new CloudError(422, 'not_an_image', 'Choose a JPEG, PNG or WebP picture.')
    await store.setCover(me(c), id, { data, mime, extension: extension! }, await bytes(c)); return c.body(null, 204)
  })
  const download = async (c: Context<Env>, object: string, name: string) => { const link = c.req.query('view') === undefined && await store.objects.link(object, name, 300); return link ? c.redirect(link, 302) : c.body(await store.objects.stream(object), 200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="audre"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, x => `%${x.charCodeAt(0).toString(16)}`)}` }) }
  api.post('/documents/:id/reread', async c => { const s = await book(c); if (!canReread(s)) throw new CloudError(409, 'no_file', 'Only a book that came from a file can be read again.'); return added(c, await jobs.add(me(c), 'import', { name: s.sourceName, reread: s.id })) })
  api.get('/documents/:id/original', async c => { const s = await book(c); return download(c, `${store.folder(me(c), s.id)}original`, s.sourceName) })
  api.put('/documents/:id/position', json, async c => { const s = await book(c), { sentence, at } = await body(c, Position); if (sentence > Math.max(0, s.sentenceCount - 1)) throw new CloudError(422, 'invalid_position', 'That sentence does not exist.'); await store.setPosition(me(c), s.id, sentence, placedAt(at)); return c.body(null, 204) })
  api.post('/documents/:id/annotations', json, async c => { const s = await book(c), a = await body(c, NewAnnotation); if (a.endSentence < a.sentence || a.endSentence >= s.sentenceCount) throw new CloudError(422, 'invalid_range', 'That passage does not exist.'); return c.json(await store.annotate(me(c), { ...a, documentId: s.id }), 201) })
  const noted = (ok: boolean) => { if (!ok) throw new CloudError(404, 'not_found', 'That note was not found.') }
  api.patch('/documents/:id/annotations/:annotation', json, async c => { noted(await store.setNote(me(c), (await book(c)).id, c.req.param('annotation'), (await body(c, Note)).note)); return c.body(null, 204) })
  api.delete('/documents/:id/annotations/:annotation', async c => { noted(await store.removeAnnotation(me(c), (await book(c)).id, c.req.param('annotation'))); return c.body(null, 204) })

  const hosted = async (c: Context<Env>, q: z.infer<typeof VoiceQuery>): Promise<HostedVoice> => { if (q.provider !== PROVIDER) { if (!(await store.settings(me(c))).remoteProviders.some(p => p.id === q.provider && p.voices.includes(q.voice))) throw new CloudError(422, 'unknown_voice', 'That voice is not available here.'); return { voice: q.voice, rate: q.rate, service: q.provider } } if (!ALL_VOICES.some(v => v.id === q.voice)) throw new CloudError(422, 'unknown_voice', `There is no voice called "${q.voice}".`); return { voice: q.voice, rate: q.rate } }
  api.get('/documents/:id/sentences/:n/audio', async c => {
    const s = await book(c), asked = SpeechQuery.parse(c.req.query()), voice = await hosted(c, asked), n = Number(c.req.param('n')), { document, sentences } = await load(me(c), s.id), ref = sentences[n]
    if (!ref) throw new CloudError(404, 'not_found', 'That sentence was not found.')
    const text = spokenText(ref, document.language, await store.settings(me(c))); if (text === null) return c.body(null, 204)
    const engine = voice.service ? (await o.services?.find(me(c), voice.service))?.speech.engineVersion() ?? '' : o.engine, key = speechKey(me(c), engine, text, document.language, voice); let wav = await store.speech(me(c), s.id, key); const cached = !!wav, since = Date.now(); if (cached) o.figures?.add('kept')
    if (!wav) { const job = await jobs.add(me(c), 'speech', { sentence: n, ...withVoice(voice) }, { document: s.id, same: key }); await jobs.wait(me(c), job.id, { seconds: 60, signal: c.req.raw.signal, drop: true }); wav = await store.speech(me(c), s.id, key) }
    if (!wav) throw new CloudError(503, 'busy', 'The voice is being updated. Try again in a moment.'); if (!cached) o.figures?.waited(Date.now() - since)
    const { samples, sampleRate, words } = decodeWav(wav)
    c.header('Vary', 'Accept'); if (asked.compact || c.req.header('accept')?.split(',')[0]!.trim() === 'audio/mpeg' && findFfmpeg()) { const small = await smallSpeech(samples, pauseAfter(ref), sampleRate, words); return c.body(small.sound as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/mpeg', 'X-Audre-Words': small.words, 'X-Audre-Cached': String(cached) }) }
    const out = new Float32Array(samples.length + Math.round(pauseAfter(ref) * sampleRate)); out.set(samples)
    return c.body(encodeWav(out, sampleRate, words) as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': 'audio/wav', 'X-Audre-Cached': String(cached) })
  })

  // A proxy in front may give up on an answer that has not begun after 100 seconds, and a WAV file begins only when it is finished.
  const LONGEST_WAV = 1000
  api.post('/audio/speech', json, async c => {
    const b = await body(c, NewSpeech), account = me(c), format = b.response_format, s = await store.settings(account), provider = s.remoteProviders.find(p => p.id === b.model)?.id ?? PROVIDER, voice = await hosted(c, { provider, voice: b.voice ?? (s.provider === provider ? s.voice : s.remoteProviders.find(p => p.id === provider)?.voices[0] ?? 'audre'), rate: b.speed }), signal = c.req.raw.signal
    if (format === 'wav' && b.input.length > LONGEST_WAV) throw new CloudError(422, 'too_long', `A WAV file can hold up to ${LONGEST_WAV.toLocaleString('en-US')} characters here. Ask for another format, or send less at a time.`)
    await accounts.limit(`say ${account}`, 300, 900)
    let folder = ''; const { id } = await jobs.add(account, 'say', withVoice(voice), { before: async id => { folder = sayFolder(account, id); await store.db.pool.query("INSERT INTO deletions (prefix, created_at) VALUES ($1, now() + interval '1 hour')", [folder]); await store.objects.put(`${folder}text`, new TextEncoder().encode(b.input)) } })
    let ended = false, sampleRate = 24000; const end = async () => { if (ended) return; ended = true; await jobs.cancel(account, id); await store.db.pool.query('UPDATE deletions SET created_at = now() WHERE prefix = $1', [folder]) }
    const parts = async function* () {
      try {
        for (let i = 0; ; i++) {
          const j = await jobs.wait(account, id, { seconds: 90, signal, ready: j => j.done > i }); if (j.done <= i) return
          const wav = await store.objects.get(`${folder}${i}`); if (!wav) throw new CloudError(503, 'busy', 'Something went wrong. Try again.'); const d = decodeWav(wav); sampleRate = d.sampleRate; yield d.samples
        }
      } finally { await end() }
    }
    // The first part says how many samples a second there are.
    const all = parts(), first = await all.next(); if (first.done) throw new CloudError(422, 'nothing_to_say', 'There is nothing to say in that text.')
    const sound = await soundStream((async function* () { yield first.value; yield* all })(), sampleRate, format, () => void end().catch(() => {}))
    return c.body(sound as ReadableStream<Uint8Array>, 200, { 'Content-Type': SOUND_TYPES[format] })
  })
  api.get('/search', async c => {
    const { q } = SearchQuery.parse(c.req.query()), results: { documentId: string; title: string; sentence: number; text: string }[] = [], until = Date.now() + 8000; let more = false
    await accounts.limit(`search ${me(c)}`, 60, 60)
    for (const d of await store.list(me(c))) {
      if (results.length >= 100 || Date.now() > until || c.req.raw.signal.aborted) { more = true; break }
      const here = findIn(await store.content(me(c), d.id), q, 11); if (here.length > 10) more = true
      results.push(...here.slice(0, 10).map(f => ({ documentId: d.id, title: d.title, ...f })))
    }
    return c.json({ results, more })
  })

  const hooks = () => { if (!o.hooks) throw new CloudError(501, 'unavailable', 'This server cannot send messages to yours.'); return o.hooks }, hook = async (c: Context<Env>) => { const id = c.req.param('id')!; if (!await hooks().has(me(c), id)) throw new CloudError(404, 'not_found', 'That address was not found.'); return id }
  api.get('/hooks', async c => c.json(await hooks().list(me(c))))
  api.post('/hooks', json, async c => { const { url } = await body(c, NewHook); return c.json(await hooks().add(me(c), url), 201) })
  api.post('/hooks/:id/test', async c => { const id = await hook(c); await accounts.limit(`hook ${me(c)}`, 20, 900); await jobs.add(me(c), 'notify', { hook: id, event: 'test', data: {} }); return c.body(null, 202) })
  api.delete('/hooks/:id', async c => { await hooks().remove(me(c), await hook(c)); return c.body(null, 204) })

  const shown = (j: Job) => ({ id: j.id, documentId: j.documentId, status: j.status, done: j.done, total: j.total, file: j.result?.file ?? null, error: j.error?.message ?? null, createdAt: j.createdAt, ...j.input })
  const exported = async (c: Context<Env>): Promise<Job> => { const j = await jobs.get(me(c), c.req.param('id')!); if (j?.kind !== 'export') throw new CloudError(404, 'not_found', 'That export was not found.'); return j }
  api.get('/exports', async c => c.json((await jobs.list(me(c), 'export')).map(shown)))
  api.post('/documents/:id/exports', json, async c => { const s = await book(c), b = await body(c, NewExport), voice = await hosted(c, b); return c.json({ id: (await jobs.add(me(c), 'export', { ...voice, ...(voice.service ? { outside: true } : {}), provider: b.provider, format: b.format, ...(b.sections ? { sections: b.sections } : {}) }, { document: s.id })).id }, 202) })
  api.post('/exports/:id/cancel', async c => { await jobs.cancel(me(c), (await exported(c)).id); return c.body(null, 204) })
  api.post('/exports/:id/retry', async c => { if (!await jobs.retry(me(c), (await exported(c)).id)) throw new CloudError(409, 'busy', 'This export has not stopped.'); return c.body(null, 204) })
  api.delete('/exports/:id', async c => { const j = await exported(c); await jobs.remove(me(c), j.id, exportFolder(store, j)); return c.body(null, 204) })
  api.get('/exports/:id/file', async c => { const j = await exported(c); if (j.status !== 'done') throw new CloudError(404, 'not_found', 'That file is not ready.'); const timings = c.req.query('part') === 'timings'; return download(c, `${exportFolder(store, j)}${timings ? 'timings' : 'audio'}`, timings ? 'timings.json' : j.result.file) })

  api.get('/sync', async c => c.json({ books: await store.syncState(me(c)) }))
  // Long lists are taken apart one at a time, because unpacked they need many times their size.
  let merging = Promise.resolve()
  api.post('/sync', bodyLimit({ maxSize: 12e6, onError: () => { throw new CloudError(413, 'too_large', 'That is too much at once. Update Audre, then sync again.') } }), async c => {
    await accounts.limit(`sync ${me(c)}`, 600, 900); const text = await c.req.text(), before = merging; let done = () => {}; merging = new Promise(r => { done = r })
    try { await before; let books: unknown; try { books = JSON.parse(text) } catch { throw new CloudError(400, 'invalid_json', 'The request is not valid JSON.') } await store.mergeSync(me(c), SyncBooks.parse(books).books) } finally { done() }
    return c.body(null, 204)
  })

  api.get('/backup', async c => {
    if (c.req.method === 'HEAD') return c.body(null)
    const only = c.req.query('book'), book = only ? (await store.get(me(c), only)).id : undefined; await accounts.limit(`backup ${me(c)}${book ? ' books' : ''}`, book ? 600 : 10, 3600)
    const job = await jobs.add(me(c), 'backup', book ? { book } : {}, { same: `backup ${book ?? ''}`, before: async id => { await store.db.pool.query("INSERT INTO deletions (prefix, created_at) VALUES ($1, now() + interval '1 hour') ON CONFLICT DO NOTHING", [jobs.incoming(me(c), id)]) } })
    await jobs.wait(me(c), job.id, { seconds: 600, signal: c.req.raw.signal }); return download(c, jobs.incoming(me(c), job.id), `audre-backup-${new Date().toISOString().slice(0, 10)}.zip`)
  })
  api.post('/restore', big, async c => c.json((await jobs.wait(me(c), (await withFile(c, 'restore', {}, new Uint8Array(await c.req.arrayBuffer()))).id, { seconds: 600 })).result))
  const PUBLIC = new Set(api.routes.filter(r => r.method !== 'ALL').map(r => `${r.method} ${r.path}`))
  api.all('*', () => { throw new CloudError(404, 'not_found', 'There is nothing at this address.') })
  app.route('/api/v1', api)

  if (o.webDir) {
    const root = resolve(o.webDir)
    app.get('*', c => {
      let path = '/'; try { path = decodeURIComponent(c.req.path) } catch { /* serve the app */ }
      if (o.partOf && FILES.has(path)) path = `/${o.partOf}${path}`
      const target = resolve(root, `.${path}`), found = target.startsWith(root + sep) && existsSync(target) && statSync(target).isFile()
      // A missing file is missing. A CDN would keep the app's page in its place for hours.
      if (!found && (extname(path) || path.startsWith('/assets/'))) return c.text('Not found', 404, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' })
      const file = found ? target : join(root, 'index.html')
      const held = o.partOf && file.endsWith('index.html') ? new TextEncoder().encode(page(readFileSync(file, 'utf8'))) : readFileSync(file)
      return c.body(held as Uint8Array<ArrayBuffer>, 200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': found && path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', 'X-Robots-Tag': 'noindex' })
    })
  }
  return app
}

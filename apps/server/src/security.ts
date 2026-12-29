// SPDX-License-Identifier: AGPL-3.0-only
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Context, MiddlewareHandler } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'

export const isLoopback = (host: string) => /^(localhost|127(\.\d{1,3}){3}|::1|\[::1\])$/i.test(host)
const digest = (s: string) => createHash('sha256').update(s).digest()
const hostOnly = (h: string) => h.replace(/:\d+$/, '')

export interface AccessOptions { password?: string | undefined; allowedHosts?: string[]; /** Known only to the window of the desktop app. Other people who use the same computer can reach the port, but not the library. */ secret?: string | undefined }

/**
 * Without a password only this machine is served, and the Host header must say
 * so: that stops other websites reaching the library through DNS rebinding.
 */
export const SECRET_COOKIE = 'audre_window'
export function access({ password, allowedHosts = [], secret }: AccessOptions) {
  const sessions = new Map<string, number>(), failures = { count: 0, until: 0 }
  const signedIn = (c: Context) => { const s = getCookie(c, 'audre_session'), until = s && sessions.get(s); return !!until && until > Date.now() }
  const guard: MiddlewareHandler = async (c, next) => {
    const host = hostOnly(c.req.header('host') ?? '')
    if (!(isLoopback(host) || (password && (!allowedHosts.length || allowedHosts.includes(host.toLowerCase()))))) return fail(c, 403, 'forbidden_host', 'This address is not allowed.')
    if (secret && !timingSafeEqual(digest(getCookie(c, SECRET_COOKIE) ?? ''), digest(secret))) return fail(c, 403, 'other_window', 'Open Audre from its own window.')
    // Reading is refused too: the answer would stay hidden, but the work, such as a backup, would be done.
    if (!['GET', 'HEAD'].includes(c.req.method) || c.req.path.startsWith('/api/')) {
      const origin = c.req.header('origin'), site = c.req.header('sec-fetch-site')
      let same = true
      if (origin) { try { same = new URL(origin).host === c.req.header('host') } catch { same = false } }
      if (!same || (site && !['same-origin', 'none'].includes(site))) return fail(c, 403, 'cross_site', 'Requests from other websites are not allowed.')
    }
    if (password && c.req.path.startsWith('/api/') && !['/api/v1/session', '/api/v1/health'].includes(c.req.path)) {
      const bearer = /^Bearer (.+)$/.exec(c.req.header('authorization') ?? '')?.[1]
      if (!signedIn(c) && !(bearer && check(bearer))) return failures.until > Date.now() ? fail(c, 429, 'slow_down', 'Too many attempts. Try again in a minute.') : fail(c, 401, 'sign_in', 'Enter the password to open this library.')
    }
    await next()
  }
  const check = (attempt: string): boolean => {
    if (failures.until > Date.now()) return false
    const ok = !!password && timingSafeEqual(digest(attempt), digest(password))
    if (ok) failures.count = 0
    else if (++failures.count >= 10) { failures.count = 0; failures.until = Date.now() + 60_000 }
    return ok
  }
  const signIn = (c: Context, attempt: string): boolean => {
    if (!check(attempt)) return false
    const id = randomBytes(32).toString('base64url'), seconds = 30 * 86400
    for (const [k, until] of sessions) if (until < Date.now()) sessions.delete(k)
    sessions.set(id, Date.now() + seconds * 1000)
    setCookie(c, 'audre_session', id, { httpOnly: true, sameSite: 'Strict', path: '/', maxAge: seconds, secure: c.req.header('x-forwarded-proto') === 'https' })
    return true
  }
  const signOut = (c: Context) => { const s = getCookie(c, 'audre_session'); if (s) sessions.delete(s) }
  return { guard, signIn, signOut, signedIn: (c: Context) => !password || signedIn(c), required: !!password }
}

export const headers: MiddlewareHandler = async (c, next) => {
  await next()
  c.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; font-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
  c.header('X-Content-Type-Options', 'nosniff'); c.header('Referrer-Policy', 'no-referrer'); c.header('Cross-Origin-Resource-Policy', 'same-origin'); c.header('Cross-Origin-Opener-Policy', 'same-origin')
  c.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  if (c.req.path.startsWith('/api/') && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store')
}

export type Status = 400 | 401 | 402 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503
export const fail = (c: Context, status: Status, code: string, message: string) => c.json({ error: { code, message } }, status)

// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Audre is the program. AUDRE_PART_OF=tlk is for the copy that runs as TLK.ai Books: people then see that name and look
 * in the reader, in emails and when they add a passkey. The free app keeps its own name.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export type PartOf = 'tlk'
export const partOf = (v: string | undefined): PartOf | undefined => { if (!v) return undefined; if (v !== 'tlk') throw new Error('AUDRE_PART_OF can only be "tlk", or empty.'); return v }
const NAME = 'TLK.ai Books', REST = '(?! app\\b)'
export const nameIn = (s: string) => s.replace(new RegExp(`\\b([Aa])n Audre\\b${REST}`, 'g'), `$1 ${NAME}`).replace(new RegExp(`\\bAudre\\b${REST}`, 'g'), NAME)
/** The page people open, told whose it is. */
export const page = (html: string) => html.replace('<html lang="en">', '<html lang="en" data-part-of="tlk">').replace(/<title>[^<]*<\/title>/, `<title>${NAME}</title>`).replace(/(name="description" content=")[^"]*/, '$1Your own books, papers and articles, read aloud at TLK.ai.').replace(/(apple-mobile-web-app-title" content=")[^"]*/, `$1${NAME}`)
/** Files that carry the brand have a twin in this folder. */
export const FILES = new Set(['/app.webmanifest', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/icon-maskable.png'])

/** Where TLK.ai sends a person back with a pass, once it knows who they are. */
export const ENTRANCE = 'https://tlk.ai/books/open'
export interface Pass { email: string; /** What this browser made up before it left, so nobody can be signed in to someone else's account. */ state: string; id: string }
const mark = (secret: string, body: string) => createHmac('sha256', secret).update(`tlk-books-pass.${body}`).digest()
/** TLK.ai has checked this address with a code it emailed, and says so with a secret we share. A pass lasts a minute, and is for one address of ours. */
export function readPass(secret: string, pass: string, origin: string, now = Date.now()): Pass | undefined {
  const [body = '', given = ''] = pass.split('.'), right = mark(secret, body), sent = Buffer.from(given, 'base64url')
  if (sent.length !== right.length || !timingSafeEqual(sent, right)) return undefined
  let p: { email?: unknown; state?: unknown; id?: unknown; to?: unknown; until?: unknown }; try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) } catch { return undefined }
  if (typeof p.email !== 'string' || typeof p.state !== 'string' || typeof p.id !== 'string' || p.id.length < 16 || p.to !== origin || typeof p.until !== 'number' || p.until < now || p.until > now + 120_000) return undefined
  return { email: p.email.trim().toLowerCase(), state: p.state, id: p.id }
}
export const passSecret = (v: string | undefined): string | undefined => { if (!v) return undefined; if (v.length < 32) throw new Error('AUDRE_PASS_SECRET needs 32 characters or more.'); return v }

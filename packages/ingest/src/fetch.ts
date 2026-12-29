// SPDX-License-Identifier: AGPL-3.0-only
import { lookup as systemLookup, Resolver } from 'node:dns/promises'
import http from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { ImportError } from './error.ts'

const blocked = new BlockList()
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) blocked.addSubnet(net, bits, 'ipv4')

interface Found { address: string; family: number }
let find = (host: string): Promise<Found[]> => systemLookup(host, { all: true })
const refused = new BlockList()
/**
 * For a server that many people share. Names are looked up directly and given up on after a few seconds: the system's own lookup has only four places,
 * which files need too, and cannot be stopped. `never` are addresses to refuse as well, such as the server's own.
 */
export function shareLookups(never: string[] = []): void {
  for (const a of never) refused.addAddress(a, isIP(a) === 6 ? 'ipv6' : 'ipv4')
  find = async host => {
    const r = new Resolver({ timeout: 2000, tries: 2 }), [four, six] = await Promise.allSettled([r.resolve4(host), r.resolve6(host)])
    const found = [...(four.status === 'fulfilled' ? four.value : []).map(address => ({ address, family: 4 })), ...(six.status === 'fulfilled' ? six.value : []).map(address => ({ address, family: 6 }))]
    if (!found.length) throw new Error('Not found.'); return found
  }
}
/** Stops waiting when the time is up, though the lookup itself may go on. */
const lookupBy = (host: string, signal?: AbortSignal): Promise<Found[]> => new Promise((resolve, reject) => { const late = () => reject(new Error('Too slow.')); if (signal?.aborted) { late(); return } signal?.addEventListener('abort', late, { once: true }); find(host).then(resolve, reject).finally(() => signal?.removeEventListener('abort', late)) })

/** Only ordinary public addresses. IPv6 is allowed by its one global range. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family && refused.check(address, family === 6 ? 'ipv6' : 'ipv4')) return false
  if (family === 4) return !blocked.check(address, 'ipv4')
  if (family !== 6) return false
  const global = new BlockList(); global.addSubnet('2000::', 3, 'ipv6')
  const embedded = new BlockList()
  // 6to4, Teredo, documentation and other ranges that can smuggle an IPv4 address.
  embedded.addSubnet('2002::', 16, 'ipv6'); embedded.addSubnet('2001::', 23, 'ipv6'); embedded.addSubnet('2001:db8::', 32, 'ipv6')
  return global.check(address, 'ipv6') && !embedded.check(address, 'ipv6')
}

export interface Fetched { data: Uint8Array; type: string; url: string }
export interface FetchOptions { maxBytes?: number; timeoutMs?: number; allow?: (address: string) => boolean; accept?: string }

/** Public addresses, and those of one computer the person named, which may be on their own network. A redirect to any other private address is still refused. */
export async function reach(url: string): Promise<(address: string) => boolean> {
  let host = ''; try { host = new URL(url).hostname.replace(/^\[|\]$/g, '') } catch { /* refused when it is fetched */ }
  const named = new Set(isIP(host) ? [host] : host ? (await lookupBy(host).catch(() => [])).map(a => a.address) : [])
  return a => isPublicAddress(a) || named.has(a)
}

/** Every hop is resolved, checked, and connected to at the address that was checked. */
export async function fetchPublic(input: string, { maxBytes = 25e6, timeoutMs = 20_000, allow = isPublicAddress, accept = 'text/html,application/xhtml+xml,application/pdf,application/epub+zip,text/plain;q=0.9' }: FetchOptions = {}): Promise<Fetched> {
  const signal = AbortSignal.timeout(timeoutMs)
  let url: URL
  try { url = new URL(input) } catch { throw new ImportError('That is not a valid web address.') }
  for (let hop = 0; hop <= 5; hop++) {
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new ImportError('Only ordinary http and https addresses can be imported.')
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookupBy(host, signal).catch(() => { throw new ImportError('That website could not be found.') })
    if (!addresses.length || !addresses.every(a => allow(a.address))) throw new ImportError('That address points to a private network, so it was not opened.')
    const response = await request(url, addresses[0]!, signal, accept).catch((cause: unknown) => { throw new ImportError(signal.aborted ? 'That website took too long to answer.' : 'That website could not be reached.', { cause }) })
    const status = response.statusCode ?? 0
    if (status >= 300 && status < 400 && response.headers.location) { response.destroy(); url = new URL(response.headers.location, url); continue }
    if (status !== 200) { response.destroy(); throw new ImportError(`That website answered with an error (${status}).`) }
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const chunk of response) { size += chunk.length; if (size > maxBytes) throw new ImportError('That page is too large to import.'); chunks.push(chunk) }
    } catch (error) { throw error instanceof ImportError ? error : new ImportError('The download was interrupted.', { cause: error }) }
    return { data: new Uint8Array(Buffer.concat(chunks)), type: response.headers['content-type'] ?? '', url: url.href }
  }
  throw new ImportError('That address redirects too many times.')
}

export interface PostOptions { timeoutMs?: number; signal?: AbortSignal | undefined; allow?: (address: string) => boolean; /** Allow http, for tests. */ plain?: boolean; /** Read the answer, up to this size. */ maxBytes?: number }
/** Sends JSON to a public https address. The address is checked and then used for the connection. Redirects are not followed. */
export async function postPublic(input: string, body: string, headers: Record<string, string>, { timeoutMs = 10_000, signal: given, allow = isPublicAddress, plain = false, maxBytes = 0 }: PostOptions = {}): Promise<{ status: number; body: Uint8Array }> {
  const url = new URL(input), host = url.hostname.replace(/^\[|\]$/g, ''), late = AbortSignal.timeout(timeoutMs), signal = given ? AbortSignal.any([given, late]) : late
  if (!(url.protocol === 'https:' || (plain && url.protocol === 'http:')) || url.username || url.password) throw new ImportError('Only https addresses can be used.')
  const addresses = isIP(host) ? [{ address: host, family: isIP(host) }] : await lookupBy(host, signal).catch(() => { throw new ImportError('That address could not be found.') })
  if (!addresses.length || !addresses.every(a => allow(a.address))) throw new ImportError('That address points to a private network, so nothing was sent.')
  const lookup = (_h: string, options: { all?: boolean }, done: (...a: unknown[]) => void) => options.all ? done(null, [addresses[0]]) : done(null, addresses[0]!.address, addresses[0]!.family)
  try {
    const r = await new Promise<http.IncomingMessage>((resolve, reject) => { (url.protocol === 'https:' ? https : http).request(url, { method: 'POST', signal, lookup: lookup as never, agent: false, headers: { 'user-agent': 'Audre', 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'accept-encoding': 'identity', ...headers } }, resolve).on('error', reject).end(body) })
    const status = r.statusCode ?? 0, chunks: Buffer[] = []; let size = 0
    if (!maxBytes) { r.on('error', () => {}); r.destroy(); return { status, body: new Uint8Array() } }
    for await (const chunk of r) { size += chunk.length; if (size > maxBytes) { r.destroy(); throw new ImportError('The answer was too large.') } chunks.push(chunk) }
    return { status, body: new Uint8Array(Buffer.concat(chunks)) }
  } catch (cause) { throw cause instanceof ImportError ? cause : new ImportError(late.aborted ? 'It took too long to answer.' : 'It could not be reached.', { cause }) }
}

function request(url: URL, pinned: { address: string; family: number }, signal: AbortSignal, accept: string): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const lookup = (_h: string, options: { all?: boolean }, done: (...a: unknown[]) => void) => options.all ? done(null, [pinned]) : done(null, pinned.address, pinned.family)
    ;(url.protocol === 'https:' ? https : http).get(url, {
      signal, lookup: lookup as never, agent: false, headers: { 'user-agent': 'Mozilla/5.0 (compatible; AudreReader)', accept, 'accept-encoding': 'identity' },
    }, resolve).on('error', reject)
  })
}

// SPDX-License-Identifier: AGPL-3.0-only
/** Lists of things to read: RSS and Atom from websites, and OPDS catalogs from book servers such as Calibre. */
import { ImportError } from './error.ts'
import { fetchPublic, reach, type FetchOptions } from './fetch.ts'
import { apart } from './run.ts'
import { all, parseXml, type Xml } from './xml.ts'

export interface FeedEntry { title: string; author: string; summary: string; published: string | null; url: string; /** `catalog` leads to another list. `other` is a format Audre cannot open. */ kind: 'page' | 'book' | 'catalog' | 'other' }
export interface Feed { title: string; url: string; entries: FeedEntry[]; next: string | null }
const MOST = 300, BOOKS = ['application/epub+zip', 'application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/html', 'text/plain'], CATALOG = /profile=opds-catalog|application\/opds\+json/i, GET = /opds-spec\.org\/acquisition(\/open-access)?$/

/** Only the start of a field is looked at, and no pattern here may cross a `<`: feeds come from strangers, and a careless pattern can keep the reader busy for minutes. */
const plain = (s: string | undefined, most: number) => { const t = (s ?? '').slice(0, 8000).replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^<>]*>/g, ' ').replace(/&(amp|lt|gt|quot|apos|nbsp|#(\d+)|#x([\da-f]+));/gi, (_, name: string, d?: string, h?: string) => { const n = d ? Number(d) : h ? parseInt(h, 16) : 0; return n ? n <= 0x10ffff ? String.fromCodePoint(n) : '' : ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[name.toLowerCase()] ?? '' }).replace(/\s+/g, ' ').trim(); return t.length > most ? `${t.slice(0, most).replace(/\s+\S*$/, '')}…` : t }
const address = (href: string | undefined, base: string) => { if (href && href.length > 4000) return undefined; try { const u = new URL(href ?? '', base); return href && /^https?:$/.test(u.protocol) && !u.username ? u.href : undefined } catch { return undefined } }
const date = (s: string | undefined) => { const t = Date.parse(s ?? ''); return Number.isNaN(t) ? null : new Date(t).toISOString() }
/** Direct children only, and the unprefixed one first, because feeds also carry media:title and source titles. */
const kid = (n: Xml, ...names: string[]) => { const found = n.children.filter(c => names.includes(c.name)); return (found.find(c => !c.prefix) ?? found[0])?.text }
interface Link { href: string; type: string; rel: string }

function entry(title: string, author: string, summary: string, published: string | null, links: Link[], catalog: boolean): FeedEntry | undefined {
  const files = links.filter(l => GET.test(l.rel)), book = BOOKS.map(t => files.find(l => l.type.startsWith(t))).find(Boolean), offered = links.find(l => l.rel.includes('opds-spec.org/acquisition'))
  const inside = links.find(l => CATALOG.test(l.type) && !/\b(self|related|alternate)\b/.test(l.rel) || (catalog && l.rel === 'subsection')), page = links.find(l => l.rel === 'alternate' || !l.rel) ?? links.find(l => /html/.test(l.type))
  const [link, kind] = book ? [book, 'book' as const] : offered ? [offered, 'other' as const] : inside ? [inside, 'catalog' as const] : page && !catalog ? [page, 'page' as const] : []
  return link && kind ? { title: title || 'Untitled', author, summary, published, url: link.href, kind } : undefined
}

export function parseFeed(text: string, base: string): Feed {
  const some = (list: (FeedEntry | undefined)[]) => list.filter(e => !!e).slice(0, MOST)
  if (/^\s*\{/.test(text)) return parseOpds2(text, base)
  const root = parseXml(text), top = root.children[0], feed = top?.name === 'feed' ? top : undefined, channel = top?.name === 'rss' || top?.name === 'rdf' ? all(top, 'channel')[0] : undefined
  const linksOf = (n: Xml): Link[] => n.children.filter(c => c.name === 'link').flatMap(c => { const href = address(c.attrs['href'], base); return href ? [{ href, type: c.attrs['type'] ?? '', rel: c.attrs['rel'] ?? '' }] : [] })
  if (feed) {
    const entries = feed.children.filter(c => c.name === 'entry'), links = linksOf(feed), catalog = entries.some(e => linksOf(e).some(l => l.rel.includes('opds-spec.org') || CATALOG.test(l.type))) || links.some(l => CATALOG.test(l.type))
    return { title: plain(kid(feed, 'title'), 200), url: base, next: links.find(l => l.rel === 'next')?.href ?? null, entries: some(entries.slice(0, MOST).map(e => entry(plain(kid(e, 'title'), 300), e.children.filter(c => c.name === 'author').map(a => plain(kid(a, 'name'), 100)).filter(Boolean).join(', '), plain(kid(e, 'summary') ?? kid(e, 'content'), 280), date(kid(e, 'published', 'issued') ?? kid(e, 'updated')), linksOf(e), catalog))) }
  }
  if (channel) return { title: plain(kid(channel, 'title'), 200), url: base, next: null, entries: some(all(top!, 'item').slice(0, MOST).map(i => {
    const link = address(i.children.find(c => c.name === 'link' && c.text.trim())?.text.trim(), base) ?? address(i.children.find(c => c.name === 'guid' && c.attrs['ispermalink'] !== 'false')?.text.trim(), base)
    return link ? { title: plain(kid(i, 'title'), 300) || 'Untitled', author: plain(kid(i, 'creator', 'author'), 100), summary: plain(kid(i, 'description', 'encoded'), 280), published: date(kid(i, 'pubdate', 'date')), url: link, kind: 'page' as const } : undefined
  })) }
  throw new ImportError('There is no feed or catalog at that address.')
}

function parseOpds2(text: string, base: string): Feed {
  let feed: any; try { feed = JSON.parse(text) } catch { /* handled below */ }
  const list = (v: unknown): any[] => Array.isArray(v) ? v : v ? [v] : [], word = (v: any): string => typeof v === 'string' ? v : v && typeof v === 'object' ? String(v.name ?? Object.values(v)[0] ?? '') : ''
  if (!feed?.metadata || !(feed.publications || feed.navigation || feed.groups)) throw new ImportError('There is no feed or catalog at that address.')
  const links = (v: unknown): Link[] => list(v).flatMap(l => { const href = address(typeof l?.href === 'string' && l.href.length <= 4000 ? l.href.replace(/\{[^{}]*\}/g, '') : undefined, base); return href ? [{ href, type: String(l.type ?? ''), rel: list(l.rel).join(' ') }] : [] })
  const parts = [feed, ...list(feed.groups)], entries = [...parts.flatMap(p => list(p.navigation)).flatMap((n): FeedEntry[] => { const href = links(n)[0]?.href; return href ? [{ title: plain(word(n.title), 300) || 'Untitled', author: '', summary: '', published: null, url: href, kind: 'catalog' }] : [] }),
    ...parts.flatMap(p => list(p.publications)).slice(0, MOST).flatMap(p => entry(plain(word(p.metadata?.title), 300), list(p.metadata?.author).map(a => plain(word(a), 100)).filter(Boolean).join(', '), plain(word(p.metadata?.description), 280), date(p.metadata?.published), links(p.links), true) ?? [])]
  return { title: plain(word(feed.metadata.title), 200), url: base, next: links(feed.links).find(l => l.rel === 'next')?.href ?? null, entries: entries.slice(0, MOST) }
}

/** An HTML page, after any comments. Walked by hand, because the pattern for this can take forever on a page made of comments. */
function isPage(text: string) { let at = 0; for (;;) { while (/\s/.test(text[at] ?? '')) at++; if (!text.startsWith('<!--', at)) return /^(<!doctype html|<html)/i.test(text.slice(at, at + 20)); const end = text.indexOf('-->', at + 4); if (end < 0) return false; at = end + 3 } }

const ACCEPT = 'application/opds+json, application/atom+xml, application/rss+xml, application/xml;q=0.9, text/xml;q=0.9, text/html;q=0.8'
/** Reads a feed. An ordinary page may be given too, if it says where its feed is. With `lan`, the named computer may be on this network. */
export async function readFeed(url: string, { lan = false, ...options }: FetchOptions & { lan?: boolean } = {}): Promise<Feed> {
  // Settled once, for the address the person gave. What a page names is the page's choice, not theirs.
  const allowed = lan ? { allow: await reach(url) } : {}
  const open = async (u: string) => { const r = await fetchPublic(u, { maxBytes: 8e6, accept: ACCEPT, ...options, ...allowed }); return { ...r, text: new TextDecoder(/charset="?([\w-]+)/i.exec(r.type)?.[1]?.toLowerCase().replace(/^(?!utf-8$|iso-8859-1$|windows-1252$|utf-16).*/, 'utf-8') ?? 'utf-8').decode(r.data) } }
  let page = await open(url)
  if (isPage(page.text)) {
    const tags = [...page.text.slice(0, 500_000).matchAll(/<link\b[^<>]{0,2000}>/gi)].map(m => m[0]), named = (t: string, a: string) => new RegExp(`\\b${a}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(t)?.slice(1).find(Boolean)
    const href = address(named(tags.find(t => /alternate/i.test(named(t, 'rel') ?? '') && /(rss|atom)\+xml|opds/i.test(named(t, 'type') ?? '')) ?? '', 'href')?.replaceAll('&amp;', '&'), page.url)
    if (!href) throw new ImportError('That page does not name a feed. Look for a link called RSS or Atom.')
    page = await open(href)
  }
  return apart<Feed>({ feed: page.text, base: page.url }, 'feed', { timeoutMs: 20_000, megabytes: 400 })
}

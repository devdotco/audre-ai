// SPDX-License-Identifier: AGPL-3.0-only
/** Articles for the blog: the ones in this repository, and the ones people write in Payload, our content system. */
import sanitize from 'sanitize-html'
import { anchor, posts, type Page } from './content.ts'
import { SITE } from './site.ts'

const BASE = (process.env.AUDRE_PAYLOAD_URL ?? 'https://payload.dev.co').replace(/\/$/, '')
/** Our number in Payload. It is here, and not only in a setting, because a build without the setting would publish an empty blog. */
const TENANT = process.env.AUDRE_PAYLOAD_TENANT ?? SITE.payloadTenant
const REFRESH = 300
export interface Picture { src: string; alt: string; width: number; height: number }
export interface Post extends Page { html?: string; image?: Picture; author?: { name: string; job: string; about: string }; updated?: string; listed: boolean }
interface Remote {
  title: string; slug: string; fullPath?: string | null; excerpt?: string | null; bodyHtml?: string | null; publishedAt?: string | null; updatedAt?: string | null; excludeFromSitemap?: boolean | null
  featuredImage?: { alt?: string | null; url?: string | null; width?: number | null; height?: number | null } | null; authors?: { name?: string; jobTitle?: string | null; biography?: string | null }[] | null
  seo?: { metaTitle?: string | null; metaDescription?: string | null; robotsIndex?: boolean | null } | null
}

/** Pictures come through our own address, so a visitor's browser never contacts another one. */
export const media = (url: string | null | undefined): string | undefined => { const name = /^(?:https?:\/\/[^/]+)?\/api\/media\/file\/([^/?#]+)/.exec(url ?? '')?.[1]; return name && (url!.startsWith('/') || url!.startsWith(`${BASE}/`)) && picture(name) ? `/blog/media/${name}` : undefined }
export const picture = (name: string) => /^[\w.-]+\.(png|jpe?g|webp|avif|gif)$/i.test(name) && !name.includes('..')
export const fetchPicture = (name: string) => fetch(`${BASE}/api/media/file/${name}?prefix=media`, { headers: AGENT, cache: 'no-store', signal: AbortSignal.timeout(15_000) })

const AGENT = { 'user-agent': 'Mozilla/5.0 (compatible; audre.ai website)' }
async function ask(query: Record<string, string>): Promise<Remote[]> {
  if (!TENANT) return []
  const found: Remote[] = []
  for (let page = 1; ; page++) {
    const q = new URLSearchParams({ 'where[tenant][equals]': String(TENANT), 'where[_status][equals]': 'published', depth: '1', limit: '50', sort: '-publishedAt', ...query, page: String(page) })
    const r = await fetch(`${BASE}/api/posts?${q}`, { headers: AGENT, next: { revalidate: REFRESH }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`Payload answered ${r.status}.`)
    const { docs, hasNextPage } = await r.json() as { docs: Remote[]; hasNextPage: boolean }; found.push(...docs); if (!hasNextPage) return found
  }
}
/** While building, a content system that is down must not stop the site. Later, failing keeps the last good page. */
const careful = async <T,>(work: Promise<T>, or: T) => process.env.NEXT_PHASE === 'phase-production-build' ? work.catch(e => { console.warn(`Articles left out of this build: ${(e as Error).message}`); return or }) : work

const SVG = ['svg', 'g', 'defs', 'title', 'desc', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'marker', 'pattern', 'mask', 'clippath', 'lineargradient', 'radialgradient', 'stop']
const DRAWING = ['id', 'viewbox', 'preserveaspectratio', 'width', 'height', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'd', 'points', 'transform', 'offset', 'gradientunits', 'gradienttransform', 'patternunits', 'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'opacity', 'stop-color', 'stop-opacity', 'font-size', 'font-family', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline', 'dx', 'dy', 'clip-path', 'mask', 'marker-end', 'marker-start', 'role', 'aria-label', 'aria-hidden']
/** Many sites share the content system, so its text is treated like any stranger's. Our own styles apply, not the article's. */
export function clean(html: string): string {
  let tables = 0, charts = 0
  const safe = sanitize(html, {
    allowedTags: ['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'b', 'em', 'i', 'a', 'blockquote', 'code', 'pre', 'br', 'hr', 'sup', 'sub', 'table', 'caption', 'thead', 'tbody', 'tr', 'th', 'td', 'figure', 'figcaption', 'img', 'dl', 'dt', 'dd', ...SVG],
    allowedAttributes: { a: ['href', 'target', 'rel'], img: ['src', 'alt', 'width', 'height', 'loading'], th: ['scope', 'colspan', 'rowspan'], td: ['colspan', 'rowspan'], ...Object.fromEntries(SVG.map(t => [t, DRAWING])) },
    nonTextTags: ['style', 'script', 'textarea', 'option', 'noscript', 'iframe'], allowedSchemes: ['https', 'mailto'], allowProtocolRelative: false,
    transformTags: {
      h1: 'h2',
      // Charts are written with a height of "auto", which browsers report as a mistake.
      svg: (tagName, { height, ...attribs }) => ({ tagName, attribs: { ...attribs, ...(/^[\d.]+(px|%)?$/.test(height ?? '') ? { height: height! } : {}) } }),
      a: (tagName, { href = '' }) => { const own = href.replace(/^https?:\/\/(www\.)?audre\.ai(?=\/|$)/, '') || '/'; return { tagName, attribs: { href: own, ...(/^https:\/\/github\.com\//.test(own) ? { target: '_blank', rel: 'noopener' } : {}) } } },
      img: (tagName, { src, alt = '', width, height }) => ({ tagName, attribs: { src: media(src) ?? '', alt, ...(width ? { width } : {}), ...(height ? { height } : {}), loading: 'lazy' } }),
    }, exclusiveFilter: f => f.tag === 'img' && !f.attribs.src,
  })
  return safe.replace(/<h2>(.*?)<\/h2>/gs, (_, t: string) => `<h2 id="${anchor(t)}">${t}</h2>`)
    .replace(/(<a [^>]*target="_blank"[^>]*>)(.*?)<\/a>/gs, '$1$2<span class="unseen"> (opens in a new tab)</span></a>')
    .replace(/<table>/g, () => `<div class="table" tabindex="0" role="region" aria-label="Table ${++tables}"><table>`).replace(/<\/table>/g, '</table></div>')
    .replace(/<svg/g, () => `<div class="chart" tabindex="0" role="region" aria-label="Chart ${++charts}"><svg`).replace(/<\/svg>/g, '</svg></div>')
}
export const outline = (html: string) => [...html.matchAll(/<h2 id="([^"]+)">(.*?)<\/h2>/gs)].map(m => ({ id: m[1]!, text: m[2]!.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"') }))

function post(r: Remote): Post | undefined {
  const slug = r.fullPath?.split('/').filter(Boolean).at(-1) ?? r.slug; if (!/^[a-z0-9-]{1,200}$/.test(slug) || !r.title) return undefined
  const i = r.featuredImage, src = media(i?.url), a = r.authors?.[0], text = r.excerpt || r.seo?.metaDescription || ''
  return { slug, title: r.seo?.metaTitle || r.title, heading: r.title, description: r.seo?.metaDescription || text, group: 'blog', body: '', listed: !r.excludeFromSitemap && r.seo?.robotsIndex !== false,
    ...(r.publishedAt ? { date: r.publishedAt.slice(0, 10) } : {}), ...(r.updatedAt ? { updated: r.updatedAt } : {}), ...(r.bodyHtml ? { html: clean(r.bodyHtml) } : {}),
    ...(src ? { image: { src, alt: i!.alt ?? '', width: i!.width ?? 1600, height: i!.height ?? 840 } } : {}), ...(a?.name ? { author: { name: a.name, job: a.jobTitle ?? '', about: a.biography ?? '' } } : {}) }
}
const ours = (): Post[] => posts().map(p => ({ ...p, listed: true }))
export async function allPosts(): Promise<Post[]> {
  const fields = Object.fromEntries(['title', 'slug', 'fullPath', 'excerpt', 'featuredImage', 'publishedAt', 'updatedAt', 'excludeFromSitemap', 'seo'].map(f => [`select[${f}]`, 'true'])), own = ours()
  const remote = (await careful(ask(fields), [])).flatMap(r => post(r) ?? []).filter(p => !own.some(o => o.slug === p.slug))
  return [...own, ...remote].sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''))
}
export async function findPost(slug: string): Promise<Post | undefined> {
  if (!/^[a-z0-9-]{1,200}$/.test(slug)) return undefined
  // Only addresses from the list are looked up, so made-up ones cost nothing.
  const all = await allPosts(); if (!all.some(p => p.slug === slug)) return undefined
  return ours().find(p => p.slug === slug) ?? (await careful(ask({ 'where[or][0][fullPath][equals]': `/blog/${slug}`, 'where[or][1][slug][equals]': slug }), [])).flatMap(r => post(r) ?? []).find(p => p.slug === slug)
}

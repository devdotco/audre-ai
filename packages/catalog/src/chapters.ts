// SPDX-License-Identifier: AGPL-3.0-only
/** Turns an edition into chapters for a web page. Only a short list of tags survives, whatever the book contains. */
import { all, parseXml, type Xml } from '../../ingest/src/xml.ts'
import type { Edition } from './standard-ebooks.ts'

export interface Chapter { slug: string; title: string; /** The part of the book it opens. */ part?: string; /** Comes before the story, such as a dedication. */ front?: true; html: string }
const KEEP = new Set(['p', 'em', 'i', 'b', 'strong', 'cite', 'q', 'abbr', 'sub', 'sup', 'small', 'br', 'hr', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'thead', 'tbody', 'tr', 'td', 'th', 'figure', 'figcaption', 'section', 'div', 'span', 'a', 'img', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']), DROP = new Set(['script', 'style', 'head', 'iframe', 'object', 'svg', 'math', 'title'])
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const ABOUT = /^(titlepage|halftitlepage|imprint|colophon|uncopyright|loi)$/, ROMAN = /^[IVXLC]+$/

interface Page { html: string; words: string; levels: Set<number>; front: boolean }
/** `link` turns an address in the book into one on the site, or drops it. */
function clean(source: string, link: (href: string) => string | undefined, picture: (src: string) => string | undefined): Page {
  let words = '', titled = false; const levels = new Set<number>()
  const inside = (n: Xml): string => n.parts.map(p => { if (typeof p !== 'string') return show(p); words += p; return escape(p) }).join('')
  const show = (n: Xml): string => {
    const a = n.attrs, heading = /^h[1-6]$/.test(n.name); if (DROP.has(n.name)) return ''
    // The page already carries the title, so the first heading is left out.
    if (!titled && !words.trim() && (n.name === 'hgroup' || heading)) { titled = true; return '' }
    if (!KEEP.has(n.name)) return inside(n)
    const id = a['id'] && /^[\w:.-]+$/.test(a['id']) ? ` id="${a['id']}"` : ''
    if (n.name === 'a') { const to = a['href'] && link(a['href']); return to ? `<a${id} href="${escape(to)}">${inside(n)}</a>` : `<span${id}>${inside(n)}</span>` }
    if (n.name === 'img') { const src = a['src'] && picture(a['src']); return src ? `<img${id} src="${escape(src)}" alt="${escape(a['alt'] ?? '')}" loading="lazy">` : '' }
    if (n.name === 'br' || n.name === 'hr') return `<${n.name}>`
    if (heading) levels.add(+n.name[1]!)
    const type = a['epub:type'] ?? '', look = /signature/.test(type) ? ' class="signature"' : /z3998:(verse|poem|song)/.test(type) ? ' class="verse"' : '', lang = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(a['xml:lang'] ?? '') ? ` lang="${a['xml:lang']}"` : '', span = n.name === 'td' && /^\d+$/.test(a['colspan'] ?? '') ? ` colspan="${a['colspan']}"` : ''
    const name = n.name === 'section' ? 'div' : n.name; return `<${name}${id}${lang}${look}${span}>${inside(n)}</${name}>`
  }
  const body = all(parseXml(source), 'body')[0], html = body ? inside(body) : ''
  return { html: html.replace(/\n\s+/g, '\n').trim(), words: words.replace(/\s+/g, ' ').trim(), levels, front: /frontmatter/.test(body?.attrs['epub:type'] ?? '') }
}

export function chaptersOf(e: Edition, id: string): { chapters: Chapter[]; pictures: Map<string, Uint8Array> } {
  const read = (path: string) => new TextDecoder().decode(e.files.get(path)), opf = parseXml(read('src/epub/content.opf')), items = new Map(all(opf, 'item').map(i => [i.attrs['id'], i.attrs['href'] ?? '']))
  const order = all(opf, 'itemref').map(r => items.get(r.attrs['idref']) ?? '').map(h => /^text\/([\w-]+)\.xhtml$/.exec(h)?.[1]).filter(n => n !== undefined).filter(n => !ABOUT.test(n)), known = new Set(order)
  const titles = new Map<string, string>()
  for (const a of all(parseXml(read('src/epub/toc.xhtml')), 'a')) { const file = /^text\/([\w-]+)\.xhtml/.exec(a.attrs['href'] ?? '')?.[1], title = a.text.replace(/\s+/g, ' ').trim(); if (file && title && !titles.has(file)) titles.set(file, title) }
  const pictures = new Map<string, Uint8Array>(), chapters: Chapter[] = []; let part: string | undefined
  for (const slug of order) {
    const page = clean(read(`src/epub/text/${slug}.xhtml`),
      href => { if (/^https?:\/\//.test(href)) return href; const m = /^(?:([\w-]+)\.xhtml)?(#[\w:.-]+)?$/.exec(href); return m && (!m[1] || known.has(m[1])) && (m[1] || m[2]) ? `${m[1] ? `/books/${id}/${m[1]}` : ''}${m[2] ?? ''}` : undefined },
      src => {
        const name = /^\.\.\/images\/([\w-]+\.(?:svg|png|jpg))$/.exec(src)?.[1], data = name ? e.files.get(`src/epub/images/${name}`) : undefined; if (!name || !data) return undefined
        // A drawing can hold a program, and would run on our address when opened by itself.
        if (name.endsWith('.svg') && /<script|<foreignObject|\son\w+\s*=|javascript:|<!ENTITY/i.test(new TextDecoder().decode(data))) throw new Error(`${name} in ${e.title} is not a plain drawing.`)
        pictures.set(name, data); return `/library/${id}/${name}`
      })
    const listed = titles.get(slug) ?? slug, title = ROMAN.test(listed.split(':')[0]!) && !/^(book|part|act|letter)/.test(slug) ? `Chapter ${listed}` : listed
    if (!page.words && !page.html.includes('<img')) { part = title; continue }
    // Headings below the title count on from it, without gaps.
    const levels = [...page.levels].sort(), html = page.html.replace(/<(\/?)h([1-6])\b/g, (_, end: string, n: string) => `<${end}h${Math.min(6, levels.indexOf(+n) + 2)}`)
    chapters.push({ slug, title, ...(part ? { part } : {}), ...(page.front ? { front: true as const } : {}), html }); part = undefined
  }
  if (!chapters.length) throw new Error(`${e.title} has no chapters.`)
  return { chapters, pictures }
}

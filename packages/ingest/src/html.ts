// SPDX-License-Identifier: AGPL-3.0-only
import { parse, type DefaultTreeAdapterTypes as T } from 'parse5'
import { power, type BlockKind, type RawBlock, type RawSection } from '@audre/document-format'
import { isChapter, isProse, plainBlocks } from './plain.ts'

const BLOCKS = new Set('address article aside blockquote body center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section summary table tr td th caption ul'.split(' '))
const SKIP = new Set('head script style noscript template iframe object embed svg button input select textarea audio video canvas rt rp rtc del'.split(' '))

/** How EPUBs and web pages mark footnotes and endnotes, one or a list of them. */
const NOTE = /(?:^|[\s-])(?:footnotes?|endnotes?|rearnotes?)(?:\s|$)/
/** How Word files name them, once turned into HTML. */
const WORD_NOTE = /^(?:foot|end)note-\d+$/

/** The numbers of the printed pages, which many books keep in the middle of a sentence. */
const PAGE = /(?:^|[\s_-])(?:page|pg)[_-]?(?:num(?:ber)?|no|break)s?(?:$|[\s_-])|(?:^|\s)pagebreak(?:\s|$)/i, PAGE_NUMBER = /^[[({]*\s*(?:p(?:g|age)?\.?\s*)?(?:\d{1,4}|[ivxlc]{1,7})?\s*[\])}]*$/i
const isPage = (el: T.Element) => PAGE.test(`${attr(el, 'epub:type') ?? ''} ${attr(el, 'role') ?? ''} ${attr(el, 'class') ?? ''}`) && PAGE_NUMBER.test(opening(el))

export interface HtmlContent { blocks: RawBlock[]; anchors: Map<string, number>; title?: string }
type Node = T.ChildNode | T.Document
const attr = (el: T.Element, name: string) => el.attrs.find(a => a.name === name)?.value
const children = (n: Node): T.ChildNode[] => 'childNodes' in n ? n.childNodes : []

/**
 * Turns HTML into plain blocks. No markup survives, so nothing from a book
 * can run in the reader. `asset` maps an image source to a stored name.
 * `numbers` is false when the numbers of lists cannot be known.
 */
export function htmlToBlocks(html: string, asset: (src: string) => string | undefined = () => undefined, numbers = true): HtmlContent {
  const blocks: RawBlock[] = [], anchors = new Map<string, number>()
  let buffer = '', title: string | undefined
  let context: { kind: BlockKind; level?: number } = { kind: 'paragraph' }; const marks = new Map<Node, string>()
  // The number of a list item, and a first letter that is a picture, wait for the words they belong to.
  let number = '', letter: { alt: string; name: string | undefined } | undefined
  const flush = () => {
    const text = context.kind === 'code' ? buffer.replace(/^\n+|\s+$/g, '') : buffer.replace(/[^\S\u00A0\n]+/g, ' ').replace(/ ?\n ?/g, '\n').trim()
    buffer = ''
    if (letter) { if (letter.name) blocks.push({ kind: 'image', text: letter.alt, asset: letter.name }); letter = undefined }
    // An empty line made with two line breaks divides paragraphs.
    for (const part of context.kind === 'code' ? [text] : /^(?:paragraph|quote|note)$/.test(context.kind) ? text.split(/\n{2,}/) : [text.replace(/\n+/g, '\n')]) if (part) {
      // The number of a footnote can be a line of its own.
      if (context.kind === 'note' && !number && /^\[?\d{1,3}[\].]*$/.test(part)) { number = part; continue }
      const own = number && /^(?:listItem|heading|note)$/.test(context.kind) ? `${number} ` : ''; if (own) number = ''
      // Contracts often have whole clauses in the style of a heading.
      const clause = context.kind === 'heading' && part.length > LONGEST_HEADING
      blocks.push({ kind: clause ? 'paragraph' : context.kind, text: own + part, ...(context.level && !clause ? { level: context.level } : {}) })
    }
  }
  const inside = (next: typeof context, node: Node) => {
    flush(); const saved = context; context = next
    children(node).forEach(visit); flush(); context = saved
  }
  const visit = (node: Node): void => {
    if (node.nodeName === '#text') {
      let value = (node as T.TextNode).value; if (context.kind !== 'code') value = value.replace(/[^\S\u00A0]+/g, ' ')
      if (letter && value.trim()) { if (/^\s?\p{L}/u.test(value)) { buffer += letter.alt; letter = undefined; if (!/^[AIO]$/.test(buffer.trim())) value = value.trimStart() } else { const kept = letter; letter = undefined; flush(); if (kept.name) blocks.push({ kind: 'image', text: kept.alt, asset: kept.name }) } }
      buffer += value; return
    }
    if (!('tagName' in node)) { children(node).forEach(visit); return }
    const tag = node.tagName
    if (tag === 'head') { title = findTitle(node); return }
    const id = attr(node, 'id') ?? (tag === 'a' ? attr(node, 'name') : undefined)
    if (id) { if (BLOCKS.has(tag)) flush(); if (!anchors.has(id)) anchors.set(id, blocks.length) }
    if (tag === 'pre' || isPage(node)) for (const i of idsIn(node)) if (!anchors.has(i)) anchors.set(i, blocks.length)
    if (isPage(node)) return
    if (SKIP.has(tag) || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true') return
    if (tag === 'math') { const text = mathText(node); if (attr(node, 'display') !== 'block') buffer += text; else if (text) { flush(); blocks.push({ kind: 'formula', text }) } return }
    if (tag === 'br') { buffer += '\n'; return }
    // A link to the heading itself.
    if (tag === 'a' && /^[¶#§🔗\s]+$/u.test(opening(node))) return
    if (tag === 'q') { const own = /^["“”‘'«»„「『]/.test(opening(node).trim()); buffer += own ? '' : '“'; children(node).forEach(visit); buffer += own ? '' : '”'; return }
    if (tag === 'img') {
      const name = asset(attr(node, 'src') ?? ''), alt = attr(node, 'alt')?.trim() ?? ''
      if (/^["“‘]?\p{Lu}$/u.test(alt) && context.kind === 'paragraph' && !buffer.trim()) { flush(); letter = { alt, name }; return }
      if (name) { flush(); blocks.push({ kind: 'image', text: attr(node, 'alt') ?? '', asset: name }) }
      return
    }
    if (/^h[1-6]$/.test(tag)) return inside({ kind: 'heading', level: +tag[1]! }, node)
    if (NOTE.test(attr(node, 'epub:type') ?? '') || NOTE.test(attr(node, 'role') ?? '') || (tag === 'li' && WORD_NOTE.test(id ?? ''))) { flush(); const outer = number; number = ''; inside({ kind: 'note' }, node); number = outer; return }
    // Paragraphs and lists inside a note are still the note.
    if (context.kind === 'note' && (tag === 'li' || tag === 'blockquote')) return inside(context, node)
    if (tag === 'ol' && numbers && context.kind !== 'note') for (const [li, n] of numbersOf(node)) marks.set(li, n)
    if (tag === 'li') { flush(); const outer = number; number = marks.get(node) ?? ''; inside({ kind: 'listItem' }, node); number = outer; return }
    if (tag === 'blockquote') return inside({ kind: 'quote' }, node)
    if (tag === 'pre') {
      const typed = lineText(node); if (find(node, 'code').length || CODE.test(attr(node, 'class') ?? '') || !isProse(typed)) return inside({ kind: 'code' }, node)
      flush(); blocks.push(...plainBlocks(typed, false).map(b => b.kind === 'paragraph' && context.kind === 'quote' ? { ...b, kind: 'quote' as const } : b)); return
    }
    if (tag === 'table') {
      const table = readTable(node); if (!table) return inside(context, node)
      flush(); for (const c of find(node, 'caption')) inside({ kind: 'paragraph' }, c)
      if (table.text) blocks.push({ kind: 'table', ...table })
      return
    }
    // Footnote markers become "[3]" so the citation setting can skip them.
    if (tag === 'sup' || /noteref/.test(attr(node, 'epub:type') ?? '')) {
      const mark = textOf(node)
      if (/^\[?\d{1,3}\]?$/.test(mark) && (find(node, 'a').length || tag === 'a' || node.parentNode?.nodeName === 'a')) { buffer += `[${mark.replace(/\D/g, '')}]`; return }
      if (tag === 'sup' && /^[-−–]?\d{1,3}$/.test(mark) && /[\p{L}\p{N})\]]$/u.test(buffer)) { buffer += power(mark); return }
    }
    if (BLOCKS.has(tag)) return inside(context, node)
    children(node).forEach(visit)
  }
  visit(parse(html))
  flush()
  return { blocks, anchors, ...(title ? { title } : {}) }
}

const LONGEST_HEADING = 200, CODE = /code|highlight|source|program|listing|screen|lang/i
const lineText = (node: Node): string => node.nodeName === '#text' ? (node as T.TextNode).value : node.nodeName === 'br' ? '\n' : 'tagName' in node && (SKIP.has(node.tagName) || isPage(node)) ? '' : children(node).map(lineText).join('')
const idsIn = (node: Node): string[] => children(node).flatMap(c => 'tagName' in c ? [...[attr(c, 'id'), c.tagName === 'a' ? attr(c, 'name') : undefined].filter(i => i !== undefined), ...idsIn(c)] : [])
/** The first words of an element, without going through all of it. */
function opening(node: Node): string { let out = ''; const go = (n: Node): boolean => { if (n.nodeName === '#text') out += (n as T.TextNode).value.trimStart(); return out.length > 12 || children(n).some(go) }; go(node); return out }
const LETTERS = (n: number): string => n > 26 ? LETTERS(Math.floor((n - 1) / 26)) + LETTERS((n - 1) % 26 + 1) : String.fromCharCode(96 + n)
const ROMAN = (n: number) => ([[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const).reduce((out, [v, s]) => { while (n >= v) { out += s; n -= v } return out }, '')
const solid = (n: Node) => children(n).filter(c => c.nodeName !== '#text' || (c as T.TextNode).value.trim())
const STYLES: Record<string, (n: number) => string> = { a: LETTERS, A: n => LETTERS(n).toUpperCase(), i: ROMAN, I: n => ROMAN(n).toUpperCase() }
/** The number before each item, as the page would show it. None for lists that hide it or write their own, or that only hold links, such as a table of contents. */
function numbersOf(list: T.Element): [Node, string][] {
  const items = children(list).filter((c): c is T.Element => c.nodeName === 'li'), hidden = `${attr(list, 'style') ?? ''} ${attr(list, 'class') ?? ''}`
  if (!items.length || /list-style(?:-type)?\s*:\s*none|(?:^|[\s_-])(?:none|toc|simple|plain|unstyled|no-?(?:mark|number|bullet|style)s?|(?:foot|end)?notes?|references|bibliography)(?:$|[\s_-])/i.test(hidden)) return []
  if (items.some(li => /^[[(]?(?:\d{1,4}|[ivxlc]{1,6}|[a-z])[.)\]:]/i.test(opening(li)))) return []
  if (items.every(li => { let c = solid(li); if (c.length === 1 && /^(?:p|span|div)$/.test(c[0]!.nodeName)) c = solid(c[0]!); return c[0]?.nodeName === 'a' && c.every(x => /^(?:a|ol|ul)$/.test(x.nodeName)) })) return []
  const type = attr(list, 'type') ?? '1', down = attr(list, 'reversed') !== undefined, whole = (s: string | undefined) => s && /^-?\d{1,6}$/.test(s.trim()) ? +s : undefined
  let n = whole(attr(list, 'start')) ?? (down ? items.length : 1)
  return items.map(li => { n = whole(attr(li, 'value')) ?? n; const at = n; n += down ? -1 : 1; const said = at > 0 && at < 4000 ? STYLES[type]?.(at) : undefined; return [li, `${said ?? at}.`] })
}

function find(node: Node, tag: string): T.Element[] {
  return children(node).flatMap(c => [...('tagName' in c && c.tagName === tag ? [c] : []), ...find(c, tag)])
}
/** A row for each line, with every cell under its own column. Undefined when the table only arranges ordinary text: one column, pictures, a table inside, or the lines of a play. */
function readTable(table: T.Element): { text: string; header?: boolean } | undefined {
  const own = find(table, 'tr'), isCell = (c: Node): c is T.Element => 'tagName' in c && /^t[dh]$/.test(c.tagName), heads = find(table, 'th').length > 0
  if (/^(?:presentation|none)$/.test(attr(table, 'role') ?? '') || /drama/.test(attr(table, 'epub:type') ?? '') || find(table, 'table').length || (!heads && find(table, 'img').length)) return
  const busy: number[] = [], rows: { line: string[]; names: boolean }[] = []
  for (const row of own) {
    const line: string[] = [], here = row.childNodes.filter(isCell); let at = 0
    // A cell can be as wide or as tall as several. Its words are given once, and the other places stay empty.
    const place = () => { while ((busy[at] ?? 0) > 0) { busy[at]!--; line[at++] = '' } }
    for (const c of here) { place(); const wide = span(c, 'colspan'), tall = span(c, 'rowspan'); for (let i = 0; i < wide && at < MOST_COLUMNS; i++) { line[at] = i ? '' : textOf(c).replaceAll('|', '¦'); busy[at++] = tall - 1 } }
    place(); rows.push({ line, names: here.length > 0 && (row.parentNode?.nodeName === 'thead' || here.every(c => c.tagName === 'th' || !textOf(c))) })
  }
  const full = rows.filter(r => r.line.some(Boolean)); if (full.every(r => r.line.filter(Boolean).length <= 1)) return
  // Prose set in columns, such as a dialogue without a mark that says so.
  const longest = full.map(r => r.line.reduce((a, b) => b.length > a.length ? b : a, ''))
  if (!heads && longest.reduce((n, l) => n + l.length, 0) / full.length > 80 && longest.filter(l => /[.!?…]["”’')\]]*$/.test(l)).length > full.length * 0.7) return
  return { text: full.map(r => r.line.slice(0, r.line.findLastIndex(Boolean) + 1).join(' | ')).join('\n'), ...(full[0]!.names && !full[1]?.names && full[0]!.line.filter(Boolean).length > 1 ? { header: true } : {}) }
}
const MOST_COLUMNS = 200, span = (cell: T.Element, name: string) => Math.min(MOST_COLUMNS, Math.max(1, Number.parseInt(attr(cell, name) ?? '1', 10) || 1))

/** A formula in one line. Books also carry it in the notation of TeX, which no one wants to read. */
function mathText(node: Node): string {
  if (node.nodeName === '#text') return (node as T.TextNode).value.trim()
  const parts = children(node).filter(c => !/^annotation/.test(c.nodeName)).map(mathText).filter(Boolean)
  if (node.nodeName === 'mtable') return parts.join('; ')
  if (node.nodeName === 'mtr') return parts.join(' ').replace(/\s+/g, ' ')
  if (node.nodeName === 'msup' && parts.length === 2) return parts[0]! + (/^[-−–]?\d{1,3}$/.test(parts[1]!) ? power(parts[1]!) : `^${parts[1]}`)
  if (node.nodeName === 'mfrac' && parts.length === 2) return parts.map(p => p.length > 1 ? `(${p})` : p).join('/')
  if (node.nodeName === 'msqrt') return `√(${parts.join('')})`
  if (node.nodeName === 'mo') return /^[=<>≤≥≈+−±×→∈-]$/.test(parts.join('')) ? ` ${parts.join('')} ` : parts.join('')
  return parts.join('').replace(/\s+/g, ' ')
}
const rawText = (node: Node): string => node.nodeName === '#text' ? (node as T.TextNode).value : node.nodeName === 'math' ? mathText(node) : 'tagName' in node && SKIP.has(node.tagName) ? '' : node.nodeName === 'br' ? ' ' : BLOCKS.has(node.nodeName) ? ` ${children(node).map(rawText).join('')} ` : children(node).map(rawText).join('')
const textOf = (node: Node) => rawText(node).replace(/\s+/g, ' ').trim()
const findTitle = (head: Node) => { const t = find(head, 'title')[0]; return t ? textOf(t) || undefined : undefined }

/** About an hour. Above this, a part with chapters of its own is hard to find a way around in. */
const LONG_PART = 50_000, MOST_PARTS = 1500
/** Divides a part that holds a third of a book or more, such as one that begins with its title and has its chapters a level below. */
export function divide(sections: RawSection[], most = Math.max(LONG_PART, sections.flatMap(s => s.blocks).reduce((n, b) => n + b.text.length, 0) / 3)): RawSection[] {
  return sections.flatMap(s => {
    const own = s.blocks.findIndex(b => b.kind !== 'heading'), rest = s.blocks.slice(own); if (own < 0 || s.blocks.reduce((n, b) => n + b.text.length, 0) < most) return [s]
    const level = [1, 2, 3, 4].find(l => rest.filter(b => b.kind === 'heading' && b.level === l).length > 2); if (!level) return [s]
    const parts: RawSection[] = [{ title: s.title, blocks: s.blocks.slice(0, own) }]
    for (const b of rest) { if (b.kind === 'heading' && b.level! <= level) { if (parts.at(-1)!.blocks.every(x => x.kind === 'heading') && parts.length > 1) parts.at(-1)!.title = b.text; else parts.push({ title: b.text, blocks: [] }) } parts.at(-1)!.blocks.push(b) }
    return parts.length > MOST_PARTS ? [s] : divide(parts.filter(p => p.blocks.length), most)
  })
}

/** Splits one long run of blocks into chapters at its most useful heading level. */
export function sectionize(blocks: RawBlock[], title: string): RawSection[] {
  // Many manuscripts and old web pages have "Chapter 2" as an ordinary line.
  const plain = blocks.filter(b => b.kind === 'paragraph' && isChapter(b.text))
  if (plain.length > 2 && !blocks.some(b => b.kind === 'heading' && isChapter(b.text))) { const found = new Set(plain); blocks = blocks.map(b => found.has(b) ? { ...b, kind: 'heading', level: 2 } : b) }
  const count = (level: number) => blocks.filter(b => b.kind === 'heading' && b.level === level).length
  const level = [1, 2, 3].find(l => count(l) >= 2) ?? [1, 2, 3].find(l => count(l) === 1)
  const sections: RawSection[] = []
  for (const block of blocks) {
    if (!sections.length || (level && block.kind === 'heading' && block.level! <= level && sections.at(-1)!.blocks.some(b => b.kind !== 'heading'))) {
      sections.push({ title: block.kind === 'heading' ? block.text : title, blocks: [] })
    }
    // "Book title" directly above "Chapter one": the chapter names the section.
    else if (level && block.kind === 'heading' && block.level === level) sections.at(-1)!.title = block.text
    sections.at(-1)!.blocks.push(block)
  }
  return divide(sections)
}

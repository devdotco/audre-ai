// SPDX-License-Identifier: AGPL-3.0-only
import { parse, type DefaultTreeAdapterTypes as T } from 'parse5'
import { power, type BlockKind, type RawBlock, type RawSection } from '@audre/document-format'

const BLOCKS = new Set('address article aside blockquote body center dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main nav ol p pre section summary table ul'.split(' '))
const SKIP = new Set('head script style noscript template iframe object embed svg button input select textarea audio video canvas'.split(' '))

/** How EPUBs and web pages mark footnotes and endnotes, one or a list of them. */
const NOTE = /(?:^|[\s-])(?:footnotes?|endnotes?|rearnotes?)(?:\s|$)/
/** How Word files name them, once turned into HTML. */
const WORD_NOTE = /^(?:foot|end)note-\d+$/

export interface HtmlContent { blocks: RawBlock[]; anchors: Map<string, number>; title?: string }
type Node = T.ChildNode | T.Document
const attr = (el: T.Element, name: string) => el.attrs.find(a => a.name === name)?.value
const children = (n: Node): T.ChildNode[] => 'childNodes' in n ? n.childNodes : []

/**
 * Turns HTML into plain blocks. No markup survives, so nothing from a book
 * can run in the reader. `asset` maps an image source to a stored name.
 */
export function htmlToBlocks(html: string, asset: (src: string) => string | undefined = () => undefined): HtmlContent {
  const blocks: RawBlock[] = [], anchors = new Map<string, number>()
  let buffer = '', title: string | undefined
  let context: { kind: BlockKind; level?: number } = { kind: 'paragraph' }
  const flush = () => {
    const text = context.kind === 'code' ? buffer.replace(/^\n+|\s+$/g, '') : buffer.replace(/[^\S\u00A0]+/g, ' ').trim()
    buffer = ''
    if (text) blocks.push({ kind: context.kind, text, ...(context.level ? { level: context.level } : {}) })
  }
  const inside = (next: typeof context, node: Node) => {
    flush(); const saved = context; context = next
    children(node).forEach(visit); flush(); context = saved
  }
  const visit = (node: Node): void => {
    if (node.nodeName === '#text') { buffer += (node as T.TextNode).value; return }
    if (!('tagName' in node)) { children(node).forEach(visit); return }
    const tag = node.tagName
    if (tag === 'head') { title = findTitle(node); return }
    const id = attr(node, 'id') ?? (tag === 'a' ? attr(node, 'name') : undefined)
    if (id) { if (BLOCKS.has(tag)) flush(); if (!anchors.has(id)) anchors.set(id, blocks.length) }
    if (SKIP.has(tag) || attr(node, 'hidden') !== undefined || attr(node, 'aria-hidden') === 'true') return
    if (tag === 'math') { const text = mathText(node); if (attr(node, 'display') !== 'block') buffer += text; else if (text) { flush(); blocks.push({ kind: 'formula', text }) } return }
    if (tag === 'br') { buffer += context.kind === 'code' ? '\n' : ' '; return }
    if (tag === 'img') {
      const name = asset(attr(node, 'src') ?? '')
      if (name) { flush(); blocks.push({ kind: 'image', text: attr(node, 'alt') ?? '', asset: name }) }
      return
    }
    if (/^h[1-6]$/.test(tag)) return inside({ kind: 'heading', level: +tag[1]! }, node)
    if (NOTE.test(attr(node, 'epub:type') ?? '') || NOTE.test(attr(node, 'role') ?? '') || (tag === 'li' && WORD_NOTE.test(id ?? ''))) return inside({ kind: 'note' }, node)
    // Paragraphs and lists inside a note are still the note.
    if (context.kind === 'note' && (tag === 'li' || tag === 'blockquote')) return inside(context, node)
    if (tag === 'li') return inside({ kind: 'listItem' }, node)
    if (tag === 'blockquote') return inside({ kind: 'quote' }, node)
    if (tag === 'pre') return inside({ kind: 'code' }, node)
    if (tag === 'table') {
      flush()
      const rows = find(node, 'tr').map(row => row.childNodes.filter((c): c is T.Element => 'tagName' in c && /^t[dh]$/.test(c.tagName)).map(c => textOf(c)).filter(Boolean))
      // Layout tables with a single column are ordinary text.
      if (rows.every(r => r.length <= 1)) return inside(context, node)
      const text = rows.filter(r => r.length).map(r => r.join(' | ')).join('\n')
      if (text) blocks.push({ kind: 'table', text })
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

function find(node: Node, tag: string): T.Element[] {
  return children(node).flatMap(c => [...('tagName' in c && c.tagName === tag ? [c] : []), ...find(c, tag)])
}
/** A formula in one line. Books also carry it in the notation of TeX, which no one wants to read. */
function mathText(node: Node): string {
  if (node.nodeName === '#text') return (node as T.TextNode).value.trim()
  const parts = children(node).filter(c => !/^annotation/.test(c.nodeName)).map(mathText).filter(Boolean)
  if (node.nodeName === 'msup' && parts.length === 2) return parts[0]! + (/^[-−–]?\d{1,3}$/.test(parts[1]!) ? power(parts[1]!) : `^${parts[1]}`)
  if (node.nodeName === 'mfrac' && parts.length === 2) return parts.map(p => p.length > 1 ? `(${p})` : p).join('/')
  if (node.nodeName === 'msqrt') return `√(${parts.join('')})`
  if (node.nodeName === 'mo') return /^[=<>≤≥≈+−±×→∈-]$/.test(parts.join('')) ? ` ${parts.join('')} ` : parts.join('')
  return parts.join('').replace(/\s+/g, ' ')
}
const rawText = (node: Node): string => node.nodeName === '#text' ? (node as T.TextNode).value : node.nodeName === 'math' ? mathText(node) : 'tagName' in node && SKIP.has(node.tagName) ? '' : children(node).map(rawText).join('')
const textOf = (node: Node) => rawText(node).replace(/\s+/g, ' ').trim()
const findTitle = (head: Node) => { const t = find(head, 'title')[0]; return t ? textOf(t) || undefined : undefined }

/** Splits one long run of blocks into chapters at its most useful heading level. */
export function sectionize(blocks: RawBlock[], title: string): RawSection[] {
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
  return sections
}

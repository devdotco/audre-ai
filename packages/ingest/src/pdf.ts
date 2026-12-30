// SPDX-License-Identifier: AGPL-3.0-only
import type { RawBlock, RawDocument, RawSection } from '@audre/document-format'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { ImportError } from './error.ts'
import { letterOf, looksLikeWords, looksNumbered, restore } from './glyphs.ts'
import type { Recognizer } from './ocr.ts'

export interface Line { text: string; x: number; right: number; y: number; size: number }
export interface Page { number: number; width: number; height: number; lines: Line[] }
interface Paragraph { text: string; size: number; page: number; note?: boolean }

const MAX_PAGES = 5000
/** Fewer letters than this may be only a stamp on a scanned page. */
const FEW = 100
const letters = (lines: { text: string }[]) => lines.reduce((n, l) => n + l.text.length, 0)

export async function parsePdf(data: Uint8Array, fallbackTitle: string, onPage?: (done: number, total: number) => void): Promise<RawDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const task = pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, maxImageSize: 100e6, wasmUrl: `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')).replaceAll('\\', '/')}/wasm/` } as Parameters<typeof pdfjs.getDocument>[0])
  let pdf
  try { pdf = await task.promise } catch (error) {
    if ((error as Error).name === 'PasswordException') throw new ImportError('This PDF is password protected. Remove the password and try again.')
    throw new ImportError('This PDF is damaged or could not be read.', { cause: error })
  }
  if (pdf.numPages > MAX_PAGES) throw new ImportError(`This PDF has more than ${MAX_PAGES} pages.`)
  const pages: Page[] = [], fonts = new Map<string, string>()
  const toPage = (page: Awaited<ReturnType<typeof pdf.getPage>>, items: { str: string; transform: number[]; width: number; height: number }[]): Page => {
    const { width, height } = page.getViewport({ scale: 1 }), [left, bottom] = page.view as [number, number]
    return { number: page.pageNumber, width, height, lines: toLines(items.flatMap(i => i.str.trim() ? [{
      text: i.str, x: i.transform[4]! - left, y: i.transform[5]! - bottom, width: i.width, size: Math.hypot(i.transform[2]!, i.transform[3]!) || i.height,
      // Rotated text is almost always a watermark or a margin stamp.
      upright: Math.abs(i.transform[1]!) < 0.01 * Math.abs(i.transform[0] || 1),
    }] : []).filter(i => i.upright)) }
  }
  const textOf = async (page: Awaited<ReturnType<typeof pdf.getPage>>, raw = false) => (await page.getTextContent({ disableNormalization: raw })).items.flatMap(i => 'str' in i ? [i] : [])
  const suspects = new Map<string, number[]>()
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n), items = await textOf(page)
    for (const i of items) if (i.str.trim()) { fonts.set(i.fontName, (fonts.get(i.fontName) ?? '') + i.str); const on = suspects.get(i.fontName) ?? []; if (on.at(-1) !== n) on.push(n); suspects.set(i.fontName, on) }
    pages.push(toPage(page, items)); page.cleanup()
  }
  // Fonts that hide their letters. Where the usual order gives words, use it. Otherwise the page has to be read as a picture.
  const numbered = new Map([...fonts].filter(([, t]) => looksNumbered(t)).map(([f, t]) => [f, [...t].map(c => c === ' ' ? c : letterOf(c.codePointAt(0)!)).join('')])), sure = [...numbered.values()].some(t => t.length >= 200 && looksLikeWords(t))
  const known = new Set([...numbered].filter(([, t]) => looksLikeWords(t) || (sure && t.length < 200)).map(([f]) => f))
  for (const n of new Set([...numbered.keys()].flatMap(f => suspects.get(f)!))) {
    const page = await pdf.getPage(n), items = await textOf(page, true), { fnArray, argsArray } = await page.getOperatorList()
    const drawn = fnArray.flatMap((fn, i) => fn === pdfjs.OPS.showText ? (argsArray[i][0] as (number | { unicode: string })[]).map(g => typeof g === 'object' && g ? g.unicode : '') : []).join('')
    const whole = restore(items.map(i => ({ str: i.str, numbered: known.has(i.fontName) })), drawn)
    pages[n - 1] = toPage(page, items.flatMap((i, at) => {
      if (!numbered.has(i.fontName)) return [i]
      if (!known.has(i.fontName)) return []
      const { text, closes } = whole?.[at] ?? { text: [...i.str].map(c => c === ' ' ? c : letterOf(c.codePointAt(0)!)).join(''), closes: false }, next = items.slice(at + 1).find(n => n.str.trim())
      // The shape put back at the end takes up the room before the next item.
      const room = closes && next && Math.abs(next.transform[5] - i.transform[5]) < 1 ? next.transform[4] - i.transform[4] : 0
      return [{ ...i, str: text, width: room > i.width && room - i.width < Math.abs(i.transform[0]) * 1.5 ? room : i.width }]
    }))
    page.cleanup()
  }
  const scanned = onPage ? pages.filter(p => letters(p.lines) < FEW) : []; let read = 0
  if (scanned.length) {
    let eyes: Recognizer | undefined; onPage!(0, scanned.length)
    try {
      eyes = await (await import('./ocr.ts')).Recognizer.open()
      for (const [i, p] of scanned.entries()) {
        const page = await pdf.getPage(p.number), scale = Math.min(300 / 72, Math.sqrt(9e6 / (p.width * p.height))), viewport = page.getViewport({ scale })
        const { createCanvas } = await import('@napi-rs/canvas'), canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
        await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: 'white' }).promise.catch(() => {})
        const lines = toLines(eyes.read(await canvas.encode('png'), scale, p.height)); page.cleanup()
        if (letters(lines) > letters(p.lines) * 2) { p.lines = lines; read++ }
        onPage!(i + 1, scanned.length)
      }
    } finally { eyes?.close() }
  }
  const info = (await pdf.getMetadata().catch(() => null))?.info as { Title?: string; Author?: string } | undefined
  const outline: { title: string; page: number }[] = []
  for (const entry of await pdf.getOutline().catch(() => null) ?? []) {
    try {
      const dest = typeof entry.dest === 'string' ? await pdf.getDestination(entry.dest) : entry.dest
      if (dest?.[0]) outline.push({ title: entry.title.trim(), page: (typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0])) + 1 })
    } catch { /* a broken bookmark is not worth failing the import */ }
  }
  await task.destroy()
  const title = info?.Title?.trim() && !/^untitled|\.(docx?|indd|tex)$/i.test(info.Title.trim()) ? info.Title.trim() : fallbackTitle
  return { title, ...(info?.Author?.trim() ? { author: info.Author.trim() } : {}), ...layoutToSections(pages, outline, title, !!onPage, read) }
}

/** Around a small raised number, until it is known whether a footnote has that number. */
const RAISED = ['\uE000', '\uE001'] as const
const settle = (text: string, notes: ReadonlySet<number>) => text.replace(/\uE000(\d+)\uE001/g, (_, n: string) => notes.has(+n) ? `[${n}]` : n)

/** Joins items that share a baseline. A wide gap means a separate column. */
export function toLines(items: { text: string; x: number; y: number; width: number; size: number }[]): Line[] {
  const rows: (typeof items)[] = []
  for (const item of [...items].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.findLast((r, i) => i >= rows.length - 3 && Math.abs(r[0]!.y - item.y) < Math.max(r[0]!.size, item.size) * 0.4)
    if (row) row.push(item); else rows.push([item])
  }
  const lines: Line[] = []
  for (const row of rows) {
    let line: Line | undefined
    for (const item of row.sort((a, b) => a.x - b.x)) {
      const gap = line ? item.x - line.right : 0
      if (!line || gap > Math.max(line.size, item.size) * 1.4) lines.push(line = { text: item.text, x: item.x, right: item.x + item.width, y: item.y, size: item.size })
      else {
        // The number of a footnote after a word. After a number or a single letter it is more likely a power.
        const raised = item.size <= line.size * 0.8 && item.y - line.y > line.size * 0.15 && /^\d{1,3}$/.test(item.text.trim()) && /(?:\p{L}{2}|\p{P})\s?$/u.test(line.text)
        line.text += raised ? RAISED[0] + item.text.trim() + RAISED[1] : (gap > item.size * 0.15 && !/\s$/.test(line.text) && !/^\s/.test(item.text) ? ' ' : '') + item.text
        line.right = Math.max(line.right, item.x + item.width); line.size = Math.max(line.size, item.size)
      }
    }
  }
  return lines.map(l => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() })).filter(l => l.text)
}

/** Left column before right, with full-width lines dividing the page into bands. */
export function readingOrder(lines: Line[], width: number): Line[][] {
  let best: { x: number; crossing: number } | undefined
  for (let x = width * 0.3; x <= width * 0.7; x += width * 0.01) {
    const crossing = lines.filter(l => l.x < x && l.right > x).length
    if (!best || crossing < best.crossing) best = { x, crossing }
  }
  const sorted = [...lines].sort((a, b) => b.y - a.y || a.x - b.x)
  if (!best) return [sorted]
  const { x } = best, left = lines.filter(l => l.right <= x), right = lines.filter(l => l.x >= x)
  const wide = (side: Line[]) => side.filter(l => l.right - l.x > width * 0.2).length >= 4
  if (best.crossing > lines.length * 0.35 || !wide(left) || !wide(right)) return [sorted]
  const columns: Line[][] = []
  let l: Line[] = [], r: Line[] = []
  const flush = () => { if (l.length) columns.push(l); if (r.length) columns.push(r); l = []; r = [] }
  for (const line of sorted) {
    if (line.right <= x) l.push(line)
    else if (line.x >= x) r.push(line)
    else { flush(); columns.push([line]) }
  }
  flush()
  return columns
}

const SYMBOL = '[*∗†‡§¶]', ALONE = new RegExp(`^(?:\\d{1,3}|${SYMBOL}{1,2})$`), MARKED = new RegExp(`^(?:(\\d{1,3})\\s?(?=[\\p{L}“"‘(])|${SYMBOL}{1,2}\\s?(?=\\S))`, 'u')
/**
 * Footnotes are the last lines of a column, in smaller type, and begin with a number or a symbol.
 * `last` is the number of the note before, because a table can look the same but does not count on.
 * `open` is a note that was broken off, which goes on at the bottom of this column.
 */
export function footnotes(column: Line[], body: number, height: number, last: number, open?: Paragraph): { text: Line[]; notes: string[]; numbers: number[]; last: number } {
  let from = column.length
  while (from > 0 && column[from - 1]!.size <= body * 0.95 && column[from - 1]!.y < height * 0.6) from--
  // Below a caption is still the picture's text, and its labels can begin with numbers too.
  from = Math.max(from, column.findLastIndex(l => /^(?:fig(?:ure|\.)|table|algorithm)\s?\d/i.test(l.text)) + 1)
  const notes: string[] = [], numbers: number[] = []; let first = -1
  const add = (to: string, text: string) => /\p{L}-$/u.test(to) && /^\p{Ll}/u.test(text) ? to.slice(0, -1) + text : `${to} ${text}`
  // Small lines close together are one text, such as a caption that goes on. The first note stands apart.
  const apart = (i: number) => { const l = column[i]!, over = column.slice(0, i).findLast(o => o.x < l.right && o.right > l.x); return !over || over.size > body * 0.95 || over.y - l.y > l.size * 1.6 }
  for (let i = from; i < column.length; i++) {
    const text = column[i]!.text, alone = ALONE.test(text) && /\p{L}{3}/u.test(column[i + 1]?.text ?? ''), digits = alone ? /^\d+/.exec(text)?.[0] : MARKED.exec(text)?.[1], number = +(digits ?? 0)
    // Numbers go up by one, start again on each page, or miss a few that were not found.
    const starts = (first >= 0 || apart(i)) && (alone || MARKED.test(text)) && (digits === undefined || number === 1 || (number > last && number <= last + 4))
    if (starts) { if (first < 0) first = i; if (number) numbers.push(last = number); notes.push(digits && !alone ? `${digits} ${text.slice(digits.length).trim()}` : text) } else if (first >= 0 || (open && /^\p{Ll}/u.test(text))) { if (first < 0) first = i; if (notes.length) notes.push(add(notes.pop()!, text)); else open!.text = add(open!.text, text) }
  }
  return first < 0 ? { text: column, notes, numbers, last } : { text: column.slice(0, first), notes, numbers, last }
}

export function layoutToSections(pages: Page[], outline: { title: string; page: number }[], title: string, tried = false, read = 0): { sections: RawSection[]; warnings: string[]; unread?: number } {
  const warnings: string[] = []
  // Running headers and footers: same words, ignoring digits, in the margins of several pages.
  const margin = (l: Line, p: Page) => l.y > p.height * 0.9 || l.y < p.height * 0.1
  const shape = (l: Line) => l.text.replace(/\d+/g, '#').toLowerCase()
  const seen = new Map<string, number>()
  for (const page of pages) for (const s of new Set(page.lines.filter(l => margin(l, page)).map(shape))) seen.set(s, (seen.get(s) ?? 0) + 1)
  let skipped = 0
  // A footnote's own number, tiny and just before its first line, is not a page number.
  const marks = (l: Line, p: Page) => p.lines.some(m => m.size > l.size * 1.2 && m.x >= l.right - 1 && m.x - l.right < l.size * 1.5 && Math.abs(m.y - l.y) < m.size)
  const kept = pages.map(page => ({ ...page, lines: page.lines.filter(l => {
    const drop = margin(l, page) && !marks(l, page) && ((seen.get(shape(l)) ?? 0) >= Math.min(3, Math.max(2, pages.length)) || /^(page\s*)?[-–—\s]*(\d+|[ivxlc]+)[-–—\s]*(of \d+)?$/i.test(l.text))
    if (drop) skipped++
    return !drop
  }) }))
  if (skipped) warnings.push(`Skipped ${skipped} page numbers and repeated headers or footers.`)

  const empty = pages.filter(p => !p.lines.length).map(p => p.number)
  if (empty.length === pages.length) throw Object.assign(new ImportError(tried ? 'Audre found no words on the pages of this PDF.' : 'This PDF has no text in it. It is probably a scan, which is a picture of each page.'), { scan: !tried })
  if (read) warnings.push(`Read ${read} scanned page${read > 1 ? 's' : ''}. Some words may be wrong.`)
  if (empty.length) warnings.push(`${empty.length} page${empty.length > 1 ? 's have' : ' has'} no text and will not be read (page ${empty.slice(0, 10).join(', ')}${empty.length > 10 ? '…' : ''}). ${tried ? 'They are blank or hold only pictures.' : 'They may be scans or pictures.'}`)

  const sizes = new Map<number, number>()
  for (const p of kept) for (const l of p.lines) { const s = Math.round(l.size * 2) / 2; sizes.set(s, (sizes.get(s) ?? 0) + l.text.length) }
  const body = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10

  const paragraphs: Paragraph[] = []
  // A note waits for the end of the paragraph that runs around it, often on the next page.
  const waiting: Paragraph[] = []; let noted = 0, before: Paragraph | undefined
  for (const page of kept) {
    let firstOnPage = true; const from = paragraphs.length ? paragraphs.length - 1 : 0, numbers = new Set<number>()
    for (const all of readingOrder(page.lines, page.width)) {
      const { text: column, notes, numbers: found, last: counted } = footnotes(all, body, page.height, noted, before && page.number - before.page < 2 && /[\p{Ll},-]$/u.test(before.text) && !/:\/\/\S*$/.test(before.text) ? before : undefined); noted = counted; found.forEach(n => numbers.add(n))
      const edge = Math.min(...column.map(l => l.x)), rightEdge = Math.max(...column.map(l => l.right))
      const gaps = column.slice(1).map((l, i) => column[i]!.y - l.y).filter(g => g > 0).sort((a, b) => a - b)
      const leading = gaps[Math.floor(gaps.length / 3)] ?? body * 1.2
      column.forEach((line, i) => {
        const previous = column[i - 1], last = paragraphs.at(-1)
        const sameSize = last && Math.abs(last.size - line.size) < body * 0.12
        const ended = last && /[.!?:;…]["”’)\]]?$/.test(last.text)
        let join: boolean
        if (previous) {
          const indented = line.x - edge > line.size * 0.8 && previous.x - edge < line.size * 0.5
          const shortLine = previous.right < rightEdge - (rightEdge - edge) * 0.15
          join = !!sameSize && previous.y - line.y < leading * 1.45 && !(indented && ended) && !(shortLine && ended)
        } else {
          // Across a column or page, only an unfinished sentence continues.
          join = !!sameSize && !ended && (/^[\p{Ll}\d(“"‘']/u.test(line.text) || /-$/.test(last!.text)) && (last!.size <= body * 1.15)
          if (firstOnPage && last && page.number - last.page > 40) join = false
        }
        if (join && last) last.text = /\p{L}-$/u.test(last.text) && /^\p{Ll}/u.test(line.text) ? last.text.slice(0, -1) + line.text : `${last.text} ${line.text}`
        else { paragraphs.push(...waiting.splice(0), { text: line.text, size: line.size, page: page.number }) }
        firstOnPage = false
      })
      waiting.push(...notes.map(text => ({ text, size: body, page: page.number, note: true })))
      if (notes.length) before = waiting.at(-1)
    }
    for (const p of paragraphs.slice(from)) p.text = settle(p.text, numbers)
  }

  paragraphs.push(...waiting); for (const p of paragraphs) p.text = settle(p.text, new Set())

  const isHeading = (p: Paragraph) => p.size >= body * 1.18 && p.text.length < 200
  const headingSizes = [...new Set(paragraphs.filter(isHeading).map(p => Math.round(p.size)))].sort((a, b) => b - a)
  const blocks: RawBlock[] = paragraphs.map(p => p.note ? { kind: 'note', text: p.text, page: p.page } : isHeading(p)
    ? { kind: 'heading', text: p.text, level: Math.min(6, headingSizes.indexOf(Math.round(p.size)) + 1), page: p.page }
    : /^[•▪◦‣]\s*/.test(p.text) ? { kind: 'listItem', text: p.text.replace(/^[•▪◦‣]\s*/, ''), page: p.page } : { kind: 'paragraph', text: p.text, page: p.page })

  const starts = new Map<number, string>()
  const simple = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  for (const entry of outline) {
    const onPage = blocks.findIndex(b => b.page! >= entry.page)
    const wanted = simple(entry.title)
    // A long title is often printed on two or three lines, each its own heading.
    const exact = blocks.findIndex((b, i) => b.page === entry.page && [1, 2, 3].some(n => (n === 1 || blocks.slice(i, i + n).every(x => x.kind === 'heading')) && blocks.slice(i, i + n).map(x => simple(x.text)).join('').startsWith(wanted)))
    const at = exact >= 0 ? exact : onPage
    if (at >= 0 && !starts.has(at)) starts.set(at, entry.title)
  }
  if (starts.size < 2) {
    starts.clear()
    const level = [1, 2, 3].find(l => blocks.filter(b => b.level === l).length >= 2)
    if (level) blocks.forEach((b, i) => { if (b.level && b.level <= level && !(blocks[i - 1]?.level)) starts.set(i, b.text) })
  }
  const sections: RawSection[] = []
  blocks.forEach((block, i) => {
    const start = starts.get(i)
    if (start !== undefined || !sections.length) sections.push({ title: start ?? title, blocks: [] })
    sections.at(-1)!.blocks.push(block)
  })
  return { sections, warnings, ...(empty.length && !tried ? { unread: empty.length } : {}) }
}

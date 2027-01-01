// SPDX-License-Identifier: AGPL-3.0-only
import { power, type RawBlock, type RawDocument, type RawSection } from '@audre/document-format'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import { ImportError } from './error.ts'
import { letterOf, looksLikeWords, looksNumbered, published, restore } from './glyphs.ts'
import type { Recognizer } from './ocr.ts'
import { drawn, labels, PICTURE, rules, type Box, type Rules } from './art.ts'
import { asks, boxes, choices, numbered, settle as inOrder } from './form.ts'
import { entries, stacks } from './entries.ts'
import { listed, lists } from './lists.ts'
import { CAPTION, grids, stub, torn, type Grid, type Part } from './grid.ts'
import { pairs, type Area } from './pairs.ts'
import { marginal, textEdges } from './margin.ts'
import { heads } from './heads.ts'
import { hyphens } from './plain.ts'

export interface Line { text: string; x: number; right: number; y: number; size: number; /** Its pieces, where there are gaps wider than between words. */ parts?: Part[]; grid?: Grid<Line>; /** What stands in the picture it is the title of. */ labels?: string; /** In a form: begins a paragraph or does not, and says nothing worth hearing. */ fresh?: boolean; aside?: boolean; choice?: boolean; /** A note in the margin beside a table. */ note?: boolean }
export interface Page { number: number; width: number; height: number; lines: Line[]; /** Where it is drawn on, for a page with the title of a picture. */ art?: Box[]; /** The lines that divide a form. */ rules?: Rules }
interface Paragraph { text: string; size: number; page: number; kind?: 'note' | 'formula' | 'table'; header?: boolean; brief?: boolean }

const MAX_PAGES = 5000
/** One number, as in a column of them. */
const FIGURE = /^[-–−+$€£(]{0,2}\d[\d.,]*[%)]?$/
/** Fewer letters than this may be only a stamp on a scanned page. */
const FEW = 100
const letters = (lines: { text: string }[]) => lines.reduce((n, l) => n + l.text.length, 0)

export async function parsePdf(data: Uint8Array, fallbackTitle: string, onPage?: (done: number, total: number) => void): Promise<RawDocument> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  // Large pictures are only opened to read scanned pages. Until then it is enough to know where they are. Small ones can be the letters of an old font.
  const open = (data: Uint8Array, maxImageSize: number) => pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0, maxImageSize, wasmUrl: `${dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')).replaceAll('\\', '/')}/wasm/` } as Parameters<typeof pdfjs.getDocument>[0]), task = open(data, 250_000)
  let pdf
  try { pdf = await task.promise } catch (error) {
    if ((error as Error).name === 'PasswordException') throw new ImportError('This PDF is password protected. Remove the password and try again.')
    throw new ImportError('This PDF is damaged or could not be read.', { cause: error })
  }
  if (pdf.numPages > MAX_PAGES) throw new ImportError(`This PDF has more than ${MAX_PAGES} pages.`)
  const pages: Page[] = [], fonts = new Map<string, string>()
  const toPage = (page: Awaited<ReturnType<typeof pdf.getPage>>, items: { str: string; transform: number[]; width: number; height: number }[], drawn?: Rules): Page => {
    const { width, height } = page.getViewport({ scale: 1 }), [left, bottom] = page.view as [number, number]
    return { number: page.pageNumber, width, height, ...(drawn ? { rules: drawn } : {}), lines: toLines(items.flatMap(i => i.str.trim() ? [{
      text: i.str, x: i.transform[4]! - left, y: i.transform[5]! - bottom, width: i.width, size: Math.hypot(i.transform[2]!, i.transform[3]!) || i.height,
      // Rotated text is almost always a watermark or a margin stamp.
      upright: Math.abs(i.transform[1]!) < 0.01 * Math.abs(i.transform[0] || 1),
    }] : []).filter(i => i.upright && !(drawn && /^[{}[\]|]$/.test(i.text.trim()) && i.size > 16)), drawn?.down) }
  }
  const textOf = async (page: Awaited<ReturnType<typeof pdf.getPage>>, raw = false) => (await page.getTextContent({ disableNormalization: raw })).items.flatMap(i => 'str' in i ? [raw ? i : { ...i, str: published(i.str) }] : [])
  const suspects = new Map<string, number[]>()
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n), items = await textOf(page)
    for (const i of items) if (i.str.trim()) { fonts.set(i.fontName, (fonts.get(i.fontName) ?? '') + i.str); const on = suspects.get(i.fontName) ?? []; if (on.at(-1) !== n) on.push(n); suspects.set(i.fontName, on) }
    let read = toPage(page, items)
    if (read.lines.some(l => PICTURE.test(l.text))) { const { fnArray, argsArray } = await page.getOperatorList(); read.art = drawn(fnArray, argsArray, pdfjs.OPS as unknown as Record<string, number>, page.view) }
    const fields = read.lines.length > 5 ? (await page.getAnnotations().catch(() => [])).filter(a => a.fieldType).length : 0
    if (read.lines.length > 5 && (fields > 2 || asks(read.lines))) { const { fnArray, argsArray } = await page.getOperatorList(), found = { ...rules(fnArray, argsArray, pdfjs.OPS as unknown as Record<string, number>, page.view), fields }, form = toPage(page, items, found); if (boxes(form.lines, found)) read = { ...form, ...(read.art ? { art: read.art } : {}) } }
    pages.push(read); page.cleanup()
  }
  // Fonts that hide their letters. Where the usual order gives words, use it. Otherwise the page has to be read as a picture.
  const numbered = new Map([...fonts].filter(([, t]) => looksNumbered(t)).map(([f, t]) => [f, [...t].map(c => c === ' ' ? c : letterOf(c.codePointAt(0)!)).join('')])), sure = [...numbered.values()].some(t => t.length >= 200 && looksLikeWords(t))
  const known = new Set([...numbered].filter(([, t]) => looksLikeWords(t) || (sure && t.length < 200)).map(([f]) => f))
  for (const n of new Set([...numbered.keys()].flatMap(f => suspects.get(f)!))) {
    const page = await pdf.getPage(n), items = await textOf(page, true), { fnArray, argsArray } = await page.getOperatorList()
    const drawn = fnArray.flatMap((fn, i) => fn === pdfjs.OPS.showText ? (argsArray[i][0] as (number | { unicode: string })[]).map(g => typeof g === 'object' && g ? g.unicode : '') : []).join('')
    const whole = restore(items.map(i => ({ str: i.str, numbered: known.has(i.fontName) })), drawn)
    pages[n - 1] = toPage(page, items.flatMap((i, at) => {
      if (!numbered.has(i.fontName)) return [{ ...i, str: published(i.str) }]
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
    let eyes: Recognizer | undefined; onPage!(0, scanned.length); const whole = open(await pdf.getData(), 100e6)
    try {
      eyes = await (await import('./ocr.ts')).Recognizer.open()
      for (const [i, p] of scanned.entries()) {
        const page = await (await whole.promise).getPage(p.number), scale = Math.min(300 / 72, Math.sqrt(9e6 / (p.width * p.height))), viewport = page.getViewport({ scale })
        const { createCanvas } = await import('@napi-rs/canvas'), canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
        await page.render({ canvas: canvas as unknown as HTMLCanvasElement, viewport, background: 'white' }).promise.catch(() => {})
        const lines = toLines(eyes.read(await canvas.encode('png'), scale, p.height)); page.cleanup()
        if (letters(lines) > letters(p.lines) * 2) { p.lines = lines; read++ }
        onPage!(i + 1, scanned.length)
      }
    } finally { eyes?.close(); await whole.destroy() }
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

/** Around small raised numbers, until it is known whether a footnote has that number. */
const RAISED = ['\uE000', '\uE001'] as const
/** "m²" and "sin²" are powers. After any other word, a raised number names a note or a source. */
const settle = (text: string, notes: ReadonlySet<number>) => text.replace(/(\p{L}*)\s?\uE000([^\uE001]*)\uE001/gu, (_, word: string, n: string) => word + (!notes.has(+n) && /^(?:[kcdmnµμ]?m|ft|in|mi|yd|sec|sin|cos|tan|sinh|cosh|tanh|log|ln|exp|dist)$/.test(word) && /^\d$/.test(n) ? power(n) : `[${n}]`))

const BULLET = /^\s*[•▪◦‣●■]\s*$/
type Item = { text: string; x: number; y: number; width: number; size: number }
/** Raised and lowered characters, each with the larger one it belongs to. They sit on a line of their own, a little above or below. */
function scripts(items: Item[]): Map<Item, Item> {
  const CELL = 6, cells = new Map<string, Item[]>(), key = (x: number, y: number) => `${Math.round(x / CELL)},${Math.round(y / CELL)}`
  // Where each item ends. A few to a place are enough, and a page made to be slow stays quick.
  for (const item of items) { const k = key(item.x + item.width, item.y), cell = cells.get(k); if (!cell) cells.set(k, [item]); else if (cell.length < 6) cell.push(item) }
  const found = new Map<Item, Item>()
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    if (!item.text.trim() || item.text.length > 24) continue
    let best: Item | undefined, least = Infinity
    for (let dx = -1; dx <= 1; dx++) for (let dy = -2; dy <= 2; dy++) for (const near of cells.get(key(item.x + dx * CELL, item.y + dy * CELL)) ?? []) {
      if (near === item || near.x >= item.x + 0.5 || !near.text.trim()) continue
      const base = found.get(near) ?? near, gap = item.x - near.x - near.width, away = Math.abs(item.y - base.y)
      if (item.size > base.size * 0.8 || Math.abs(gap) > base.size * 0.3 || away > base.size * 0.65 || away < base.size * 0.05) continue
      if (Math.abs(gap) + away < least) { least = Math.abs(gap) + away; best = base }
    }
    if (best) found.set(item, best)
  }
  return found
}

/** Where the space between two columns runs down through several rows, though it may be narrow: for each row, the places where a line has to end. */
function gutters(rows: Item[][]): Uint8Array[] {
  const STEP = 2, right = Math.min(4000, Math.max(0, ...rows.flat().map(i => i.x + i.width))), size = Math.ceil(right / STEP) + 1
  const cell = (x: number) => Math.max(0, Math.min(size - 1, Math.round(x / STEP)))
  // 1 is covered by text, 2 is a gap wide enough to divide columns.
  const maps = rows.map(row => {
    const map = new Uint8Array(size); let end = -1, big = 0
    for (const i of [...row].sort((a, b) => a.x - b.x)) { const from = cell(i.x), to = cell(i.x + i.width); if (end >= 0 && i.x - end * STEP > Math.max(5, Math.max(big, i.size) * 0.65)) map.fill(2, end + 1, from); map.fill(1, Math.max(from, end + 1), to + 1); end = Math.max(end, to); big = i.size }
    return map
  }), ends = rows.map(() => new Uint8Array(size))
  // How far the text nearest to a place reaches without another wide gap, up to the width that counts.
  const run = (map: Uint8Array, x: number, step: 1 | -1) => { let at = x; while (at >= 0 && at < size && map[at] !== 1) at += step; let n = 0; while (n < 40 && at >= 0 && at < size && map[at] === 1) { n++; at += step } return n }
  for (let x = 0; x < size; x++) for (let i = 0; i < rows.length;) {
    let j = i, open = 0; while (j < rows.length && maps[j]![x] !== 1) { if (maps[j]![x] === 2) open++; j++ }
    if (open >= 6) {
      // A column holds text of some width. The numbers of a list, or the page numbers of a contents page, are not a column.
      let before = 0, after = 0
      for (let k = i; k < j && (before < 4 || after < 4); k++) { if (run(maps[k]!, x, -1) >= 40) before++; if (run(maps[k]!, x, 1) >= 40) after++ }
      if (before >= 4 && after >= 4) for (let k = i; k < j; k++) ends[k]![x] = 1
    }
    i = j + 1
  }
  return ends
}

/** Joins items that share a baseline. A wide gap means a separate column. */
export function toLines(items: Item[], walls: Rules['down'] = []): Line[] {
  const rows: Item[][] = [], small = scripts(items), rowOf = new Map<Item, Item[]>()
  for (const item of items.filter(i => !small.has(i)).sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.findLast((r, i) => i >= rows.length - 3 && Math.abs(r[0]!.y - item.y) < Math.max(r[0]!.size, item.size) * 0.4)
    if (row) row.push(item); else rows.push([item])
    rowOf.set(item, row ?? rows.at(-1)!)
  }
  for (const [item, base] of small) rowOf.get(base)!.push(item)
  const lines: Line[] = [], ends = gutters(rows), starts = new Map<string, number>(), spot = (i: Item, d = 0) => `${Math.round(i.x / 2) + d} ${Math.round(i.size * 2)}`
  // Small text that begins at the same place in several rows is a note in the margin.
  for (const i of items) starts.set(spot(i), (starts.get(spot(i)) ?? 0) + 1)
  const aligned = (i: Item) => [-1, 0, 1].reduce((n, d) => n + (starts.get(spot(i, d)) ?? 0), 0) >= 3
  for (const [r, row] of rows.entries()) {
    const walled = (from: number, i: Item) => walls.some(w => w.at > from - 1 && w.at < i.x + 1 && w.from < i.y + i.size * 0.4 && w.to > i.y + i.size * 0.2)
    const divided = (from: number, to: number) => { for (let x = Math.max(0, Math.ceil(from / 2)); x <= to / 2 && x < ends[r]!.length; x++) if (ends[r]![x]) return true; return false }
    let line: Line | undefined, before: Item | undefined
    for (const item of row.sort((a, b) => a.x - b.x)) {
      const gap = line ? item.x - line.right : 0
      if (!line || gap > Math.max(line.size, item.size) * 1.4 || walled(line.right, item) || (gap > 4 && divided(line.right, item.x)) || (gap > Math.max(line.size, item.size) * 0.7 && item.size < line.size * 0.87 && !small.has(item) && !BULLET.test(line.text) && aligned(item))) lines.push(line = { text: item.text, x: item.x, right: item.x + item.width, y: item.y, size: item.size, parts: [{ text: item.text, x: item.x, right: item.x + item.width, size: item.size }] })
      else {
        // A bullet is often larger than its text, which is not a heading for that.
        const bullet = BULLET.test(line.text)
        // The number of a footnote after a word. After a number or a single letter it is more likely a power.
        const own = item.text.trim(), up = item.size <= line.size * 0.8 && item.y - line.y > line.size * 0.15
        // After a lowered letter it is a power too: the square of g with a small t.
        const raised = up && !(before && small.has(before)) && /^\d{1,3}(?:\s?[,–-]\s?\d{1,3})*$/.test(own) && /(?:\p{L}{2}|[.,;:!?”"’])\s?$/u.test(line.text)
        const add = raised ? RAISED[0] + own + RAISED[1] : up && /^[-−–]?\d{1,3}$/.test(own) && /[\p{L}\p{N})\]}|‖]$/u.test(line.text) ? power(own) : small.has(item) ? own : (gap > item.size * 0.15 && !/\s$/.test(line.text) && !/^\s/.test(item.text) ? ' ' : '') + item.text
        const part = line.parts!.at(-1)!; line.text += add
        if ((gap > item.size * 0.5 || (gap > item.size * 0.35 && FIGURE.test(own) && FIGURE.test(part.text))) && add.startsWith(' ')) line.parts!.push({ text: add.trim(), x: item.x, right: item.x + item.width, size: item.size }); else { part.text += add; part.right = Math.max(part.right, item.x + item.width) }
        line.size = bullet ? item.size : Math.max(line.size, item.size); line.right = Math.max(line.right, item.x + item.width)
      }
      before = item
    }
  }
  return lines.map(l => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim(), parts: l.parts!.map(p => ({ ...p, text: p.text.replace(/\s+/g, ' ').trim() })).filter(p => p.text) })).filter(l => l.text)
}

/** Left column before right, for any number of columns. Full-width lines divide the page into bands, each with columns of its own or none. */
export function readingOrder(lines: Line[], width: number, left = 0, /** One column of a page. */ inner = false): Line[][] {
  const parted = lists(lines); if (parted) return parted.take().flatMap(e => e.cell ? [e.lines] : readingOrder(e.lines, width, left, inner))
  const sorted = [...lines].sort((a, b) => b.y - a.y || a.x - b.x), bands = (x: number) => {
    const out: { lines: Line[]; across: boolean }[] = []
    for (const l of sorted) { const across = l.x < x && l.right > x; if (out.at(-1)?.across === across) out.at(-1)!.lines.push(l); else out.push({ lines: [l], across }) }
    return out
  }
  const wide = (side: Line[]) => side.filter(l => l.right - l.x > width * 0.2).length >= 4
  // Lines of running text mostly reach the edge of their column. The cells of a table mostly do not.
  const text = (side: Line[]) => { const most = Math.max(...side.map(l => l.right - l.x)); return side.filter(l => l.right - l.x > most * 0.7).length > side.length * 0.5 }
  // Running text next to a table or a chart, whose pieces are short. The rows of one table share their lines. Text and the table beside it do not.
  const beside = (a: Line[], b: Line[]) => a.length >= 8 && b.length >= 4 && wide(a) && text(a) && a.filter(l => l.text.match(PROSE)).length > a.length * 0.6
    && b.filter(l => a.some(o => Math.abs(o.y - l.y) < 1.5)).length < b.length * 0.5
  const columnsAt = (l: Line[], r: Line[]) => (wide(l) && wide(r) && text(l) && text(r)) || beside(l, r) || beside(r, l)
  let best: { x: number; score: number; few: boolean } | undefined
  if (lines.length >= 8) for (let x = left + width * 0.22; x <= left + width * 0.78; x += Math.max(2, width * 0.007)) {
    const l = lines.filter(l => l.right <= x), r = lines.filter(l => l.x >= x), few = l.length + r.length >= lines.length * 0.65 && wide(l) && wide(r); let score = 0
    if (few) score = l.length + r.length
    else for (const b of bands(x)) if (!b.across) { const l = b.lines.filter(l => l.right <= x), r = b.lines.filter(l => l.x >= x); if (columnsAt(l, r)) score += b.lines.length }
    if (score > (best?.score ?? 0)) best = { x, score, few }
  }
  // In a column of its own, or where there are no columns, a list in two parts is read entry by entry.
  const list = !best || inner ? entries(lines) : undefined; if (list && (!best || !best.few || (best.x > list.from - 1 && best.x < list.to + 1))) return list.take().flatMap(e => e.cell ? [e.lines] : readingOrder(e.lines, width, left, inner))
  if (!best) return stacks(sorted)
  const { x, few } = best, columns: Line[][] = []; let whole: Line[] = []
  const flush = () => { if (whole.length) columns.push(whole); whole = [] }
  for (const b of bands(x)) {
    const l = b.lines.filter(l => l.right <= x), r = b.lines.filter(l => l.x >= x)
    if (b.across || (!few && !columnsAt(l, r))) { whole.push(...b.lines); continue }
    flush(); if (l.length) columns.push(...readingOrder(l, x - left, left, true)); if (r.length) columns.push(...readingOrder(r, left + width - x, x, true))
  }
  flush(); return columns
}

export interface Side { lines: Line[]; at: Line; left: boolean; /** In a strip that is known. */ sure: boolean }
/** Where a strip begins, and on which side. */
const stripOf = (x: number, left: boolean) => `${left}${Math.round(x / 4)}`
/**
 * Labels and notes that stand in a narrow strip beside the text, as in forms, laws and textbooks.
 * Each goes with the line it stands next to. What is left is the text, without them.
 */
export function besides(lines: Line[], width: number, strips: ReadonlySet<string> = new Set()): { text: Line[]; sides: Side[] } {
  if (lines.length > 1500) return { text: lines, sides: [] }
  const cells = listed(lines), sorted = [...lines].sort((a, b) => b.y - a.y || a.x - b.x), narrow = (l: Line) => !l.grid && !cells.has(l) && l.right - l.x <= width * 0.26, prose = sorted.filter(l => !l.grid && l.right - l.x >= width * 0.3 && l.text.match(PROSE))
  if (prose.length < 3 && !strips.size && !lines.some(l => l.note)) return { text: lines, sides: [] }
  const over = (a: Line, x: number, right: number) => a.x < right && a.right > x
  const blocks: Line[][] = []
  for (const l of sorted) if (narrow(l)) {
    const block = blocks.findLast(b => { const last = b.at(-1)!; return !!last.note === !!l.note && last.y - l.y <= Math.max(last.size, l.size) * 1.65 && (Math.abs(b[0]!.x - l.x) < l.size * 2 || (last.y - l.y < l.size && last.right <= l.x && l.x - last.right < l.size)) })
    if (block) block.push(l); else blocks.push([l])
  }
  const sides: Side[] = [], taken = new Set<Line>()
  for (const block of blocks) {
    const x = Math.min(...block.map(l => l.x)), right = Math.max(...block.map(l => l.right)), size = Math.max(...block.map(l => l.size)), top = block[0]!.y, bottom = block.at(-1)!.y
    if (right - x > width * 0.26 || !block.some(l => /\p{L}{3}/u.test(l.text))) continue
    if (block[0]!.note) {
      const rest = sorted.filter(l => !l.note), at = rest.find(l => l.grid && l.y > bottom - size && l.grid.low < top + size) ?? rest.find(l => l.y <= top + size * 0.7) ?? rest.at(-1)
      if (at) { sides.push({ lines: block, at, left: right < at.x + 1, sure: true }); block.forEach(l => taken.add(l)) }
      continue
    }
    const own = new Set(block), near = sorted.filter(l => !own.has(l) && l.y < top + size * 0.9 && l.y > bottom - size * 0.9)
    const known = [true, false].find(l => [-1, 0, 1].some(d => strips.has(stripOf(x + d * 4, l)))), beside = near.filter(l => prose.includes(l)), next = beside.length || known === undefined ? beside : near, left = !!next[0] && next[0].x > right
    // It is alone in its strip, at the outside, and all the text is on the other side.
    if (!next.length || near.some(l => over(l, x - 2, right + 2) || (left ? l.right <= x : l.x >= right)) || !next.every(l => left ? l.x >= right + 4 : l.right <= x - 4)) continue
    // The rest of a line that a missing sign or a wide space has broken.
    if (block.length === 1 && near.some(l => Math.abs(l.y - top) < 1 && l.size < size * 1.1 && (left ? l.x - right : x - l.right) < size * 3)) continue
    // A piece of a formula.
    if (known !== left && block.some(l => SIGNS.test(l.text))) continue
    // A strip that also holds lines of text, which end where the other text begins, is a column.
    const from = Math.min(...next.map(l => l.x)), to = Math.max(...next.map(l => l.right))
    if (sorted.some(l => !own.has(l) && !narrow(l) && over(l, x, right) && !over(l, from + 4, to - 4))) continue
    // The names of the rows of a table, one for each line beside them.
    if (left && block.length > 1 && block.filter(l => near.some(n => Math.abs(n.y - l.y) < 0.5)).length > block.length * 0.7 && !block.slice(1).every(l => /^[\p{Ll}(]/u.test(l.text))) continue
    const at = near.find(l => l.y <= top + size * 0.7 && next.includes(l)) ?? next.at(-1)!
    sides.push({ lines: block, at, left, sure: known === left }); block.forEach(l => taken.add(l))
  }
  return { text: lines.filter(l => !taken.has(l)), sides: sides.filter(s => !taken.has(s.at)) }
}

/** Signs that text does not have. */
const SIGNS = /[=≤≥≠≈≡∼∝<>+±×÷·√∑∏∫∂∇∞∈∉⊂⊆∪∩→←⇒↦∀∃|^\u{1D400}-\u{1D7FF}]/u
const NAMES = /\b(?:sin|cos|tan|tanh|exp|log|max|min|lim|sup|inf|arg|argmax|argmin|softmax|det|dim|mod|var|cov)\b/gi
/** Little words that sentences have, and formulas and charts do not. */
const PROSE = /\b(?:the|an?|is|are|was|be|and|for|with|of|to|in|by|on|at|as|from|let|that|this|these|can|we|has|have|where|whenever|when|there|such|use|then|which|it|its|if|any|all|so|not)\b/g
/** How much of a line is words, from 0 to 1. Scripts that join or stack letters count whole. */
const wordy = (text: string) => (text.replace(NAMES, '').match(/\p{Lo}|\p{L}{3,}/gu)?.join('').length ?? 0) / Math.max(1, text.replace(/\s/g, '').length)
/** A formula on a line of its own, or loose pieces of one, of a chart or of a table: true for each line that no one would read out. */
export function loose(column: Line[], body: number): boolean[] {
  const share = column.map(l => wordy(l.text)), big = (l: Line) => l.size >= body * 1.18 && /[\p{L}\p{N}]/u.test(l.text)
  const edge = Math.min(...column.map(l => l.x)), width = Math.max(...column.map(l => l.right)) - edge
  const odd = column.map((l, i) => {
    if (share[i]! >= 0.5 || big(l)) return false
    // A sentence with a good deal of mathematics in it is still a sentence.
    const little = l.text.match(PROSE)?.length ?? 0
    if (little > 1 || (little && share[i]! >= 0.35) || (share[i]! >= 0.25 && l.x - edge < body * 2.5 && l.right - edge > width * 0.9)) return false
    const above = column.slice(Math.max(0, i - 3), i).findLast((o, k, all) => wordy(o.text) >= 0.5 && all.length - k <= 3)
    // The end of a paragraph can be "k = 5." It follows closely, and starts where lines start.
    if (above && above.right - above.x > width * 0.4 && above.y - l.y > 0 && above.y - l.y < body * 1.45 && l.size > above.size * 0.95 && l.x - above.x < body * 2.5 && !(SIGNS.test(l.text) && l.x - above.x > body * 1.2)) return false
    // "Oh!" and "No." are what people say in stories. Stars divide them.
    if (l.size > body * 0.9 && !SIGNS.test(l.text) && (/^[^\d]*\p{L}{2}[^\d]*[.!?…]["”’')]*$/u.test(l.text) || /^[*•\s–—-]+$/.test(l.text))) return false
    // The number of a heading, printed apart from its words.
    if (column.some((o, k) => k !== i && Math.abs(k - i) < 3 && Math.abs(o.y - l.y) < 1 && o.x > l.x && share[k]! >= 0.7 && !SIGNS.test(l.text))) return false
    return share[i]! < 0.15 || SIGNS.test(l.text) || l.size < body * 0.9
  })
  // A page number, "No." or "* * *" by itself is not a formula. There is a sign, or there are several.
  const cluster = (i: number) => { let n = 0; for (let k = Math.max(0, i - 6); k <= Math.min(column.length - 1, i + 6); k++) if (odd[k]) n++; return n }
  const sure = odd.map((o, i) => o && ((/[=≤≥≈∑∫∏√]/.test(column[i]!.text) && column[i]!.text.length > 4) || cluster(i) >= 3))
  // Words between such pieces are the labels of a chart, or "if" and "where" inside a formula.
  // "Now we compute" between two formulas is still something to say.
  const says = (l: Line) => l.size > body * 0.95 && (l.text.match(/\p{L}{2,}/gu)?.length ?? 0) >= 3 && l.text.toLowerCase().match(PROSE)
  return sure.map((s, i) => s || (!says(column[i]!) && !!sure[i - 1] && !!sure[i + 1] && !big(column[i]!) && column[i]!.right - column[i]!.x < width * 0.4 && !/[.!?:,;]$/.test(column[i]!.text)))
}

const SYMBOL = '[*∗†‡§¶]', ALONE = new RegExp(`^(?:\\d{1,3}|${SYMBOL}{1,2})$`), MARKED = new RegExp(`^(?:(\\d{1,3})\\s?(?=[\\p{L}“"‘(])|${SYMBOL}{1,2}\\s?(?=\\S))`, 'u')
/**
 * Footnotes are the last lines of a column, in smaller type, and begin with a number or a symbol.
 * `last` is the number of the note before, because a table can look the same but does not count on.
 * `open` is a note that was broken off, which goes on at the bottom of this column.
 */
export function footnotes(column: Line[], body: number, height: number, last: number, open?: Paragraph, join = hyphens([], false)): { text: Line[]; notes: string[]; numbers: number[]; last: number } {
  let from = column.length
  while (from > 0 && column[from - 1]!.size <= body * 0.95 && column[from - 1]!.y < height * 0.6) from--
  // Below a caption is still the picture's text, and its labels can begin with numbers too.
  from = Math.max(from, column.findLastIndex(l => /^(?:fig(?:ure|\.)|table|algorithm)\s?\d/i.test(l.text)) + 1)
  const notes: string[] = [], numbers: number[] = []; let first = -1
  // Small lines close together are one text, such as a caption that goes on. The first note stands apart.
  const apart = (i: number) => { const l = column[i]!, over = column.slice(0, i).findLast(o => o.x < l.right && o.right > l.x); return !over || over.size > body * 0.95 || over.y - l.y > l.size * 1.6 }
  for (let i = from; i < column.length; i++) {
    const text = column[i]!.text, alone = ALONE.test(text) && /\p{L}{3}/u.test(column[i + 1]?.text ?? ''), digits = alone ? /^\d+/.exec(text)?.[0] : MARKED.exec(text)?.[1], number = +(digits ?? 0)
    // Numbers go up by one, start again on each page, or miss a few that were not found.
    const starts = (first >= 0 || apart(i)) && (alone || MARKED.test(text)) && (digits === undefined || number === 1 || (number > last && number <= last + 4))
    if (starts) { if (first < 0) first = i; if (number) numbers.push(last = number); notes.push(digits && !alone ? `${digits} ${text.slice(digits.length).trim()}` : text) } else if (first >= 0 || (open && /^\p{Ll}/u.test(text))) { if (first < 0) first = i; if (notes.length) notes.push(join(notes.pop()!, text)); else open!.text = join(open!.text, text) }
  }
  return first < 0 ? { text: column, notes, numbers, last } : { text: column.slice(0, first), notes, numbers, last }
}

/** Parts of a page that stand beside each other, each with its title. A pair inside one column is found when that column is read. */
function areas(all: Page): Area<Line>[] {
  const page = { ...all, lines: all.lines.filter(l => !l.note) }, found = pairs(page.lines); if (found.length < 2) return found
  const whole = [{ lines: page.lines, side: false }], columns = readingOrder(page.lines, page.width), wide = (all: Line[]) => Math.max(...all.map(l => l.right)) - Math.min(...all.map(l => l.x))
    if (columns.some(c => wide(c) < wide(page.lines) * 0.6 && pairs(c).length > 1)) return whole
  // Where the columns of the page part them already, nothing else is needed, unless a table in one of them would be taken for one across the page.
  const beside = found.filter(a => a.side), mixed = (all: Line[]) => beside.filter(a => all.some(l => a.lines.includes(l))).length > 1
  // A line that had to be cut went over both.
  const own = new Set(page.lines); if (beside.some(a => a.lines.some(l => !own.has(l)))) return found
  // Neither may a side be left and come back.
  const turns = columns.flatMap(c => { const k = beside.findIndex(a => a.lines.includes(c[0]!)); return k < 0 ? [] : [k] }), back = turns.some((k, i) => i > 0 && k !== turns[i - 1] && turns.slice(0, i).includes(k))
  return back || columns.some(mixed) || grids(page.lines, true).some(g => mixed(g.lines) || beside.some(a => a.lines.includes(g.lines[0]!))) ? found : whole
}
/** The tables that are looked for before the columns are. */
const across = (parts: Area<Line>[], before?: Pick<Grid<Line>, 'columns'>) => parts.flatMap(({ lines, side }, i) => grids(lines, !side, i ? undefined : before, side))

export function layoutToSections(pages: Page[], outline: { title: string; page: number }[], title: string, tried = false, read = 0): { sections: RawSection[]; warnings: string[]; unread?: number } {
  const warnings: string[] = []
  if (!read) {
    // Books for two sides have the margin on the left of one page and on the right of the next.
    const plain = pages.filter(p => !p.rules), sides = [0, 1].map(k => textEdges(plain.filter(p => p.number % 2 === k)))
    for (const p of plain) { const at = textEdges([p]) ?? sides[p.number % 2]; if (!at) continue; const { lines, notes } = marginal(p.lines, p.width, at); if (notes.size || lines.length > p.lines.length) p.lines = lines.map(l => notes.has(l) ? { ...l, note: true } : l) }
  }
  // Running headers and footers: same words, ignoring digits, in the margins of several pages.
  const margin = (l: Line, p: Page) => l.y > p.height * 0.9 || l.y < p.height * 0.1
  // Some pages have wide margins, and the header is only the first rows.
  const outer = new Map(pages.map(p => { const ys = [...new Set(p.lines.map(l => Math.round(l.y)))].sort((a, b) => b - a); return [p.number, { top: ys[2] ?? Infinity, bottom: ys.at(-1) ?? -Infinity, rows: ys.length }] as const }))
  const edge = (l: Line, p: Page) => { const o = outer.get(p.number)!; return margin(l, p) || (o.rows > 8 && (Math.round(l.y) >= o.top || Math.round(l.y) <= o.bottom)) }
  const shape = (l: Line) => l.text.replace(/\d+/g, '#').replace(/\bpage [ivxlc]+$/i, 'page #').toLowerCase()
  const seen = new Map<string, number>()
  for (const page of pages) for (const s of new Set(page.lines.filter(l => margin(l, page)).map(shape))) seen.set(s, (seen.get(s) ?? 0) + 1)
  // Outside the margins it has to be words, at the same height, on at least every other page of a stretch. The first row of a table that happens to open several pages is not that.
  const places = new Map<string, number[]>()
  for (const [i, page] of pages.entries()) for (const l of page.lines) if (edge(l, page) && !margin(l, page) && /\p{L}{3}/u.test(l.text)) { const key = `${shape(l)}@${Math.round(l.y / 4)}`, at = places.get(key) ?? []; if (at.at(-1) !== i) at.push(i); places.set(key, at) }
  const running = new Set([...places].filter(([, at]) => at.length >= 4 && at.length >= (at.at(-1)! - at[0]! + 1) * 0.45).map(([key]) => key))
  const repeats = (l: Line) => [-1, 0, 1].some(d => running.has(`${shape(l)}@${Math.round(l.y / 4) + d}`))
  // The whole row has to be repeated words or a page number.
  const header = (l: Line, p: Page) => { if (!edge(l, p)) return false; const row = p.lines.filter(o => Math.abs(o.y - l.y) < 4); return row.some(repeats) && row.every(o => repeats(o) || /^(\d+|[ivxlc]+)$/i.test(o.text)) }
  // A chapter of a few pages repeats its title once or twice only. The size of the text and the titles in the book say what such a line is.
  const inSize = new Map<number, number>(); for (const p of pages) for (const l of p.lines) { const s = Math.round(l.size * 2) / 2; inSize.set(s, (inSize.get(s) ?? 0) + l.text.length) }
  const usual = [...inSize].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 10
  const changing = read ? new Set<Line>() : heads(pages, outline.map(o => o.title), usual)
  let skipped = 0, open: Pick<Grid<Line>, 'columns'> | undefined
  // The names of the columns at the top of a page are not a header, a year among them is not a page number, and rows can go on from the page before.
  const rows = new Map(read ? [] : pages.map(p => {
    const all = across(areas(p), open), end = all.at(-1), names = stub(p.lines); open = names ?? (end && p.lines.filter(l => l.y < end.low - 2 && !end.lines.includes(l)).length < 3 ? end : undefined)
    return [p.number, new Set([...names?.lines ?? [], ...all.flatMap(g => g.lines.filter(a => g.goesOn || g.lines.filter(b => Math.abs(a.y - b.y) < 2).length > 2 || a.y < g.y - 2))])] as const
  }))
  // A footnote's own number, tiny and just before its first line, is not a page number.
  const marks = (l: Line, p: Page) => p.lines.some(m => m.size > l.size * 1.2 && m.x >= l.right - 1 && m.x - l.right < l.size * 1.5 && Math.abs(m.y - l.y) < m.size)
  const kept = pages.map(page => ({ ...page, lines: page.lines.filter(l => {
    if (rows.get(page.number)?.has(l)) return true
    if (/^[—–_-]{4,}$/.test(l.text)) return false
    // The titles of tables and pictures at the top of several pages are alike but for their numbers, and so are the notes below them.
    if (CAPTION.test(l.text) || PICTURE.test(l.text) || (/^(?:notes?|sources?)\s?:/i.test(l.text) && page.lines.some(o => CAPTION.test(o.text) || PICTURE.test(o.text)))) return true
    // What stands in a box of a form is not a header, though each copy of the form has it.
    if (page.rules?.down.some(r => r.to - r.from > 14 && r.from < l.y + l.size * 0.4 && r.to > l.y + l.size * 0.2)) return true
    // The number of a line of a form, near the bottom.
    if (page.rules && /^\d{1,2}[a-z]?$/.test(l.text) && page.lines.some(o => o.x >= l.right && o.x - l.right < l.size * 5 && Math.abs(o.y - l.y) < 2 && /\p{L}{3}/u.test(o.text))) return true
    const drop = !marks(l, page) && (changing.has(l) || header(l, page) || margin(l, page) && ((seen.get(shape(l)) ?? 0) >= Math.min(3, Math.max(2, pages.length)) || /^(page\s*)?[-–—\s]*(\d+|[ivxlc]+)[-–—\s]*(of \d+)?$/i.test(l.text)))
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

  const joined = hyphens(function* () { for (const p of kept) for (const l of p.lines) yield l.text }(), false)
  // Notes in a margin stand in the same place on many pages, also next to a heading or a short line. The last column of a table is as large as the rest of it.
  const counts = new Map<string, number>()
  for (const p of kept) if (!p.rules) for (const s of besides(p.lines, p.width).sides) if (s.left || s.lines[0]!.size <= s.at.size * 0.92) { const key = stripOf(Math.min(...s.lines.map(l => l.x)), s.left); counts.set(key, (counts.get(key) ?? 0) + 1) }
  const strips = new Set([...counts].filter(([, n]) => n >= 3).map(([key]) => key))
  const paragraphs: Paragraph[] = []
  // A note waits for the end of the paragraph that runs around it, often on the next page.
  const waiting: Paragraph[] = []; let noted = 0, before: Paragraph | undefined
  // The names of the columns can be alone at the bottom of a page. They go to the rest of their table.
  if (!read) for (const [i, page] of kept.entries()) {
    const next = kept[i + 1], names = next?.number === page.number + 1 ? stub(page.lines)?.lines : undefined; if (!next || !names || grids(page.lines, true).some(g => g.lines.some(l => names.includes(l)))) continue
    const top = Math.max(...next.lines.map(l => l.y)), low = Math.min(...names.map(l => l.y)), inside = new Set(names), moved = names.map(l => ({ ...l, y: l.y - low + top + l.size * 2 })), lines = [...moved, ...next.lines]
    if (!grids(lines, true).some(g => moved.slice(1).every(l => g.lines.includes(l)) && g.lines.length > moved.length + 1)) continue
    page.lines = page.lines.filter(l => !inside.has(l)); next.lines = lines
  }
  let ending: { grid: Grid<Line>; table: Paragraph; page: number } | undefined
  for (const page of kept) {
    // The numbered lines of a form are there to be read, however much they look like a table.
    const asked = (g: Grid<Line>) => (!page.rules || !numbered(g.lines)) && !torn(g, page.lines)
    let firstOnPage = true; const from = paragraphs.length ? paragraphs.length - 1 : 0, numbers = new Set<number>()
    // A table across the page is one piece, wherever the columns are. The others are looked for in each column.
    const divided: Area<Line>[] = read || page.rules ? [{ lines: page.lines, side: false }] : areas(page), whole = read ? [] : across(divided, ending?.page === page.number - 1 ? ending.grid : undefined).filter(asked), inWhole = new Set(whole.flatMap(g => g.lines)), stand = whole.map((g): Line => ({ text: g.text, x: g.x, right: g.right, y: g.y, size: body, grid: g }))
    const flat = page.lines.filter(l => !inWhole.has(l)), named = read || !page.art ? new Map<Line, Line[]>() : labels(flat, page.art, body), inPicture = new Set([...named.values()].flat())
    for (const [title, own] of named) title.labels = own.map(l => l.text).join(' ')
    const text: Line[] = [], sides: Side[] = [], standing = new Map<Line, Side[]>(), columns: Line[][] = [], form = page.rules && boxes([...flat.filter(l => !inPicture.has(l)), ...stand], page.rules)
    // A note in the margin goes with the part it is next to.
    const nearest = (n: Line) => divided.map(({ lines }, k) => [Math.min(...lines.map(l => Math.abs(l.y - n.y) + Math.max(0, l.x - n.right, n.x - l.right) / 10)), k] as const).sort((a, b) => a[0] - b[0])[0]![1]
    // Each box of a form is read by itself.
    const order = divided.length > 1 && !form ? divided.map(({ lines }, k) => { const own = new Set([...lines, ...flat.filter(l => l.note && nearest(l) === k)]); return { lines: [...flat.filter(l => own.has(l) && !inPicture.has(l)), ...stand.filter((_, i) => own.has(whole[i]!.lines[0]!))], pictured: [...inPicture].filter(l => own.has(l)), label: false } }) : undefined
    for (const part of form ?? order ?? [{ lines: [...flat.filter(l => !inPicture.has(l)), ...stand], label: false }]) {
      const into = new Map<Line, Line>(), rowed = !!form && !part.label && numbered(part.lines); if (form && !part.label) part.lines = choices(part.lines, page.rules!, into)
      const own = part.label || rowed || part.lines.some(l => l.choice) ? { text: part.lines, sides: [] } : besides(part.lines, page.width, strips)
      if (form) { for (const c of rowed ? [own.text] : readingOrder(own.text, page.width)) columns.push(inOrder({ lines: c, label: part.label }, page.rules!, into)); for (const s of own.sides) s.at = into.get(s.at) ?? s.at }
      else if ('pictured' in part) columns.push(...readingOrder([...own.text, ...part.pictured as Line[]], page.width))
      text.push(...own.text); sides.push(...own.sides)
    }
    for (const s of sides) standing.set(s.at, [...standing.get(s.at) ?? [], s])
    // Labels in the size of the text come before what they stand next to. Notes in small type wait for the end of the paragraph, like footnotes.
    const place = (side: Side, starts: boolean) => {
      const said = side.lines.map(l => l.text).reduce((a, b) => joined(a, b)), size = Math.max(...side.lines.map(l => l.size)), small = size <= body * 0.92 && (size <= side.at.size * 0.92 || (side.sure && !side.left)), digits = small ? /^(\d{1,3})\s?(?=[\p{L}“"‘(])/u.exec(said)?.[1] : undefined
      if (digits) numbers.add(+digits)
      const p: Paragraph = { text: said, size, page: page.number, ...(small ? { kind: 'note' as const } : {}) }
      if (side.left && starts && !small) { paragraphs.push(...waiting.splice(0), p); return true }
      waiting.push(p); return false
    }
    // What stands in a picture still shows where the columns are.
    for (const every of (form ? columns : order ? columns : readingOrder([...text, ...inPicture], page.width)).flatMap(c => read || form ? [c] : pairs(c).map(a => a.lines))) {
      const lines = every.filter(l => !inPicture.has(l)); if (!lines.length) continue
      const own = read ? [] : grids(lines.filter(l => !l.grid)).filter(asked), inOwn = new Map(own.flatMap(g => g.lines.map((l, i) => [l, i ? undefined : g] as const)))
      const all = lines.flatMap((l): Line[] => { if (!inOwn.has(l)) return [l]; const g = inOwn.get(l); return g ? [{ text: g.text, x: g.x, right: g.right, y: g.y, size: body, grid: g }] : [] })
      const { text: kept, notes, numbers: found, last: counted } = form ? { text: all, notes: [], numbers: [], last: noted } : footnotes(all, body, page.height, noted, before && page.number - before.page < 2 && /[\p{Ll},-]$/u.test(before.text) && !/:\/\/\S*$/.test(before.text) ? before : undefined, joined); noted = counted; found.forEach(n => numbers.add(n))
      // A scan has specks and misread letters, which look much the same.
      const plain = kept.filter(l => !l.grid), parts = read ? [] : loose(plain, body), odd = new Set(plain.filter((l, i) => l.aside ?? parts[i])), column = plain.filter(l => !odd.has(l))
      const edge = Math.min(...column.map(l => l.x)), rightEdge = Math.max(...column.map(l => l.right))
      const spaces = (all: Line[]) => all.slice(1).map((l, i) => all[i]!.y - l.y).filter(g => g > 0).sort((a, b) => a - b), usual = order ? spaces(column.filter(l => Math.abs(l.size - body) < body * 0.1)) : [], gaps = usual.length > 3 ? usual : spaces(column)
      const leading = gaps[Math.floor(gaps.length / 3)] ?? body * 1.2
      let i = 0, piece: Paragraph | undefined
      kept.forEach(line => {
        if (line.grid) {
          const g = line.grid, table: Paragraph = { text: g.text, size: body, page: page.number, kind: 'table', header: g.header, brief: !!g.bare && g.columns.length < 4 && g.text.split('\n').length * g.columns.length <= 24 }; piece = undefined
          if (g.goesOn && ending) { const [names] = ending.table.text.split('\n', 1), rest = g.text.split('\n'); ending.table.brief = false; ending.table.text += `\n${(rest[0] === names ? rest.slice(1) : rest).join('\n')}`; ending = { ...ending, grid: g, page: page.number } } else { waiting.push(table); ending = { grid: g, table, page: page.number } }
          // Only a table at the bottom of the page can go on. Small print may stand below it.
          if (page.lines.some(l => l.y < g.low - 2 && l.size > body * 0.92 && !g.lines.includes(l))) ending = undefined
          return
        }
        const beside = standing.get(line) ?? []; standing.delete(line)
        if (odd.has(line)) { for (const s of beside) place(s, false); if (piece && waiting.at(-1) === piece) piece.text += ` ${line.text}`; else waiting.push(piece = { text: line.text, size: body, page: page.number, kind: 'formula' }); return }
        piece = undefined; if (line.labels) { waiting.push({ text: line.labels, size: body, page: page.number, kind: 'formula' }); named.delete(line) }
        const previous = column[i++ - 1], last = paragraphs.at(-1)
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
        if (/^[•▪◦‣●■]\s/.test(line.text) || line.fresh) join = false; else if (line.fresh === false && last) join = true
        const labels = beside.filter(s => s.left && (!join || ended)), later = beside.filter(s => !labels.includes(s))
        if (labels.map(s => place(s, true)).some(Boolean)) join = false
        if (join && last) last.text = joined(last.text, line.text)
        else { paragraphs.push(...waiting.splice(0), { text: line.text, size: line.size, page: page.number }) }
        for (const s of later) place(s, false)
        firstOnPage = false
      })
      waiting.push(...notes.map(text => ({ text, size: body, page: page.number, kind: 'note' as const })))
      if (notes.length) before = waiting.at(-1)
    }
    for (const s of [...standing.values()].flat()) place(s, false)
    for (const l of named.keys()) waiting.push({ text: l.labels!, size: body, page: page.number, kind: 'formula' })
    for (const p of paragraphs.slice(from)) p.text = settle(p.text, numbers)
  }

  paragraphs.push(...waiting); for (const p of paragraphs) p.text = settle(p.text, new Set())

  const isHeading = (p: Paragraph) => !p.kind && p.size >= body * 1.18 && p.text.length < 200
  const headingSizes = [...new Set(paragraphs.filter(isHeading).map(p => Math.round(p.size)))].sort((a, b) => b - a)
  const blocks: RawBlock[] = paragraphs.map(p => p.kind ? { kind: p.kind, text: p.text, page: p.page, ...(p.header ? { header: true } : {}), ...(p.brief ? { brief: true } : {}) } : isHeading(p)
    ? { kind: 'heading', text: p.text, level: Math.min(6, headingSizes.indexOf(Math.round(p.size)) + 1), page: p.page }
    : /^[•▪◦‣●■]\s*/.test(p.text) ? { kind: 'listItem', text: p.text.replace(/^[•▪◦‣●■]\s*/, ''), page: p.page } : { kind: 'paragraph', text: p.text, page: p.page })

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

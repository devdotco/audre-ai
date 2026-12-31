// SPDX-License-Identifier: AGPL-3.0-only
/** Lists of words in three columns or more, with no lines drawn between: what a paper is, who sends it, where it goes. */
import type { List } from './entries.ts'
import { grids, type Part } from './grid.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[]; grid?: unknown; note?: boolean; fresh?: boolean; aside?: boolean }
interface Row<L> { y: number; size: number; lines: L[]; parts: Part[] }
interface Strip { from: number; to: number }
interface Piece<L> { of: L; /** Its words, of a line that has some in other columns too. */ parts: Part[]; whole: boolean; y: number; size: number }
interface Cell<L> { column: number; pieces: Piece<L>[]; top: number; low: number }

type Found<L> = Pick<List<L>, 'take'> & { inside: Set<L>; below: L[] }

const WORDS = /\p{L}{3}/u, SMALL = /^[\p{Ll},;)]/u, COUNTER = /^\(?(?:\d{1,2}|[a-z])[.)]$/i, BARE = /^[\p{N}\s.,/%–-]+$/u, SIGN = /^[^\p{L}\d]+$/u, BULLET = /^[•▪◦‣●■–-]$/
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0

/**
 * Each entry from left to right, every cell to its end before the next. What is above and below the list comes back
 * as it was. Undefined when there is no such list. The cells of an entry stand side by side with white above and
 * below all of them, which the paragraphs of a text in columns do not.
 */
export function lists<L extends Spot>(lines: L[]): Found<L> | undefined {
  if (lines.length < 6 || lines.length > 600) return undefined
  const rows: Row<L>[] = []
  for (const l of [...lines].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const parts = l.parts?.length ? l.parts : [{ text: l.text, x: l.x, right: l.right }], row = rows.at(-1)
    if (row && row.y - l.y < 2.2) { row.lines.push(l); row.parts.push(...parts); row.size = Math.max(row.size, l.size) } else rows.push({ y: l.y, size: l.size, lines: [l], parts: [...parts] })
  }
  for (const r of rows) r.parts.sort((a, b) => a.x - b.x)
  let tried = 0
  for (const [i, first] of rows.entries()) {
    if (first.parts.length < 3 || tried > 40) continue
    // White strips that go down from here, and where one of them ends.
    let strips = first.parts.slice(1).map((p, k): Strip => ({ from: first.parts[k]!.right, to: p.x })).filter(s => s.to - s.from > first.size * 0.5); const ends: { end: number; strips: Strip[] }[] = []
    if (strips.length < 2) continue
    // Cells in the middle of a tall entry can stand on either side of the first line with several.
    strips = [{ from: -1e4, to: first.parts[0]!.x }, ...strips, { from: Math.max(...first.parts.map(p => p.right)), to: 1e4 }]
    let end = i + 1
    for (; end < rows.length; end++) {
      const row = rows[end]!, next = row.lines.some(l => l.grid) ? [] : clear(strips, row)
      if (next.length < strips.length) ends.push({ end, strips })
      if (within(next).length < 2) break
      strips = next
    }
    if (end === rows.length) ends.push({ end, strips })
    for (const e of ends.reverse()) if (e.end - i > 3) { tried++; const found = listIn(rows, i, e.end, within(e.strips)); if (found) return found }
  }
  return undefined
}

const within = (strips: Strip[]) => strips.filter(s => s.from > -1e4 && s.to < 1e4)

/** What is left of the strips below a row. Words in the middle of one divide it. */
function clear<L>(strips: Strip[], row: Row<L>): Strip[] {
  let out = strips
  for (const p of row.parts) out = out.flatMap(s => p.right <= s.from || p.x >= s.to ? [s] : [{ from: s.from, to: p.x }, { from: p.right, to: s.to }].filter(n => n.to - n.from > row.size * 0.5))
  return out
}

function listIn<L extends Spot>(rows: Row<L>[], from: number, end: number, strips: Strip[]): Found<L> | undefined {
  const count = strips.length + 1, at = (x: number) => strips.filter(s => x >= s.to - 0.5).length
  const piecesOf = (row: Row<L>) => row.lines.flatMap(l => {
    const parts = l.parts?.length ? l.parts : [{ text: l.text, x: l.x, right: l.right }], by = new Map<number, Part[]>()
    for (const p of parts) by.set(at(p.x), [...(by.get(at(p.x)) ?? []), p])
    return [...by].map(([column, own]) => ({ column, piece: { of: l, parts: own, whole: by.size === 1, y: l.y, size: l.size } as Piece<L> }))
  })
  const columns: Piece<L>[][] = Array.from({ length: count }, () => []); for (const r of rows.slice(from, end)) for (const { column, piece } of piecesOf(r)) columns[column]!.push(piece)
  const gaps = columns.flatMap(c => c.slice(1).map((p, i) => c[i]!.y - p.y)).filter(g => g > 2.2).sort((a, b) => a - b), size = middle(columns.flat().map(p => p.size)), pitch = gaps.find(g => g > size * 0.9) ?? 0
  if (!pitch || pitch > size * 1.7) return undefined
  const apart = Math.max(pitch * 1.15, pitch + 1.5)
  // It can begin higher: where cells stand in the middle of the longest, no line may have a word of each.
  const mostly = (column: number, test: RegExp) => columns[column]!.filter(p => test.test(p.parts.map(o => o.text).join(' '))).length > columns[column]!.length * 0.6
  if (columns.some((c, k) => c.length > 3 && mostly(k, BARE) && !mostly(k, COUNTER))) return undefined
  // Numbers inside begin another list, which stands beside the first and is read after it.
  const blocks = [0, ...columns.map((_, k) => k).filter(k => mostly(0, COUNTER) && k > 0 && k < count - 1 && mostly(k, COUNTER))]
  const entry = (low: number) => { let top = low; while (top > 0 && rows[top - 1]!.y - rows[top]!.y < apart) top--; const own = rows.slice(top, low + 1); return own.some(r => r.lines.some(l => l.grid) || clear(strips, r).length < strips.length) ? undefined : { top, own } }
  for (let next = entry(from), first = true; next; first = false, next = from > 0 && rows[from - 1]!.y - rows[from]!.y < size * 4 ? entry(from - 1) : undefined) {
    if (!first && new Set(next.own.flatMap(r => r.parts.map(p => at(p.x)))).size < (blocks.length > 1 ? 2 : Math.max(2, count * 0.6))) break
    for (const r of (first ? next.own.slice(0, -1) : next.own).reverse()) for (const { column, piece } of piecesOf(r)) columns[column]!.unshift(piece)
    from = next.top
  }
  const cells = columns.flatMap((c, column) => c.reduce<Cell<L>[]>((out, p) => { const last = out.at(-1); if (last && last.low - p.y < apart) { last.pieces.push(p); last.low = p.y } else out.push({ column, pieces: [p], top: p.y, low: p.y }); return out }, []))
  // Cells that share a height are of one entry.
  const entries: { cells: Cell<L>[]; low: number }[] = []
  for (const c of cells.sort((a, b) => b.top - a.top || a.column - b.column)) { const last = entries.at(-1); if (last && c.top > last.low - 2.2) { last.cells.push(c); last.low = Math.min(last.low, c.low) } else entries.push({ cells: [c], low: c.low }) }
  const text = (c: Cell<L>) => c.pieces.flatMap(p => p.parts.map(o => o.text)).join(' '), of = (column: number) => cells.filter(c => c.column === column)
  if (entries.length < 3) return undefined
  // In columns of text a paragraph stands beside the end of one and the beginning of another.
  const single = entries.filter(e => new Set(e.cells.map(c => c.column)).size === e.cells.length); if (single.length < entries.length * 0.8) return undefined
  if (entries.filter(e => e.cells.length > count * 0.6).length < entries.length * 0.6 || !entries.some(e => e.cells.some(c => c.pieces.length > 1))) return undefined
  // Two lists with bullets are parts of cells, not rows. One is a list as any other.
  if (mostly(0, BULLET) || columns.filter((_, k) => mostly(k, BULLET) || of(k).filter(c => /^[•▪◦‣●■]/.test(text(c))).length > of(k).length * 0.4).length > 1) return undefined
  // Titles in larger type, each over a text of its own.
  const large = entries.map(e => middle(e.cells.map(c => c.pieces[0]!.size))); if (large.slice(1).filter((n, i) => large[i + 2]! < n * 0.93).length > 1 || (large.length < 6 && large.slice(1).some((n, i) => large[i + 2]! < n * 0.93))) return undefined
  // A cell that goes on in the next is a paragraph of text, which something else stands beside.
  if (columns.some((_, k) => { const own = of(k); return own.some((c, i) => i > 0 && (/\p{L}-$/u.test(text(own[i - 1]!)) || (own[i - 1]!.pieces.length > 1 && !/[.!?:;]$/.test(text(own[i - 1]!)))) && SMALL.test(text(c))) })) return undefined
  // Bullets and numbers inside stand after short names, or in the second column of a page of text.
  const wide = (k: number) => { const all = columns[k]!.flatMap(p => p.parts); return Math.max(...all.map(p => p.right)) - Math.min(...all.map(p => p.x)) }
  if (columns.some((_, k) => k > 0 && k < count - 1 && (mostly(k, BULLET) || (blocks.length < 2 && mostly(k, COUNTER))) && wide(k - 1) > wide(k + 1) * 0.7)) return undefined
  // A sentence that began above, or goes on below, is of a text.
  if (entries[0]!.cells.some(c => SMALL.test(text(c))) || (rows[end] && rows[end - 1]!.y - rows[end]!.y < apart)) return undefined
  // Text beside a table goes on from one cell to the next, and columns of numbers are a table or the contents of a book.
  if (columns.some((_, k) => { const own = of(k); return own.length > 2 && own.filter(c => SMALL.test(text(c))).length > own.length * 0.35 || (own.filter(c => BARE.test(text(c)) && !COUNTER.test(text(c))).length > own.length * 0.5) })) return undefined
  if (cells.filter(c => c.pieces.length > 14).length || cells.filter(c => SMALL.test(text(c))).length > cells.length * 0.3) return undefined
  // A name can stand beside several things that are said of it.
  if (Array.from({ length: count }, (_, k) => of(k)).some((own, k) => { const xs = own.map(c => c.pieces[0]!.parts[0]!.x), x = k ? Math.min(...xs) : middle(xs); return own.length < Math.max(2, entries.length * (k ? 0.4 : 0.15)) || own.filter(c => Math.abs(c.pieces[0]!.parts[0]!.x - x) < 3).length < own.length * 0.6 })) return undefined
  if (Array.from({ length: count }, (_, k) => of(k)).filter(own => own.filter(c => WORDS.test(text(c))).length > own.length * 0.6).length < 2) return undefined
  const inside = new Set(rows.slice(from, end).flatMap(r => r.lines)), above = rows.slice(0, from).flatMap(r => r.lines), below = rows.slice(end).flatMap(r => r.lines)
  if (grids(rows.flatMap(r => r.lines)).some(g => g.lines.some(l => inside.has(l)))) return undefined
  return { inside, below, take: () => {
    const made = new Map<Piece<L>, L>(), used = new Set<L>(), kept = new Map([...inside].map(l => [l, { ...l }]))
    for (const c of columns) for (const p of c) {
      if (p.whole) { made.set(p, p.of); continue }
      const own = { text: p.parts.map(o => o.text).join(' '), x: p.parts[0]!.x, right: Math.max(...p.parts.map(o => o.right)), parts: p.parts }
      made.set(p, used.has(p.of) ? { ...kept.get(p.of)!, ...own } : Object.assign(p.of, own)); used.add(p.of)
    }
    // The number of an entry is said with its words, and so is a sign between a name and what it means.
    const signs = columns.map((_, k) => mostly(k, SIGN)), numbers = columns.map((_, k) => mostly(k, COUNTER)), read: { cell: boolean; lines: L[] }[] = []
    for (const [b, start] of blocks.entries()) for (const e of entries) {
      // Several things that are said of one name are each read whole.
      const some = e.cells.filter(c => c.column >= start && c.column < (blocks[b + 1] ?? count)), twice = new Set(some.map(c => c.column)).size < some.length
      const own = some.sort((a, b) => twice && a.column > start && b.column > start && Math.abs(a.top - b.top) > 2.2 ? b.top - a.top : a.column - b.column || b.top - a.top)
      for (const [i, c] of own.entries()) { const last = own[i - 1], goesOn = !!last && last.column === c.column - 1 && ((signs[c.column] && !BULLET.test(text(c))) || signs[last.column] || (numbers[last.column] && COUNTER.test(text(last)))); read.push({ cell: true, lines: c.pieces.map((p, k) => { const line = made.get(p)!; line.fresh = !k && !goesOn; line.aside ??= false; return line }) }) }
    }
    return [...(above.length ? [{ lines: above, cell: false }] : []), ...read, ...(below.length ? [{ lines: below, cell: false }] : [])]
  } }
}

/** The lines of a page that are in such lists. None of them is a note or a label beside the text. */
export function listed<L extends Spot>(lines: L[]): Set<L> {
  const all = new Set<L>(); let rest: L[] = lines
  for (let found = lists(rest); found; found = lists(rest = found.below)) for (const l of found.inside) all.add(l)
  return all
}

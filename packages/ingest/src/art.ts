// SPDX-License-Identifier: AGPL-3.0-only
import { CAPTION, grids, type Part } from './grid.ts'

export interface Box { x: number; y: number; right: number; top: number }
interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[] }

/** The title of a picture. "Figure 3 shows" is a sentence, and a list of figures has page numbers. */
export const PICTURE = /^(?:F(?:ig(?:ure|\.)?|IG(?:URE|\.)?)|C(?:hart|HART)|G(?:raph|RAPH)|E(?:xhibit|XHIBIT)|D(?:iagram|IAGRAM)|M(?:ap|AP)|P(?:late|LATE)|I(?:llustration|LLUSTRATION)|S(?:cheme|CHEME))\s?(?:[A-Z]{0,2}[-–.]?\d+(?:[-–.]\d+)*|[IVX]+)\s?(?:[A-Za-z]\b)?(?:[.:|–—-]|\s(?=[\p{Lu}(“"])|$)/u
const CELL = 6

type Mark = (box: Box, picture: boolean, path?: { points: ArrayLike<number>; filled: boolean; place: (x: number, y: number) => [number, number] }) => void
/** Goes through what is painted on a page, with its place on the page. */
function painted(ops: ArrayLike<number>, args: ArrayLike<unknown>, OPS: Record<string, number>, view: readonly number[], mark: Mark): void {
  const [left, bottom] = view as [number, number], stack: number[][] = []; let at = [1, 0, 0, 1, 0, 0]
  const by = (m: number[]) => { const [a, b, c, d, e, f] = at as [number, number, number, number, number, number]; at = [a * m[0]! + c * m[1]!, b * m[0]! + d * m[1]!, a * m[2]! + c * m[3]!, b * m[2]! + d * m[3]!, a * m[4]! + c * m[5]! + e, b * m[4]! + d * m[5]! + f] }
  const place = (x: number, y: number): [number, number] => [at[0]! * x + at[2]! * y + at[4]! - left, at[1]! * x + at[3]! * y + at[5]! - bottom]
  const box = (x0: number, y0: number, x1: number, y1: number): Box => { const all = [x0, x1].flatMap(x => [y0, y1].map(y => place(x, y))), xs = all.map(p => p[0]), ys = all.map(p => p[1]); return { x: Math.min(...xs), right: Math.max(...xs), y: Math.min(...ys), top: Math.max(...ys) } }
  const { save, restore, transform, constructPath, paintFormXObjectBegin, paintFormXObjectEnd, endPath, clip, eoClip } = OPS, images = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintSolidColorImageMask'].map(n => OPS[n])), fills = new Set(['fill', 'eoFill'].map(n => OPS[n]))
  for (let i = 0; i < ops.length; i++) {
    // A picture that was not opened leaves the place it was meant for: moved there, and nothing done.
    if (ops[i] === transform && ops[i + 1] === restore) { by(args[i] as number[]); if (Math.abs(at[0]!) + Math.abs(at[1]!) > 24 && Math.abs(at[2]!) + Math.abs(at[3]!) > 24) mark(box(0, 0, 1, 1), true); continue }
    const op = ops[i], arg = args[i] as unknown[] | null
    if (op === save) { if (stack.length < 500) stack.push(at) } else if (op === restore) at = stack.pop() ?? at
    else if (op === transform) by(arg as number[])
    else if (op === paintFormXObjectBegin) { stack.push(at); if (arg?.[0]) by(arg[0] as number[]) } else if (op === paintFormXObjectEnd) at = stack.pop() ?? at
    // A path that only cuts something off draws nothing.
    else if (op === constructPath) { const b = arg?.[2] as ArrayLike<number> | null, points = (arg?.[1] as ArrayLike<number>[] | undefined)?.[0]; if (b && arg![0] !== endPath && arg![0] !== clip && arg![0] !== eoClip) mark(box(b[0]!, b[1]!, b[2]!, b[3]!), false, points && { points, filled: fills.has(arg![0] as number), place }) }
    else if (images.has(op!)) mark(box(0, 0, 1, 1), true)
  }
}

/** Where a page is drawn on: lines, shapes and pictures that are close together count as one place. Rules and frames of the whole page do not count. */
export function drawn(ops: ArrayLike<number>, args: ArrayLike<unknown>, OPS: Record<string, number>, view: readonly number[]): Box[] {
  const [left, bottom] = view as [number, number], width = view[2]! - left, height = view[3]! - bottom, cols = Math.ceil(width / CELL) + 1, rows = Math.ceil(height / CELL) + 1
  if (!(cols > 1 && rows > 1 && cols * rows < 250_000)) return []
  const map = new Uint8Array(cols * rows); let work = 0
  painted(ops, args, OPS, view, box => {
    const a = Math.max(0, box.x), b = Math.min(width, box.right), c = Math.max(0, box.y), d = Math.min(height, box.top)
    if (!(b >= a && d >= c) || (b - a > width * 0.9 && d - c > height * 0.6)) return
    // A line down the whole page divides columns.
    if (b - a < 3 && d - c > height * 0.6) return
    const i0 = Math.floor(a / CELL), i1 = Math.min(cols - 1, Math.floor(b / CELL)), j1 = Math.min(rows - 1, Math.floor(d / CELL))
    for (let j = Math.floor(c / CELL); j <= j1 && work < 4e6; j++) { map.fill(1, j * cols + i0, j * cols + i1 + 1); work += 20 + (i1 - i0) / 8 }
  })
  // Pieces up to two cells apart belong together.
  const seen = new Uint8Array(map.length), found: Box[] = []
  for (let s = 0; s < map.length; s++) {
    if (!map[s] || seen[s]) continue
    const queue = [s]; seen[s] = 1; let i0 = cols, i1 = 0, j0 = rows, j1 = 0
    while (queue.length) {
      const c = queue.pop()!, i = c % cols, j = (c - i) / cols; i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j)
      for (let y = Math.max(0, j - 2); y <= Math.min(rows - 1, j + 2); y++) for (let x = Math.max(0, i - 2); x <= Math.min(cols - 1, i + 2); x++) { const n = y * cols + x; if (map[n] && !seen[n]) { seen[n] = 1; queue.push(n) } }
    }
    const box = { x: i0 * CELL, y: j0 * CELL, right: (i1 + 1) * CELL, top: (j1 + 1) * CELL }
    if (box.right - box.x >= 36 && box.top - box.y >= 24) found.push(box)
  }
  return found
}

/** A line that is drawn: `at` is its height or its place from the left, and it goes from `from` to `to`. */
export interface Rule { at: number; from: number; to: number }
export interface Rules { across: Rule[]; down: Rule[]; /** Little squares to put a check in. */ checks: Box[]; /** How many places the file has to type in. */ fields?: number }
/** The straight lines on a page, with pieces that meet put together. */
export function rules(ops: ArrayLike<number>, args: ArrayLike<unknown>, OPS: Record<string, number>, view: readonly number[]): Rules {
  const across: Rule[] = [], down: Rule[] = [], checks: Box[] = []; let work = 0
  const line = (a: readonly [number, number], b: readonly [number, number]) => {
    if (++work > 20_000) return
    if (Math.abs(a[1] - b[1]) < 1.5 && Math.abs(a[0] - b[0]) > 3) across.push({ at: (a[1] + b[1]) / 2, from: Math.min(a[0], b[0]), to: Math.max(a[0], b[0]) })
    else if (Math.abs(a[0] - b[0]) < 1.5 && Math.abs(a[1] - b[1]) > 3) down.push({ at: (a[0] + b[0]) / 2, from: Math.min(a[1], b[1]), to: Math.max(a[1], b[1]) })
  }
  painted(ops, args, OPS, view, (box, picture, path) => {
    if (picture || !path) return
    const wide = box.right - box.x, high = box.top - box.y
    if (wide > 4 && wide < 16 && high > 4 && high < 16 && Math.abs(wide - high) < 2.5) { checks.push(box); return }
    // A thin filled shape is a line. A larger one is shading.
    if (path.filled) { if (Math.min(wide, high) < 3) line([box.x + (high > wide ? wide / 2 : 0), box.y + (high > wide ? 0 : high / 2)], [box.right - (high > wide ? wide / 2 : 0), box.top - (high > wide ? 0 : high / 2)]); return }
    // Numbers that say what to do, each with its points: move, line, two kinds of curve, and close.
    const p = path.points; let start: [number, number] = [0, 0], at = start
    for (let i = 0; i < p.length;) {
      const what = p[i++], n = what === 0 || what === 1 ? 2 : what === 2 ? 6 : what === 3 ? 4 : 0
      const to = n ? path.place(p[i + n - 2]!, p[i + n - 1]!) : start; i += n
      if (what === 0) start = to; else if (what === 1 || what === 4) line(at, to)
      at = to
    }
  })
  const join = (all: Rule[]) => {
    const out: Rule[] = []
    for (const r of all.sort((a, b) => Math.round(a.at) - Math.round(b.at) || a.from - b.from)) { const last = out.findLast((o, i) => i >= out.length - 4 && Math.abs(o.at - r.at) < 1.6 && r.from <= o.to + 3 && r.to >= o.from - 3); if (last) { last.to = Math.max(last.to, r.to); last.from = Math.min(last.from, r.from) } else out.push({ ...r }) }
    return out
  }
  const level = join(across), upright = join(down)
  return { across: level, down: [...upright, ...edges(level, upright)], checks }
}
/** Where many lines begin above each other, there is an edge, though nobody drew it: names stand to its left. */
function edges(across: Rule[], down: Rule[]): Rule[] {
  const out: Rule[] = [], left = Math.min(...across.map(r => r.from)); let open: Rule[] = []
  const close = () => { if (open.length > 3) { const at = open[0]!.from, from = open.at(-1)!.at - 14, to = open[0]!.at + 14; if (at > left + 20 && !down.some(d => Math.abs(d.at - at) < 4 && d.from < to && d.to > from)) out.push({ at: at - 0.5, from, to }) } open = [] }
  const long = across.filter(r => r.to - r.from > 200)
  for (const r of long.sort((a, b) => Math.round(a.from) - Math.round(b.from) || b.at - a.at)) { const last = open.at(-1); if (last && (Math.abs(last.from - r.from) > 1.2 || last.at - r.at > 60 || last.at < r.at)) close(); open.push(r) }
  close(); return out
}

const LITTLE = /\b(?:the|an?|is|are|was|were|and|for|with|of|to|in|by|on|that|this|which|it|or|as|at|from)\b/gi
/** The words of a picture: names of axes, a key, what is in the boxes of a diagram. Sentences are left alone, also where they stand in a shaded box. */
export function labels<L extends Spot>(lines: L[], art: readonly Box[], body: number): Map<L, L[]> {
  const out = new Map<L, L[]>(); if (!art.length || lines.length > 3000) return out
  const titles = lines.filter(l => PICTURE.test(l.text) && !/(?:\.\s?){4}/.test(l.text)); if (!titles.length) return out
  const count = (l: L) => l.text.split(/\s+/).length, over = (l: L, x: number, right: number) => Math.min(l.right, right) - Math.max(l.x, x)
  // Text: a line of some length with little words, a short sentence, an item of a list, or a line directly above or below one of these and set alike.
  const says = (l: L) => { const n = count(l), little = l.text.match(LITTLE)?.length ?? 0; return (n > 7 && little > 1) || (n > 9 && little > 0) || (n > 3 && /\p{L}{2}[.!?][”"’')]*$/u.test(l.text)) || /^[•▪◦‣●■]\s?\p{L}/u.test(l.text) }
  const text = new Set(lines.filter(l => says(l) || PICTURE.test(l.text) || CAPTION.test(l.text) || /^(?:notes?|sources?)\s?[:.]/i.test(l.text) || (l.size >= body * 1.18 && /\p{L}{2}/u.test(l.text))))
  const sorted = [...lines].sort((a, b) => b.y - a.y)
  for (let changed = true, round = 0; changed && round < 40; round++) { changed = false; for (const [i, l] of sorted.entries()) {
    if (text.has(l)) continue
    const from = sorted.findIndex(o => o.y - l.y < l.size * 1.7)
    for (let k = Math.max(0, from); k < sorted.length && l.y - sorted[k]!.y < l.size * 1.7; k++) { const o = sorted[k]!; if (k !== i && text.has(o) && Math.abs(o.y - l.y) > 2 && (o.y > l.y || count(l) > 3) && Math.abs(o.size - l.size) < 0.6 && Math.abs(o.x - l.x) < l.size * 2.2 && count(o) > 3 && o.size < body * 1.18) { text.add(l); changed = true; break } }
  } }
  const taken = new Set<L>()
  // A shape can reach further than what is seen of it, over the title too.
  const parts = art.flatMap(box => { const t = titles.find(t => over(t, box.x, box.right) > 0 && t.y > box.y + 12 && t.y < box.top - 12); return t ? [{ ...box, y: t.y + t.size }, { ...box, top: t.y - t.size * 0.4 }].filter(b => b.top - b.y > 24) : [box] })
  // Under a short title, a narrow picture can stand in the middle of the column.
  const under = (t: L, box: Box) => over(t, box.x, box.right) > 0 || (!titles.some(o => over(o, box.x, box.right) > 0 && Math.min(Math.abs(o.y - box.top), Math.abs(box.y - o.y)) < 90) && lines.some(l => Math.abs(l.x - t.x) < 6 && l.right > box.right - 6 && box.x > l.x - 6))
  for (const box of parts) {
    // The nearest title above or below, with no text between it and the picture.
    const near = titles.filter(t => under(t, box)).map(t => ({ t, gap: t.y >= (box.y + box.top) / 2 ? t.y - box.top : box.y - t.y })).filter(({ t, gap }) => gap < 90 && ![...text].some(l => l !== t && over(l, box.x, box.right) > 10 && !titles.includes(l) && (t.y > box.top ? l.y < t.y - t.size * 6 && l.y > box.top + 2 : l.y > t.y + 2 && l.y < box.y - 2))).sort((a, b) => a.gap - b.gap)[0]
    if (!near) continue
    // A frame around text is not a picture.
    const inside = lines.filter(l => l.x > box.x - 6 && l.right < box.right + 6 && l.y > box.y - 2 && l.y < box.top), size = (all: L[]) => all.reduce((n, l) => n + l.text.length, 0)
    // It can be a table too, with its own title.
    const title = lines.find(l => CAPTION.test(l.text) && over(l, box.x, box.right) > 0 && Math.min(Math.abs(l.y - box.top), Math.abs(box.y - l.y)) < 40)
    if (title && grids([title, ...inside.filter(l => l !== title)]).some(g => !g.bare && g.lines.length > inside.length * 0.6)) continue
    if (size(inside.filter(l => text.has(l))) > size(inside) * 0.35) continue
    // Names of axes stand just outside, and others just outside those.
    const area = { ...box }, own: L[] = []
    for (let more = true, round = 0; more && round < 6; round++) { more = false; for (const l of lines) {
      if (taken.has(l) || text.has(l)) continue
      const reach = l.size * 1.8; if (l.right < area.x - reach || l.x > area.right + reach || l.y > area.top + reach * 0.8 || l.y + l.size * 0.7 < area.y - reach) continue
      taken.add(l); own.push(l); more = true
      area.x = Math.min(area.x, l.x); area.right = Math.max(area.right, l.right); area.y = Math.min(area.y, l.y); area.top = Math.max(area.top, l.y + l.size * 0.7)
    } }
    if (own.length) out.set(near.t, [...out.get(near.t) ?? [], ...own])
  }
  return out
}

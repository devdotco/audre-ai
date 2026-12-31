// SPDX-License-Identifier: AGPL-3.0-only
import { CAPTION, grids, type Part } from './grid.ts'

export interface Box { x: number; y: number; right: number; top: number }
interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[] }

/** The title of a picture. "Figure 3 shows" is a sentence, and a list of figures has page numbers. */
export const PICTURE = /^(?:F(?:ig(?:ure|\.)?|IG(?:URE|\.)?)|C(?:hart|HART)|G(?:raph|RAPH)|E(?:xhibit|XHIBIT)|D(?:iagram|IAGRAM)|M(?:ap|AP)|P(?:late|LATE)|I(?:llustration|LLUSTRATION)|S(?:cheme|CHEME))\s?(?:[A-Z]{0,2}[-–.]?\d+(?:[-–.]\d+)*|[IVX]+)\s?(?:[A-Za-z]\b)?(?:[.:|–—-]|\s(?=[\p{Lu}(“"])|$)/u
const CELL = 6

/** Where a page is drawn on: lines, shapes and pictures that are close together count as one place. Rules and frames of the whole page do not count. */
export function drawn(ops: ArrayLike<number>, args: ArrayLike<unknown>, OPS: Record<string, number>, view: readonly number[]): Box[] {
  const [left, bottom] = view as [number, number], width = view[2]! - left, height = view[3]! - bottom, cols = Math.ceil(width / CELL) + 1, rows = Math.ceil(height / CELL) + 1
  if (!(cols > 1 && rows > 1 && cols * rows < 250_000)) return []
  const map = new Uint8Array(cols * rows), stack: number[][] = []; let at = [1, 0, 0, 1, 0, 0], work = 0
  const by = (m: number[]) => { const [a, b, c, d, e, f] = at as [number, number, number, number, number, number]; at = [a * m[0]! + c * m[1]!, b * m[0]! + d * m[1]!, a * m[2]! + c * m[3]!, b * m[2]! + d * m[3]!, a * m[4]! + c * m[5]! + e, b * m[4]! + d * m[5]! + f] }
  const mark = (x0: number, y0: number, x1: number, y1: number) => {
    const xs = [x0, x1].flatMap(x => [y0, y1].map(y => at[0]! * x + at[2]! * y + at[4]! - left)), ys = [x0, x1].flatMap(x => [y0, y1].map(y => at[1]! * x + at[3]! * y + at[5]! - bottom))
    const a = Math.max(0, Math.min(...xs)), b = Math.min(width, Math.max(...xs)), c = Math.max(0, Math.min(...ys)), d = Math.min(height, Math.max(...ys))
    if (!(b >= a && d >= c) || (b - a > width * 0.9 && d - c > height * 0.6)) return
    // A line down the whole page divides columns.
    if (b - a < 3 && d - c > height * 0.6) return
    const i0 = Math.floor(a / CELL), i1 = Math.min(cols - 1, Math.floor(b / CELL)), j1 = Math.min(rows - 1, Math.floor(d / CELL))
    for (let j = Math.floor(c / CELL); j <= j1 && work < 4e6; j++) { map.fill(1, j * cols + i0, j * cols + i1 + 1); work += 20 + (i1 - i0) / 8 }
  }
  const { save, restore, transform, constructPath, paintFormXObjectBegin, paintFormXObjectEnd, endPath, clip, eoClip } = OPS, images = new Set(['paintImageXObject', 'paintInlineImageXObject', 'paintImageMaskXObject', 'paintSolidColorImageMask'].map(n => OPS[n]))
  for (let i = 0; i < ops.length; i++) {
    // A picture that was not opened leaves the place it was meant for: moved there, and nothing done.
    if (ops[i] === transform && ops[i + 1] === restore) { by(args[i] as number[]); if (Math.abs(at[0]!) + Math.abs(at[1]!) > 24 && Math.abs(at[2]!) + Math.abs(at[3]!) > 24) mark(0, 0, 1, 1); continue }
    const op = ops[i], arg = args[i] as unknown[] | null
    if (op === save) { if (stack.length < 500) stack.push(at) } else if (op === restore) at = stack.pop() ?? at
    else if (op === transform) by(arg as number[])
    else if (op === paintFormXObjectBegin) { stack.push(at); if (arg?.[0]) by(arg[0] as number[]) } else if (op === paintFormXObjectEnd) at = stack.pop() ?? at
    // A path that only cuts something off draws nothing.
    else if (op === constructPath) { const box = arg?.[2] as ArrayLike<number> | null; if (box && arg![0] !== endPath && arg![0] !== clip && arg![0] !== eoClip) mark(box[0]!, box[1]!, box[2]!, box[3]!) }
    else if (images.has(op!)) mark(0, 0, 1, 1)
  }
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
    if (title && grids([title, ...inside.filter(l => l !== title)]).some(g => g.lines.length > inside.length * 0.6)) continue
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

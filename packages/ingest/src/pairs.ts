// SPDX-License-Identifier: AGPL-3.0-only
/** Tables and pictures side by side, each with a title of its own. Their rows share their height and nothing else. */
import { PICTURE } from './art.ts'
import type { Part } from './grid.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[] }
/** `side` is one of two that stand beside each other. Everything else goes across. */
export interface Area<L> { lines: L[]; side: boolean }

/** "Table 3 shows" is a sentence. */
const TABLE = /^(?:T(?:able|ABLE|ab\.))\s?(?:[A-Z]{0,2}[-–.]?\d+(?:[-–.]\d+)*[a-z]?|[IVX]+)(?:\s?[.:|–—-]|\s(?=[\p{Lu}(“"])|$)/u, PART = /^\(([a-h])\)(?:\s|$)/, LEADER = /(?:\.\s?){4}/
/** No narrower than this, or it is only a space between words. */
const STRIP = 5

/** Divides the lines where two titles stand beside each other with white between them. The left side comes before the right. */
export function pairs<L extends Spot>(lines: L[], depth = 0, /** How wide all of it is. */ full = Math.max(...lines.map(l => l.right)) - Math.min(...lines.map(l => l.x))): Area<L>[] {
  const whole = [{ lines, side: depth > 0 }]
  if (depth > 3 || lines.length < 6 || lines.length > 3000) return whole
  const cells = lines.flatMap(l => (l.parts?.length ? l.parts : [l]).map(p => ({ text: p.text, x: p.x, right: p.right, y: l.y, size: l.size, line: l })))
  // A title begins its line, or stands apart from what is before it.
  const titles = cells.flatMap(c => { const sub = PART.exec(c.text)?.[1], table = TABLE.test(c.text); return (table || sub || PICTURE.test(c.text)) && !LEADER.test(c.line.text) ? [{ ...c, table, sub }] : [] }).slice(0, 40)
  // The parts of a picture have letters too.
  const tabled = depth > 0 || titles.some(t => t.table)
  if (titles.length < 2 || !tabled) return whole
  const from = Math.min(...lines.map(l => l.x)), to = Math.max(...lines.map(l => l.right))
  const found: { at: number; top: number; low: number; count: number; wide: number; off: number }[] = []
  let work = 0
  for (const a of titles) for (const b of titles) {
    if (b.x < a.x + 50 || b.x <= a.right || Math.abs(a.y - b.y) > 170 || !(a.sub && b.sub ? a.sub < b.sub : !a.sub && !b.sub && (a.table || b.table))) continue
    const high = Math.max(a.y, b.y), deep = Math.min(a.y, b.y); let strip: typeof found[number] | undefined
    for (let at = b.x - STRIP / 2; at > a.x + 40 && work < 4e6; at -= 2) {
      work += cells.length
      const crossed = cells.filter(c => c.x < at + STRIP / 2 - 0.5 && c.right > at - STRIP / 2 + 0.5).map(c => c.y)
      if (crossed.some(y => y >= deep - 1 && y <= high + 1)) { strip = undefined; continue }
      const top = Math.min(Infinity, ...crossed.filter(y => y > high)), low = Math.max(-Infinity, ...crossed.filter(y => y < deep)), inside = cells.filter(c => c.y < top - 1 && c.y > low + 1), left = inside.filter(c => c.right <= at), right = inside.filter(c => c.x >= at)
      if (strip && strip.count === inside.length && strip.top === top && strip.low === low) { strip.wide++; strip.at -= 1; continue }
      if (Math.min(new Set(left.map(c => c.y)).size, new Set(right.map(c => c.y)).size) < 4) { strip = undefined; continue }
      // A title begins where its table does, or stands over the middle of it. Between two columns of one table neither is so.
      const edges = (all: Part[]) => [Math.min(...all.map(c => c.x)), Math.max(...all.map(c => c.right))] as const, [l0, l1] = edges(left), [r0, r1] = edges(right)
      // What is narrower stands in the margin, and goes with the text it is next to.
      if (Math.min(l1 - l0, r1 - r0) < full * (depth ? 0.15 : 0.2) || Math.min(at - from, to - at) < full * (depth ? 0.15 : 0.31)) { strip = undefined; continue }
      const off = Math.min(Math.abs(b.x - r0), Math.abs(a.x + a.right - l0 - l1) / 2 + Math.abs(b.x + b.right - r0 - r1) / 2)
      if (off > 45) { strip = undefined; continue }
      found.push(strip = { at, top, low, count: inside.length, wide: 1, off })
    }
  }
  const most = Math.max(...found.map(f => f.count)), best = found.filter(f => f.count >= most * 0.93).sort((a, b) => Math.round(a.off / 5) - Math.round(b.off / 5) || b.count - a.count || b.wide - a.wide)[0]
  if (!best) return whole
  const { at, top, low } = best, above: L[] = [], below: L[] = [], left: L[] = [], right: L[] = []
  for (const l of lines) {
    if (l.y >= top - 1) above.push(l); else if (l.y <= low + 1) below.push(l); else if (l.right <= at + STRIP / 2) left.push(l); else if (l.x >= at - STRIP / 2) right.push(l)
    else {
      // One line only because they are close together.
      const cut = (own: Part[]): L => ({ ...l, parts: own, text: own.map(p => p.text).join(' '), x: own[0]!.x, right: Math.max(...own.map(p => p.right)) }), before = l.parts!.filter(p => p.x < at), after = l.parts!.filter(p => p.x >= at)
      if (before.length && after.length) { left.push(cut(before)); right.push(cut(after)) } else (before.length ? left : right).push(l)
    }
  }
  if (!left.length || !right.length) return whole
  return [...(above.length ? pairs(above, depth && depth + 1, full) : []), ...pairs(left, depth + 1, full), ...pairs(right, depth + 1, full), ...(below.length ? pairs(below, depth && depth + 1, full) : [])]
}

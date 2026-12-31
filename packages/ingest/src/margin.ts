// SPDX-License-Identifier: AGPL-3.0-only
/** Notes in the margin beside a table. Their lines stand among its rows, and would be taken for one more column. */
import type { Part } from './grid.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[] }
/** Where the lines of running text begin and end. */
export interface Edges { from: number; to: number }

const LITTLE = /\b(?:the|an?|is|are|was|were|be|and|for|with|of|to|in|by|on|at|as|from|that|this|which|it|or|who|we|they)\b/g
/** The longest piece of a line. A note that stands close before or after it is another. */
const longest = (l: Spot) => l.parts?.length ? l.parts.reduce((a, b) => b.right - b.x > a.right - a.x ? b : a) : l
const running = (l: Part, width: number) => l.right - l.x > width * 0.38 && (l.text.match(LITTLE)?.length ?? 0) > 1

/** The column of text on these pages. A page may have only a table, so several can be asked together. */
export function textEdges<L extends Spot>(pages: { lines: L[]; width: number }[]): Edges | undefined {
  const all = pages.flatMap(p => p.lines.map(longest).filter(l => running(l, p.width))), long = (l: { text: string }[]) => l.reduce((n, o) => n + o.text.length, 0)
  // Where most of the words are in narrower columns, a few long lines say nothing about margins.
  if (all.length < 3 || long(all) < long(pages.flatMap(p => p.lines)) * 0.4) return undefined
  const starts = all.map(l => l.x).sort((a, b) => a - b), ends = all.map(l => l.right).sort((a, b) => a - b)
  // A line or two that stick out do not move the edge.
  const slack = all.length > 20 ? Math.floor(all.length * 0.02) : 0
  return { from: starts[slack]!, to: ends[ends.length - 1 - slack]! }
}

/** Divides the lines of a page that hold a cell and a note, and tells which lines are notes. */
export function marginal<L extends Spot>(lines: L[], width: number, edges: Edges): { lines: L[]; notes: Set<L> } {
  const none = { lines, notes: new Set<L>() }; if (lines.length > 1500) return none
  const cells = lines.flatMap(l => (l.parts?.length ? l.parts : [l]).map(part => ({ ...part, y: l.y, size: part.size ?? l.size, line: l })))
  const notes = new Set<L>(), cuts = new Map<L, { at: number; left: boolean }>()
  for (const left of [true, false]) {
    const outside = cells.filter(c => left ? c.right < edges.from - 4 : c.x > edges.to + 4), away = new Set(outside); if (!outside.length) continue
    // Words in another type stand a little apart, and are of the same line.
    const strip: typeof cells = []; for (const c of outside) { const last = strip.at(-1); if (last?.line === c.line) { last.text += ` ${c.text}`; last.right = Math.max(last.right, c.right) } else strip.push({ ...c }) }
    const inner = left ? Math.max(...strip.map(c => c.right)) : Math.min(...strip.map(c => c.x)), outer = left ? Math.min(...strip.map(c => c.x)) : Math.max(...strip.map(c => c.right))
    if (Math.abs(outer - inner) > width * 0.32) continue
    const rest = cells.filter(c => !away.has(c)), blocks: typeof strip[] = []
    for (const c of strip.sort((a, b) => b.y - a.y || a.x - b.x)) {
      const block = blocks.findLast(b => b.at(-1)!.y - c.y <= Math.max(b.at(-1)!.size, c.size) * 1.65 && Math.abs(b[0]!.x - c.x) < c.size * 2 && Math.abs(b.at(-1)!.size - c.size) < c.size * 0.1)
      if (block && block.at(-1)!.y - c.y > 1) block.push(c); else blocks.push([c])
    }
    const level = (c: typeof strip[number]) => rest.some(o => Math.abs(o.y - c.y) < 0.6)
    const beside = (block: typeof strip) => rest.filter(o => o.y < block[0]!.y + o.size * 1.5 && o.y > block.at(-1)!.y - o.size * 1.5)
    // The last column of a wide table has a cell in most of its rows.
    const inRow = strip.filter(c => rest.filter(o => Math.abs(o.y - c.y) < 0.6).length > 1).length
    if (inRow > 2 && inRow > strip.length * 0.4) continue
    for (const block of blocks) {
      const near = beside(block), size = Math.max(...near.map(o => o.size)), small = block[0]!.size < size * 0.93, even = block.filter(level).length
      if (!near.length || !block.some(c => /\p{L}{3}/u.test(c.text))) continue
      // The title of the table and the names of its columns are near it too.
      const wide = rest.filter(o => o.y < block[0]!.y + size * 5 && o.y > block.at(-1)!.y - size * 5), ys = [...new Set(wide.map(o => Math.round(o.y)))]
      const tabled = ys.filter(y => wide.filter(o => Math.abs(o.y - y) <= 1).length > 1).length > 1
      // Something reaches from one into the other.
      if (near.some(o => left ? o.x < Math.max(...block.map(c => c.right)) + 3 : o.right > Math.min(...block.map(c => c.x)) - 3)) continue
      if (even === block.length && !(small && block.length < 3)) continue
      // Beside text, notes are found by other means, unless they share a line with it.
      if (!tabled && !small) continue
      const joined = (c: typeof strip[number]) => !!c.line.parts && c.line.parts.length > 1 && (left ? c.line.right > c.right + 1 : c.line.x < c.x - 1), sure = tabled || block.some(joined)
      for (const c of block) if (joined(c)) cuts.set(c.line, { at: left ? c.right : c.x, left }); else if (sure) notes.add(c.line)
    }
  }
  const out = lines.flatMap(l => {
    const cut = cuts.get(l); if (!cut) return [l]
    const piece = (own: Part[]): L => ({ ...l, parts: own, text: own.map(p => p.text).join(' '), x: own[0]!.x, right: Math.max(...own.map(p => p.right)), size: Math.max(...own.map(p => p.size ?? l.size)) })
    const { at, left } = cut, first = l.parts!.filter(p => left ? p.right <= at : p.x < at), last = l.parts!.filter(p => left ? p.right > at : p.x >= at); if (!first.length || !last.length) return [l]
    const pair = [piece(first), piece(last)] as const; notes.add(pair[left ? 0 : 1]); return [...pair]
  })
  return { lines: out, notes }
}

// SPDX-License-Identifier: AGPL-3.0-only
/** Lists of words in two columns, with no lines drawn between: kinds of accounts beside whose name to give, states beside an address. */
import { grids, type Part } from './grid.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; parts?: Part[]; grid?: unknown; fresh?: boolean }

const WORDS = /\p{L}{3}/u, SMALL = /^[\p{Ll},;)]/u, COUNTED = /^\(?(?:\d{1,2}|[a-z])[.)]\s|\p{L}\s?[→:]$/u

export interface List<L> { /** The white strip between the two parts. */ from: number; to: number; /** Divides the lines, some of which have words on both sides. */ take: () => { lines: L[]; cell: boolean }[] }

/**
 * Each entry with what stands beside it: first the lines of the one, then those of the other. What is above and below
 * the list comes back as it was. Undefined when there is no such list. Text in two columns is none, as its lines have
 * no gaps at the same heights.
 */
export function entries<L extends Spot>(lines: L[]): List<L> | undefined {
  if (lines.length < 5 || lines.length > 400 || lines.some(l => l.grid)) return undefined
  const sorted = [...lines].sort((a, b) => b.y - a.y || a.x - b.x), left = Math.min(...lines.map(l => l.x))
  // Where words begin that have others to their left.
  const starts = new Map<number, number>()
  for (const [i, l] of sorted.entries()) {
    const beside = [sorted[i - 1], sorted[i + 1], sorted[i - 2]].some(o => o && Math.abs(o.y - l.y) < 2.2 && o.right < l.x)
    for (const x of [...(beside ? [l.x] : []), ...(l.parts ?? []).slice(1).map(p => p.x)]) if (x > left + 40) { const k = Math.round(x / 3); starts.set(k, (starts.get(k) ?? 0) + 1) }
  }
  const count = (k: number) => (starts.get(k - 1) ?? 0) + (starts.get(k) ?? 0) + (starts.get(k + 1) ?? 0)
  for (const k of [...starts.keys()].filter(k => count(k) > 1).sort((a, b) => count(b) - count(a)).slice(0, 5)) { const found = listAt(sorted, k * 3); if (found) return found }
  return undefined
}

interface Piece<L> { of: L; right: boolean; /** The words after the strip, in a line that has some on both sides. */ cut?: number; y: number; size: number; text: string }

function listAt<L extends Spot>(sorted: L[], at: number): List<L> | undefined {
  const near = (x: number) => Math.abs(x - at) < 4, xs = sorted.flatMap(l => [l.x, ...(l.parts ?? []).slice(1).map(p => p.x)]).filter(near), strip = Math.min(...xs)
  // Stretches of the page in which nothing crosses the strip.
  const clean = sorted.filter(l => near(l.x)).length, runs: Piece<L>[][] = []; let run: Piece<L>[] | undefined
  for (const l of sorted) {
    const piece = (right: boolean, text = l.text, cut?: number): Piece<L> => ({ of: l, right, y: l.y, size: l.size, text, ...(cut ? { cut } : {}) }), own: Piece<L>[] = []
    if (l.right <= strip - 1.5) own.push(piece(false)); else if (l.x >= strip - 1) own.push(piece(true)); else {
      const cut = l.parts?.findIndex((p, i) => i > 0 && near(p.x) && p.x - l.parts![i - 1]!.right > l.size * (clean > 3 ? 0.4 : 0.9)) ?? -1
      if (cut > 0) { const words = (all: Part[]) => all.map(p => p.text).join(' '); own.push(piece(false, words(l.parts!.slice(0, cut)), cut), piece(true, words(l.parts!.slice(cut)), cut)) }
    }
    if (!own.length) run = undefined; else if (run) run.push(...own); else runs.push(run = own)
  }
  for (const all of runs) {
    const side = (right: boolean) => all.filter(p => p.right === right), l = side(false), r = side(true); if (l.length < 2 || r.length < 2) continue
    const gap = (p: Piece<L>) => { const own = p.right ? r : l, i = own.indexOf(p); return i ? own[i - 1]!.y - p.y : Infinity }
    const gaps = [...l, ...r].map(gap).filter(g => g > 1 && g < Infinity).sort((a, b) => a - b), pitch = gaps[gaps.length >> 2] ?? 0; if (!pitch) continue
    // An entry begins where both sides do, after more white than there is between lines.
    const heads = l.flatMap((p, i) => { const o = r.find(o => Math.abs(o.y - p.y) < 2.2); return o && (gap(o) > pitch * 1.18 && (gap(p) > pitch * 1.18 || COUNTED.test(p.text)) || (i > 0 && COUNTED.test(p.text) && COUNTED.test(l.find(o => COUNTED.test(o.text))!.text) && gap(o) > pitch * 0.9)) ? [Math.max(p.y, o.y)] : [] })
    if (heads.length < 2) continue
    // It ends with the last words on either side that go on without a gap.
    let end = heads.at(-1)!; for (const p of all) if (!/^\d{1,2}$/.test(p.text) && p.y < end + 2.2 && end - p.y < pitch * 1.18 + 1) end = Math.min(end, p.y)
    const rest = r.filter(p => p.y < end); if (rest.length && rest.length < 4 && rest.every(p => !l.some(o => o.y < end && o.y > p.y - 1)) && end - rest[0]!.y < pitch * 3) end = rest.at(-1)!.y
    const groups = heads.map((y, i) => all.filter(p => p.y <= y + 2.2 && (heads[i + 1] === undefined ? p.y >= end - 0.5 : p.y > heads[i + 1]! + 2.2))), of = (g: Piece<L>[], right: boolean) => g.filter(p => p.right === right)
    // In columns of text the gaps of one side are not those of the other.
    const opened = [...l, ...r].filter(p => p.y <= heads[0]! - 1 && p.y >= end && gap(p) > pitch * 1.18).length; if ((heads.length - 1) * 2 < opened * 0.5) continue
    // An index: words with the numbers of pages.
    if (all.filter(p => /\p{L}.*\s\d{1,3}(?:[,–-]\s?\d{1,3})*$/u.test(p.text)).length > all.length * 0.3) continue
    // Neither side is itself in columns.
    const level = (own: Piece<L>[]) => own.reduce<Piece<L>[][]>((out, p) => { const last = out.at(-1); if (last && last[0]!.y - p.y < 2.2) last.push(p); else out.push([p]); return out }, []), listed = groups.flat(), several = (right: boolean) => { const all = level(listed.filter(p => p.right === right)); return all.filter(p => p.length > 1).length > all.length * 0.25 }
    if (several(false) || several(true)) continue
    // Lines that match one to one are rows, each with its own words.
    const rows = groups.flatMap(g => { const a = level(of(g, false)), b = level(of(g, true)); return a.length > 1 && a.length === b.length && a.every((p, i) => Math.abs(p[0]!.y - b[i]![0]!.y) < 2.2 && !SMALL.test(p[0]!.text) && !SMALL.test(b[i]![0]!.text)) ? a.map((p, i) => [...p, ...b[i]!]) : [g] })
    // Words in the middle of a sentence are no entry, and long ones are columns of text.
    const begins = (right: boolean) => groups.filter(g => !SMALL.test(of(g, right)[0]?.text ?? '')).length >= groups.length * 0.7, long = groups.map(g => Math.max(of(g, false).length, of(g, true).length))
    // Unless what stands beside them is much shorter, such as the address for twenty states.
    const uneven = groups.every((g, i) => long[i]! < 10 || Math.min(of(g, false).length, of(g, true).length) < long[i]! * 0.5); if (!begins(false) || !begins(true) || Math.max(...long) > (uneven ? 45 : 18) || long.reduce((a, n) => a + n, 0) > groups.length * (uneven ? 30 : 9)) continue
    if (groups.length < 3 && !(uneven && Math.max(...long) > 9) && groups.some(g => g.some(p => p.cut))) continue
    if (groups.flat().filter(p => p.cut).length > groups.flat().length * 0.6) continue
    const mixed = groups.filter(g => of(g, false).length > 1 || of(g, true).length > 1).length, worded = (right: boolean) => groups.filter(g => of(g, right).some(p => WORDS.test(p.text) && !/^\[[^\]]*\]$/.test(p.text))).length > groups.length * 0.6
    if (mixed < Math.max(1, groups.length * 0.3) || !worded(false) || !worded(true)) continue
    const inside = new Set(groups.flat().map(p => p.of)); if (grids([...inside]).length) continue
    const above = sorted.filter(o => !inside.has(o) && o.y > heads[0]!), below = sorted.filter(o => !inside.has(o) && o.y <= heads[0]!)
    // Something else at the same height would be torn apart.
    if (below.some(o => o.y > end)) continue
    const reach = (p: Piece<L>) => p.cut ? p.of.parts![p.cut - 1]!.right : p.of.right
    return { from: Math.max(...groups.flat().filter(p => !p.right).map(reach)), to: strip, take: () => {
    const whole = new Map<Piece<L>, L>()
    for (const p of groups.flat()) if (!p.cut) whole.set(p, p.of)
    for (const p of groups.flat()) if (p.cut && p.right) { const { of: line, cut } = p, parts = line.parts!, after = parts.slice(cut), first = groups.flat().find(o => o.of === line && !o.right)!; whole.set(p, { ...line, text: p.text, x: after[0]!.x, parts: after }); whole.set(first, line); Object.assign(line, { text: first.text, right: parts[cut - 1]!.right, parts: parts.slice(0, cut) }) }
    // A short name with a sign after it is said together with its words.
    const asks = new Set(rows.flatMap(g => { const a = of(g, false); return a.length === 1 && /[→:]$/.test(a[0]!.text) && a[0]!.text.length < 40 ? of(g, true).slice(0, 1) : [] }))
    const cells = rows.flatMap(g => [of(g, false), of(g, true)]).filter(c => c.length).map(c => ({ cell: true, lines: c.map((p, i) => { const line = whole.get(p)!; const apart = !!i && c[i - 1]!.y - p.y > pitch * 1.3; if (!i) line.fresh = !asks.has(p); else if (apart || c.length < 10) line.fresh = apart; return line }) }))
    // Titles and single lines that follow have more white between them than the lines of the list. By themselves they would look like one text.
    for (const [i, o] of below.entries()) { const last = below[i - 1]; if (last && [last, o].every(q => Math.abs(q.size - groups[0]![0]!.size) < 0.6) && last.y - o.y > pitch * 1.45 && !SMALL.test(o.text)) o.fresh = true }
    return [...(above.length ? [{ lines: above, cell: false }] : []), ...cells, ...(below.length ? [{ lines: below, cell: false }] : [])]
    } }
  }
  return undefined
}

/**
 * Two short texts beside each other at different heights, such as "If you lived in" on three lines and "Mail to:" in the
 * middle of them. The left one comes first. What is above and below stays apart. The lines come back whole when there are none.
 */
export function stacks<L extends Spot & { choice?: boolean }>(lines: L[]): L[][] {
  if (lines.length < 3 || lines.length > 400) return [lines]
  const groups: L[][] = []; let low = 0, size = 0
  for (const l of [...lines].sort((a, b) => b.y - a.y || a.x - b.x)) { if (groups.length && low - l.y < Math.min(size, l.size) * 1.6 && Math.abs(size - l.size) < 1.5) groups.at(-1)!.push(l); else groups.push([l]); low = l.y; size = l.size }
  const out: L[][] = []; let open: L[] = [], tabled: Set<L> | undefined
  for (const g of groups) { const sides = beside(g); if (!sides || (tabled ??= new Set(grids(lines).flatMap(t => t.lines))).has(g[0]!)) { open.push(...g); continue } if (open.length) out.push(open); out.push(...sides); open = [] }
  if (!out.length) return [lines]
  return open.length ? [...out, open] : out
}

function beside<L extends Spot & { choice?: boolean }>(group: L[]): [L[], L[]] | undefined {
  if (group.length < 3 || group.length > 8 || group.some(l => l.grid || l.choice || !WORDS.test(l.text) && !SMALL.test(l.text) || /:\/\/|www\.|\d$|^\W|^\(?(?:\d|[a-z]\b)/.test(l.text))) return undefined
  const sorted = [...group].sort((a, b) => a.x - b.x); let end = -Infinity
  for (const [i, l] of sorted.entries()) {
    if (i && l.x - end > l.size) {
      const down = (s: L[]) => s.sort((a, b) => b.y - a.y), left = down(sorted.slice(0, i)), right = down(sorted.slice(i)), long = left.length > right.length ? left : right, short = long === left ? right : left
      // The longer one is a single text, whose lines begin small, and the other stands within its height.
      const one = (s: L[]) => s.every((o, k) => !k || (s[k - 1]!.y - o.y > o.size * 0.7 && s[k - 1]!.y - o.y < o.size * 1.6 && Math.abs(s[k - 1]!.size - o.size) < 0.6))
      if (long.length > short.length && one(long) && one(short) && !SMALL.test(long[0]!.text) && !SMALL.test(short[0]!.text) && long.slice(1).every(o => SMALL.test(o.text)) && short.slice(1).every(o => SMALL.test(o.text)) && short[0]!.y < long[0]!.y + 1 && short.at(-1)!.y > long.at(-1)!.y - 1) return [left, right]
    }
    end = Math.max(end, l.right)
  }
  return undefined
}

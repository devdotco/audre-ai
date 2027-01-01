// SPDX-License-Identifier: AGPL-3.0-only
// Headers and footers that change: the title of a chapter or a section, which in a short one is printed once or twice only.
import type { Line, Page } from './pdf.ts'

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 }
const roman = (s: string) => [...s].reduce((n, c, i) => n + (ROMAN[c]! < (ROMAN[s[i + 1]!] ?? 0) ? -1 : 1) * ROMAN[c]!, 0)
const value = (s: string) => /^\d{1,4}$/.test(s) ? { n: +s, k: 'd' } : /^[ivxlc]{1,8}$/i.test(s) ? { n: roman(s.toLowerCase()), k: 'r' } : undefined
const simple = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** Without the number of its chapter or section. */
const bare = (s: string) => simple(s.replace(/^\s*(?:(?:chapter|part|section|appendix)\s+)?(?:\d+|[ivxlc]+(?=[.:\s])|[a-z](?=\.))?(?:\.\d+)*[.:]?\s+/i, ''))

interface Row { lines: Line[]; text: string; y: number; size: number; /** How far the text is, in heights of a letter. */ gap: number; page: number; at: number }

/** The first or the last row of every page. */
function outermost(pages: Page[], top: boolean): Row[] {
  return pages.flatMap((p, at) => {
    if (!p.lines.length || p.rules) return []
    const y = p.lines.reduce((a, l) => top ? Math.max(a, l.y) : Math.min(a, l.y), top ? -Infinity : Infinity)
    const lines = p.lines.filter(l => Math.abs(l.y - y) < 4).sort((a, b) => a.x - b.x), rest = p.lines.filter(l => Math.abs(l.y - y) >= 4)
    const next = rest.reduce((a, l) => Math.min(a, Math.abs(l.y - y)), Infinity), size = Math.max(...lines.map(l => l.size))
    return [{ lines, text: lines.map(l => l.text.trim()).filter(Boolean).join(' '), y, size, gap: next / size, page: p.number, at }]
  })
}

/** Rows that only say where in the book a page is. `outline` has the names of its parts, if the file tells them. */
export function heads(pages: Page[], outline: string[], body: number): Set<Line> {
  const out = new Set<Line>(), printed = new Map<string, number>(), known = new Set<string>()
  for (const p of pages) for (const t of new Set(p.lines.filter(l => l.text.length < 130).flatMap(l => [simple(l.text), bare(l.text)]))) printed.set(t, (printed.get(t) ?? 0) + 1)
  // The title itself stands somewhere too, in large letters or on another page. Otherwise the row is the title, and has to be read.
  for (const p of pages) for (const [i, l] of p.lines.entries()) if (l.size > body * 1.15 && l.text.length < 130) {
    // A long title stands on two or three lines.
    let t = ''; for (const o of p.lines.slice(i, i + 3)) { if (Math.abs(o.size - l.size) > 0.5) break; t += ` ${o.text}`; known.add(simple(t)).add(bare(t)) }
  }
  for (const t of outline.flatMap(t => [simple(t), bare(t)])) if ((printed.get(t) ?? 0) > 1) known.add(t)
  for (const t of known) if (t.length < 4) known.delete(t)
  for (const top of [true, false]) {
    // Something stands at the top or the bottom of every page. What is meant here is small, short, and apart from the text.
    const rows = outermost(pages, top).filter(r => r.size < body * 1.25 && r.gap > 1.55 && r.text.length < 130)
    const height = (r: Row) => Math.round(r.y / 4), around = (r: Row) => [-1, 0, 1].map(d => height(r) + d)
    // The number of the page, at either end: it goes up by one with every page.
    const folios = new Map(rows.map(r => { const w = r.text.split(/\s+/); return [r, [...new Set([w[0]!, w.at(-1)!].flatMap(s => { const v = value(s); return v ? [`${v.k}${v.n - r.page}`] : [] }))]] as const }))
    const counts = new Map<string, number>(); for (const r of rows) for (const f of folios.get(r)!) { const k = `${f}@${height(r)}`; counts.set(k, (counts.get(k) ?? 0) + 1) }
    // A book with a recipe or a lesson on each page can number them like the pages. Those titles are all different and stand nowhere else.
    const rest = new Map(rows.map(r => [r, simple(r.text.replace(/^\s*(?:\d+|[ivxlc]+)(?=\s|$)|(?:^|\s)(?:\d+|[ivxlc]+)\s*$/gi, ' '))])), again = new Map<string, number>()
    for (const t of rest.values()) again.set(t, (again.get(t) ?? 0) + 1)
    const plain = (r: Row) => { const t = rest.get(r)!; return !t || again.get(t)! > 1 || known.has(t) || known.has(bare(r.text)) }, kinds = new Map<string, number>()
    for (const r of rows) for (const f of folios.get(r)!) kinds.set(f, (kinds.get(f) ?? 0) + (plain(r) ? 1 : -1))
    const sure = new Set(rows.filter(r => folios.get(r)!.some(f => kinds.get(f)! >= 0 && around(r).reduce((n, h) => n + (counts.get(`${f}@${h}`) ?? 0), 0) >= 4)))
    // Without a number beside it, it has to be the name of a part of the book, at a height where such names stand on many pages.
    const named = new Set(rows.filter(r => r.size < body * 1.1 && (known.has(simple(r.text)) || known.has(bare(r.text)))))
    const stand = new Map<number, { n: number; first: number; last: number }>()
    for (const r of rows) if (sure.has(r) || named.has(r)) for (const h of around(r)) { const s = stand.get(h); if (s) { s.n++; s.last = r.at } else stand.set(h, { n: 1, first: r.at, last: r.at }) }
    for (const r of rows) {
      const s = stand.get(height(r)); if (!sure.has(r) && !(named.has(r) && s && s.n >= 4 && s.n >= (s.last - s.first + 1) * 0.3)) continue
      for (const l of r.lines) out.add(l)
    }
  }
  return out
}

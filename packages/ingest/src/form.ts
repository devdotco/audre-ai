// SPDX-License-Identifier: AGPL-3.0-only
/** Forms: pages divided by lines into boxes, each with a few words that say what to write there. */
import type { Rules } from './art.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; /** Begins a paragraph, or goes on with the one before, whatever it looks like. */ fresh?: boolean; /** Only the number of a box, or a sign to write next to. */ aside?: boolean; grid?: unknown }
export interface Part<L> { lines: L[]; /** The name of a part of the form, which stands at its left. */ label: boolean }

/** Words that few pages have together, unless someone has to fill them in. */
const ASKED = /\b(?:first name|last name|middle (?:name|initial)|date of birth|birth ?date|signature|zip code|postal code|social security number|phone(?: number)?|telephone|e-?mail(?: address)?|(?:street|mailing|home) address|city|state|check (?:one|all|the|if|here)|please (?:print|type)|for office(?:ial)? use|print or type|date signed|employer|occupation)\b/gi
export const asks = (lines: readonly { text: string }[]): boolean => new Set(lines.flatMap(l => l.text.length < 160 ? l.text.toLowerCase().match(ASKED) ?? [] : [])).size >= 4

/** "1a", "(b)" or "6d.": what a box or a line of a form is called. */
const NAME = /^(?:\(?(?:\d{1,3}\s?[a-z]?|\d{1,3}[a-z]{2}|[a-z]{1,2}|[ivx]{1,4})[).]?|\d{1,2}\([a-z]\))$/i
/** Nothing in it that is worth saying: the number of a box, a dollar sign, the strokes of a date. */
const BARE = /^(?:(?:\(?\d{1,3}[a-z]?\)?|\d{1,2}\([a-z]\)|\(?[a-z]\)|[a-z]|[$%/–—\-.,()_|]+)(?:\s+|$))+$/i
/** One of several things to choose from or to do. */
const ENTRY = /^(?:\((?:[a-z]|\d{1,2})\)|\d{1,2}[a-z]?\.?)\s(?=[\p{Lu}“"‘])/u
const HIGH = 0.75

/**
 * Divides a page along its lines, as far as lines divide it: one that has text on both sides, crosses none of it and
 * reaches past all of it. Then each part again. Undefined when the page is no form.
 */
export function boxes<L extends Spot>(lines: L[], { across, down, fields = 0 }: Pick<Rules, 'across' | 'down' | 'fields'>): Part<L>[] | undefined {
  // Some forms frame each place to write in and draw nothing between. Their numbers still belong to their words.
  const plain = fields >= 8 && lines.length <= 1500 ? [{ lines, label: false }] : undefined
  if (lines.length > 1500 || across.length + down.length > 3000 || across.length < 2 || !down.length) return plain
  const out: Part<L>[] = [], all = [...lines]; let walls = 0
  const cut = (part: L[], label: boolean, depth: number): void => {
    if (part.length > 1 && depth < 60) {
      const x = Math.min(...part.map(l => l.x)), right = Math.max(...part.map(l => l.right)), low = Math.min(...part.map(l => l.y)), top = Math.max(...part.map(l => l.y + l.size * HIGH)), loose = 6
      const level = across.filter(r => r.at > low && r.at < top && r.from <= x + loose && r.to >= right - loose).map(r => r.at).sort((a, b) => b - a).find(at => part.every(l => l.y >= at - 1 || l.y + l.size * HIGH * 0.8 <= at + 1) && part.some(l => l.y >= at - 1) && part.some(l => l.y < at - 1))
      if (level !== undefined) { cut(part.filter(l => l.y >= level - 1), label, depth + 1); cut(part.filter(l => l.y < level - 1), label, depth + 1); return }
      const wall = down.filter(r => r.at > x && r.at < right && r.from <= low + loose && r.to >= top - loose).map(r => r.at).sort((a, b) => a - b).find(at => part.every(l => l.right <= at + 2 || l.x >= at - 2) && part.some(l => l.right <= at + 2) && part.some(l => l.right > at + 2))
      if (wall !== undefined) {
        walls++; const before = part.filter(l => l.right <= wall + 2), after = part.filter(l => l.right > wall + 2)
        // The name of a part of the form stands at its left.
        cut(before, before.length < 9 && Math.max(...before.map(l => l.right)) - x < 130 && right - x > 250, depth + 1); cut(after, false, depth + 1); return
      }
    }
    if (!part.length) return
    const edge = depth < 60 && !label ? margin(part) : undefined
    if (edge !== undefined) { out.push({ lines: part.filter(l => l.right <= edge), label: true }); cut(part.filter(l => l.right > edge), false, depth + 1); return }
    out.push(...cells(part, across, down).map(lines => ({ lines, label })))
  }
  cut(all, false, 0)
  return walls < 2 || out.length < 5 ? plain : out
}

const WORDS = /\p{L}{3}/u
/** Where the name of a part ends, if it stands at the left with nothing but white beside it. */
function margin<L extends Spot>(part: L[]): number | undefined {
  const sorted = [...part].sort((a, b) => a.x - b.x); if (part.length < 5) return undefined
  let end = sorted[0]!.right; const x = sorted[0]!.x, right = Math.max(...part.map(l => l.right))
  for (const [i, l] of sorted.entries()) {
    if (l.x - end > 5 && i > 1) {
      const names = sorted.slice(0, i).sort((a, b) => b.y - a.y)
      return right - l.x > (end - x) * 2 && part.length - i > i && names.every(n => !n.grid && WORDS.test(n.text) && !ENTRY.test(n.text)) && names.slice(1).every((n, k) => names[k]!.y - n.y > n.size * 0.6 && names[k]!.y - n.y < Math.max(names[k]!.size, n.size) * 2.2) ? end + 1 : undefined
    }
    end = Math.max(end, l.right); if (end - x > 120) return undefined
  }
  return undefined
}
/** Boxes among other text, or in a grid that does not reach across. One with several lines is read to its end before the one beside it. */
function cells<L extends Spot>(part: L[], across: Rules['across'], down: Rules['down']): L[][] {
  const x = Math.min(...part.map(l => l.x)), right = Math.max(...part.map(l => l.right)), found = new Map<string, { lines: L[]; top: number; x: number }>()
  for (const l of part) {
    if (l.grid) continue
    const middle = l.y + l.size * 0.3, center = (l.x + l.right) / 2, beside = down.filter(r => r.from < middle && r.to > middle), over = across.filter(r => r.from < center && r.to > center)
    const left = Math.max(...beside.filter(r => r.at <= l.x + 2).map(r => r.at), x - 9), end = Math.min(...beside.filter(r => r.at >= l.right - 2).map(r => r.at), right + 9), above = Math.min(...over.filter(r => r.at > middle).map(r => r.at)), below = Math.max(...over.filter(r => r.at < middle).map(r => r.at), -1)
    if (end - left > (right - x) * 0.45 || above === Infinity || (left < x - 8 && end > right + 8)) continue
    const key = [left, end, above, below].map(n => Math.round(n / 2)).join(), cell = found.get(key); if (cell) cell.lines.push(l); else found.set(key, { lines: [l], top: above, x: left })
  }
  // One line is in the right place already, and so is a box with nothing beside it.
  const whole = [...found.values()].filter(({ lines }) => { const ys = lines.map(l => l.y), high = Math.max(...ys), low = Math.min(...ys); return high - low > lines[0]!.size * 0.8 && lines.filter(l => WORDS.test(l.text)).length > 1 && lines.filter(l => ENTRY.test(l.text)).length < 2 && part.some(l => !lines.includes(l) && l.y < high + l.size && l.y > low - l.size) })
  if (!whole.length) return [part]
  const inside = new Set(whole.flatMap(c => c.lines)), single = new Map([...found.values()].filter(c => c.lines.length === 1).map(c => [c.lines[0]!, c])), units = [...whole, ...part.filter(l => !inside.has(l)).map(l => single.get(l) ?? { lines: [l], top: l.y + l.size, x: l.x })].sort((a, b) => Math.round(b.top / 2) - Math.round(a.top / 2) || a.x - b.x), out: L[][] = []; let open: L[] | undefined
  for (const u of units) if (u.lines.length > 1) { out.push(u.lines); open = undefined } else if (open) open.push(...u.lines); else out.push(open = [...u.lines])
  return out
}

/** Puts the lines of one box in order, each number with its words, and finds where something else begins. `into` tells where a line went that is now part of another. */
export function settle<L extends Spot>({ lines, label }: Part<L>, { across, down, checks }: Rules, into: Map<L, L>): L[] {
  const rows: L[][] = []
  for (const l of [...lines].sort((a, b) => b.y - a.y || a.x - b.x)) { const row = rows.at(-1); if (row && row[0]!.y - l.y < Math.min(row[0]!.size, l.size) * 0.45) row.push(l); else rows.push([l]) }
  // Under a line to write on, or the next in a list.
  const begins = (l: L, above: L | undefined) => !!above && ((!/^\p{Ll}/u.test(l.text) && across.some(r => r.at < above.y && r.at > l.y + l.size * 0.5 && r.from < l.x + 12 && r.to > l.x + l.size)) || (/^\d{1,2}\s?[a-z]\s\p{Lu}/u.test(l.text) || ENTRY.test(l.text) && (l.x < above.x - l.size || /[;.:](?:\s(?:and|or))?$/.test(above.text))))
  const bare = lines.every(l => BARE.test(l.text)), out: L[] = []; let above: L | undefined, several = false; /** Where the words of a line begin after its number, and how far down it goes. */ const left = new Map<L, number>(), low = new Map<L, number>()
  for (const row of rows) {
    let before: L | undefined; const first = out.length
    for (const l of row.sort((a, b) => a.x - b.x)) {
      if (l.grid) { out.push(l); continue }
      const walled = !!before && down.some(r => r.at > before!.right - 2 && r.at < l.x + 2 && r.from < l.y + l.size * 0.4 && r.to > l.y + l.size * 0.2), checked = checks.some(c => c.right <= l.x + 1 && l.x - c.right < l.size * 2 && Math.abs((c.y + c.top) / 2 - l.y - l.size * 0.35) < l.size * 0.45)
      if (before && !walled && NAME.test(before.text) && l.x - before.right < l.size * 5 && !BARE.test(l.text)) { left.set(before, l.x); Object.assign(before, { text: `${before.text} ${l.text}`, right: l.right, size: l.size, fresh: true, aside: false }); into.set(l, before); continue }
      l.text = l.text.replace(/(?:(?:^|\s)\.)+\s*$|(?:\s?\.){4,}\s*$/, '').trim(); if (!l.text) continue
      // Words side by side, each of which goes on below itself.
      const up = !checked && !label && (several || row.length > 1) && !ENTRY.test(l.text) && !NAME.test(l.text) && !BARE.test(l.text) ? out.slice(0, first).findLast(o => !o.grid && !o.aside && Math.abs((left.get(o) ?? o.x) - l.x) < 2.5 && (low.get(o) ?? o.y) - l.y > l.size * 0.6 && (low.get(o) ?? o.y) - l.y < l.size * 1.35 && Math.abs(o.size - l.size) < 0.6 && !/[.:;?]$/.test(o.text) && !across.some(r => r.at < (low.get(o) ?? o.y) && r.at > l.y + l.size * 0.5 && r.from < l.x + 12 && r.to > l.x + l.size)) : undefined
      if (up && !lines.some(o => o !== up && o !== l && into.get(o) !== up && o.y > l.y + l.size * 0.6 && o.y - l.y < l.size * 1.35 && o.x < l.right && o.right > l.x)) { up.text += (/\p{L}-$/u.test(up.text) ? '' : ' ') + l.text; low.set(up, l.y); into.set(l, up); before = undefined; continue }
      l.aside = bare || (walled && BARE.test(l.text)) || (BARE.test(l.text) ? undefined : false)
      if (label) l.fresh = !out.length || Math.abs(out.at(-1)!.size - l.size) >= 0.6; else if (before && !walled && !checked && !/[.:?]$/.test(before.text) && /^(?:[,;.]\s?)?\p{Ll}/u.test(l.text)) l.fresh = false // A sentence with places to write in goes on after each.
      else if (before || checked || !out.length || begins(l, above) || (several && !/^[\p{Ll}(]/u.test(l.text))) l.fresh = true
      out.push(before = l)
    }
    // The strokes and dashes between the places for numbers.
    if (out.length > first + 1) for (const l of out.slice(first)) if (BARE.test(l.text)) l.aside = true
    several = out.slice(first).filter(l => !l.aside).length > 1; above = out.slice(first).find(l => !l.aside) ?? above
  }
  return out
}

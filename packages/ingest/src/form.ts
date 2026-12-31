// SPDX-License-Identifier: AGPL-3.0-only
/** Forms: pages divided by lines into boxes, each with a few words that say what to write there. */
import type { Rules } from './art.ts'

interface Spot { text: string; x: number; right: number; y: number; size: number; /** Begins a paragraph, or goes on with the one before, whatever it looks like. */ fresh?: boolean; /** Only the number of a box, or a sign to write next to. */ aside?: boolean; grid?: unknown; /** Stands next to a square to check. */ choice?: boolean }
export interface Part<L> { lines: L[]; /** The name of a part of the form, which stands at its left. */ label: boolean }

/** Words that few pages have together, unless someone has to fill them in. */
const ASKED = /\b(?:first name|last name|middle (?:name|initial)|date of birth|birth ?date|signature|zip code|postal code|social security number|phone(?: number)?|telephone|e-?mail(?: address)?|(?:street|mailing|home) address|city|state|check (?:one|all|the|if|here)|please (?:print|type)|for office(?:ial)? use|print or type|date signed|employer|occupation)\b/gi
export const asks = (lines: readonly { text: string }[]): boolean => new Set(lines.flatMap(l => l.text.length < 160 ? l.text.toLowerCase().match(ASKED) ?? [] : [])).size >= 4

/** "1a", "(b)" or "6d.": what a box or a line of a form is called. */
const NAME = /^(?:\(?(?:\d{1,3}\s?[a-z]?|\d{1,3}[a-z]{2}|[a-z]{1,2}|[ivx]{1,4})[).]?|\d{1,2}\([a-z]\))$/i
/** Nothing in it that is worth saying: the number of a box, a dollar sign, the strokes of a date. */
const BARE = /^(?:(?:\(?\d{1,3}[a-z]?\)?|\d{1,2}\([a-z]\)|\(?[a-z]\)|[a-z]|[$%/–—\-.,()_|]+)(?:\s+|$))+$/i
/** One of several things to choose from or to do. */
const ENTRY = /^(?:\((?:[a-z]|\d{1,2})\)|\d{1,2}\s?[a-z]?\.?)\s(?=[\p{Lu}“"‘])/u
/** The same with its words, and "22a(2)" too. */
const NAMED = /^\(?(?:[a-z]|\d{1,3}\s?[a-z]?)(?:\([\da-z]\))?[).]?\s\p{Lu}/u, LETTER = /^[a-z]\s\p{Lu}\p{Ll}/u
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
    const apart = depth < 60 && !label ? framed(part, across, down) : undefined
    if (apart) { walls += 2; for (const lines of apart) cut(lines, false, depth + 1); return }
    const edge = depth < 60 && !label ? margin(part, across) : undefined
    if (edge !== undefined) { out.push({ lines: part.filter(l => l.right <= edge), label: true }); cut(part.filter(l => l.right > edge), false, depth + 1); return }
    out.push(...cells(part, across, down).map(lines => ({ lines, label })))
  }
  cut(all, false, 0)
  return walls < 2 || out.length < 5 ? plain : out
}

const BULLET = /^[•▪◦‣●■]$/, WORDS = /\p{L}{3}/u, /** "1 b", where the 1 is there only for those who cannot see it. */ APART = /^(\d{1,2}) ([a-z])(?=\s\p{Lu})/u
const median = (all: number[]): number => [...all].sort((a, b) => a - b)[all.length >> 1] ?? 0
/** Where the name of a part ends, if it stands at the left with nothing but white beside it. */
function margin<L extends Spot>(part: L[], across: Rules['across']): number | undefined {
  const sorted = [...part].sort((a, b) => a.x - b.x); if (part.length < 5) return undefined
  // Beside numbered lines, all that is left of the numbers.
  const names = counted(part); if (names.length > 2) { const at = median(names.map(l => l.x)), edge = Math.min(...names.filter(l => Math.abs(l.x - at) < 12).map(l => l.x)); return part.some(l => l.right <= edge) && part.every(l => l.right <= edge || l.x >= edge - 1) ? edge - 0.01 : undefined }
  let end = sorted[0]!.right; const x = sorted[0]!.x, right = Math.max(...part.map(l => l.right))
  for (const [i, l] of sorted.entries()) {
    // Little white is enough where the lines beside it begin too.
    const ruled = l.x - end > 1.5 && i > 1 && across.filter(r => r.from > end - 1 && r.from < l.x + 1 && part.some(o => o.y < r.at) && part.some(o => o.y > r.at)).length > 2
    if ((l.x - end > 5 || ruled) && i > 1) {
      const names = sorted.slice(0, i).filter(n => !/^[. ]+$/.test(n.text)).sort((a, b) => b.y - a.y)
      return right - l.x > (end - x) * 2 && part.length - i > i && names.every(n => !n.grid && (ruled || WORDS.test(n.text)) && !ENTRY.test(n.text)) && names.slice(1).every((n, k) => names[k]!.y - n.y > n.size * 0.6 && (ruled || names[k]!.y - n.y < Math.max(names[k]!.size, n.size) * 2.2)) ? end + 1 : undefined
    }
    end = Math.max(end, l.right); if (end - x > 120) return undefined
  }
  return undefined
}
/** Frames that stand beside something else: what is in each stays together, and so does what is above or below it on its side. */
function framed<L extends Spot>(part: L[], across: Rules['across'], down: Rules['down']): L[][] | undefined {
  const low = Math.min(...part.map(l => l.y)), top = Math.max(...part.map(l => l.y + l.size * HIGH)), CORNER = 16
  const walls = down.filter(r => r.to - r.from > 20 && r.from < top && r.to > low).sort((a, b) => a.at - b.at); if (part.length < 5 || walls.length < 2 || walls.length > 300) return undefined
  const found: { x: number; right: number; low: number; top: number; lines: L[] }[] = []
  for (const [i, a] of walls.entries()) for (const b of walls.slice(i + 1)) {
    if (b.at - a.at < 60 || Math.abs(a.from - b.from) > 3 || Math.abs(a.to - b.to) > 3) continue
    const closed = (y: number) => across.find(r => Math.abs(r.at - y) < CORNER && r.from < a.at + CORNER && r.to > b.at - CORNER)?.at, foot = closed(a.from), head = closed(a.to); if (foot === undefined || head === undefined) continue
    const over = part.filter(l => l.y > foot - 2 && l.y < head + 2 && l.x < b.at && l.right > a.at), lines = over.filter(l => l.x >= a.at - 2 && l.right <= b.at + 2)
    if (lines.length === over.length && lines.length < part.length && lines.filter(l => WORDS.test(l.text)).length > 1) found.push({ x: a.at, right: b.at, low: foot, top: head, lines })
  }
  // The outermost of those that stand in each other.
  const frames = found.sort((a, b) => b.lines.length - a.lines.length || a.right - a.x - b.right + b.x).filter((f, i) => !found.slice(0, i).some(o => o.lines.some(l => f.lines.includes(l))))
  const inside = new Set(frames.flatMap(f => f.lines)), units = [...frames, ...part.filter(l => !inside.has(l)).map(l => ({ x: l.x, right: l.right, low: l.y, top: l.y + l.size * HIGH, lines: [l] }))]
  const first = frames.find(f => units.some(u => u !== f && u.low < f.top && u.top > f.low)); if (!first) return undefined
  // All that is at the same height as a frame, and as what stands beside that.
  const band = new Set([first]); let from = first.low, to = first.top
  for (let more = true; more;) { more = false; for (const u of units) if (!band.has(u) && u.low < to && u.top > from && (u.lines.length > 1 || u.low >= from - 1)) { band.add(u); if (u.lines.length > 1) { from = Math.min(from, u.low); to = Math.max(to, u.top) } more = true } }
  const sides: { x: number; right: number; units: typeof units }[] = []
  for (const u of [...band].sort((a, b) => a.x - b.x)) { const last = sides.at(-1); if (last && u.x < last.right - 1) { last.units.push(u); last.right = Math.max(last.right, u.right) } else sides.push({ x: u.x, right: u.right, units: [u] }) }
  if (sides.length < 2) return undefined
  // A column of text goes on below the last of what stands beside it.
  const later = units.filter(u => !band.has(u) && u.low < to - 1).sort((a, b) => b.top - a.top)
  for (const u of later) {
    const side = sides.find(s => u.x >= s.x - 9 && u.right <= s.right + 9), size = u.lines[0]!.size
    if (!side || sides.some(s => s !== side && later.some(o => o.low < u.top && o.top > u.low && o.right > s.x && o.x < s.right)) || Math.min(...side.units.map(o => o.low)) - u.top > size * 1.6) break
    side.units.push(u); band.add(u)
  }
  const out: L[][] = [], add = (all: L[]) => { if (all.length) out.push(all) }, rest = units.filter(u => !band.has(u))
  add(rest.filter(u => u.low >= to - 1).flatMap(u => u.lines))
  for (const side of sides) { let open: L[] = []; for (const u of side.units.sort((a, b) => b.top - a.top)) if (frames.includes(u)) { add(open); open = []; add(u.lines) } else open.push(...u.lines); add(open) }
  add(rest.filter(u => u.low < to - 1).flatMap(u => u.lines))
  return out.length > 1 ? out : undefined
}

/** Whether the number of each line is said again before the place for its amount: such a grid is read row by row, wherever there is white. */
export const numbered = <L extends Spot>(lines: L[]): boolean => counted(lines).length > 2
function counted<L extends Spot>(lines: L[]): L[] {
  const name = (t: string) => /^(\d{1,2}) ?([a-z]?)(?=\s|$)/.exec(t)?.slice(1).join('')
  return lines.filter(l => { const own = name(l.text); return !!own && lines.some(o => o !== l && o.x > l.x + l.size * 8 && Math.abs(o.y - l.y) < l.size && o.text.replace(/\s/g, '') === own) })
}

/** Puts together the lines of each choice that has a square to check, and of words set in the middle of a narrow box beside others. */
export function choices<L extends Spot>(lines: L[], { across, checks }: Rules, into: Map<L, L>): L[] {
  if (lines.length > 600) return lines
  const gone = new Set<L>(), taken = new Set<L>(), sorted = [...lines].filter(l => !l.grid).sort((a, b) => b.y - a.y || a.x - b.x)
  const ruled = (a: L, b: L) => across.some(r => r.at < a.y && r.at > b.y + b.size * 0.5 && r.from < b.x + 12 && r.to > b.x + b.size)
  const join = (all: L[]) => { const [first, ...more] = all; for (const l of all) taken.add(l); for (const l of more) { first!.text += (/\p{L}-$/u.test(first!.text) ? '' : ' ') + l.text; first!.right = Math.max(first!.right, l.right); into.set(l, first!); gone.add(l) } }
  const below = (l: L, same: (o: L) => boolean) => sorted.find(o => o !== l && !taken.has(o) && l.y - o.y > l.size * 0.6 && l.y - o.y < l.size * 1.75 && Math.abs(o.size - l.size) < 0.6 && same(o) && !ruled(l, o))
  for (const l of sorted) {
    if (taken.has(l)) continue
    const stack = [l]; for (let o: L | undefined = l; (o = below(o, n => Math.abs(n.x - l.x) < 2.5)) && stack.length < 40;) stack.push(o)
    if (stack.length < 2) continue
    const middle = (o: L) => o.y + o.size * 0.35, own = checks.filter(c => c.right <= l.x + 1.5 && l.x - c.right < l.size * 2 && (c.y + c.top) / 2 < middle(l) + l.size * 0.6 && (c.y + c.top) / 2 > middle(stack.at(-1)!) - l.size * 0.6).map(c => (c.y + c.top) / 2).sort((a, b) => b - a).filter((at, i, all) => !i || all[i - 1]! - at > 2)
    if (!own.length) continue
    const gap = (i: number) => stack[i - 1]!.y - stack[i]!.y, near = (at: number) => stack.reduce((best, o, i) => Math.abs(middle(o) - at) < Math.abs(middle(stack[best]!) - at) ? i : best, 0), tight = Math.min(...stack.slice(1).map((_, i) => gap(i + 1))) + 0.8
    // Between two squares, a new choice begins after the widest gap, or else at the line beside the square.
    const starts = own.map((at, k) => { const here = near(at); if (!k) { let i = here; while (i > 0 && gap(i) < Math.min(tight, l.size * 1.4) && !/[.:;?]$/.test(stack[i - 1]!.text) && Math.abs(middle(stack[here]!) - at) > l.size * 0.25) i--; return i } let best = here; for (let i = here; i > near(own[k - 1]!); i--) if (gap(i) > gap(best) + 0.8) best = i; return best })
    for (const [k, from] of starts.entries()) {
      const end = starts[k + 1] ?? stack.length, all = [stack[from]!]
      for (let i = from + 1; i < end && all.length < 6 && gap(i) < Math.min(tight, l.size * 1.4) && (!/[.:;?]$/.test(stack[i - 1]!.text) || (middle(stack[i - 1]!) > own[k]! + l.size * 0.12 && middle(stack[i]!) < own[k]! - l.size * 0.12)) && !ENTRY.test(stack[i]!.text) && !/^[▶►•]/.test(stack[i]!.text); i++) all.push(stack[i]!)
      join(all); all[0]!.fresh = true; all[0]!.choice = true
    }
  }
  // Names set in the middle, as beside choices.
  const near = checks.some(c => lines.some(l => c.right <= l.x + 1.5 && l.x - c.right < l.size * 2 && Math.abs((c.y + c.top) / 2 - l.y - l.size * 0.35) < l.size))
  const checked = (l: L) => checks.some(c => c.right <= l.x + 1.5 && l.x - c.right < l.size * 2 && c.y < l.y + l.size && c.top > l.y)
  const usual = median(sorted.map(l => l.size))
  if (near || sorted.some(l => l.size > usual * 1.3)) for (const l of sorted) {
    if (taken.has(l) || checked(l) || (!near && l.size < usual * 1.3) || l.right - l.x > l.size * 30) continue
    const center = (o: L) => (o.x + o.right) / 2, all = [l]
    for (let o: L | undefined = l; all.length < 5 && (o = below(o, n => Math.abs(center(n) - center(l)) < 2 && n.right - n.x < l.size * 30 && l.size * 1.45 > all.at(-1)!.y - n.y));) all.push(o)
    // Two lines can be centered by chance, unless the first is only a number.
    if (all.length < (WORDS.test(l.text) && l.size < usual * 1.3 ? 3 : 2) || !all.slice(1).some(o => Math.abs(o.x - l.x) > 2.5) || all.slice(1).some(o => checked(o) || !WORDS.test(o.text) || ENTRY.test(o.text)) || !(WORDS.test(l.text) || /^\d{1,3}[a-z]?\.?$/.test(l.text))) continue
    if (lines.some(o => !all.includes(o) && !gone.has(o) && o.y < l.y + l.size && o.y > all.at(-1)!.y - l.size)) { join(all); l.fresh = true }
  }
  return lines.filter(l => !gone.has(l))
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
  if (lines.filter(l => APART.test(l.text)).length > 1) for (const l of lines) l.text = l.text.replace(APART, '$1$2')
  const lettered = new Set(lines.filter(l => LETTER.test(l.text)).map(l => l.text[0])).size > 2
  // Under a line to write on, or the next in a list.
  const begins = (l: L, above: L | undefined) => !!above && ((lettered && LETTER.test(l.text)) || /^[▶►]\s?\p{L}/u.test(l.text) || (!/^\p{Ll}/u.test(l.text) && across.some(r => r.at < above.y && r.at > l.y + l.size * 0.5 && r.from < l.x + 12 && r.to > l.x + l.size)) || (/^\d{1,2}\s?[a-z]\s\p{Lu}/u.test(l.text) || ENTRY.test(l.text) && (l.x < above.x - l.size || /[;.:](?:\s(?:and|or))?$/.test(above.text))))
  // What goes on starts where the words above it start, or is set in the middle under them.
  const elsewhere = (l: L, above: L | undefined) => { if (!above || label || above.grid || BULLET.test(above.text) || !/^\p{Lu}/u.test(l.text)) return false; const words = left.get(above); return words === undefined ? l.x - above.x > l.size * 6 && Math.abs(l.x + l.right - above.x - above.right) > 12 : l.x > above.x + 2 && Math.abs(l.x - words) > l.size }
  const bare = lines.every(l => BARE.test(l.text)), out: L[] = []; let above: L | undefined, several = false; /** Where the words of a line begin after its number, and how far down it goes. */ const left = new Map<L, number>(), low = new Map<L, number>()
  for (const row of rows) {
    let before: L | undefined; const first = out.length
    for (const l of row.sort((a, b) => a.x - b.x)) {
      if (l.grid) { out.push(l); continue }
      const walled = !!before && down.some(r => r.at > before!.right - 2 && r.at < l.x + 2 && r.from < l.y + l.size * 0.4 && r.to > l.y + l.size * 0.2), checked = checks.some(c => c.right <= l.x + 1 && l.x - c.right < l.size * 2 && Math.abs((c.y + c.top) / 2 - l.y - l.size * 0.35) < l.size * 0.45)
      if (before && !walled && (NAME.test(before.text) || BULLET.test(before.text)) && l.x - before.right < l.size * 5 && !BARE.test(l.text)) { left.set(before, l.x); Object.assign(before, { text: `${before.text} ${l.text}`, right: l.right, size: l.size, fresh: true, aside: false }); into.set(l, before); continue }
      l.text = l.text.replace(/(?:(?:^|\s)\.)+\s*$|(?:\s?\.){4,}\s*$/, '').trim(); if (!l.text) continue
      // The number of a choice stands before its square, and "1 b" is what the end of the line calls 1b.
      const digit = checked && before && !before.grid ? /\s(?:\.\s)*(\d)$/.exec(before.text) : null; if (digit) { before!.text = before!.text.slice(0, digit.index).replace(/(?:\s\.)+$/, ''); l.text = `${digit[1]} ${l.text}` }
      const loose = /^(\d{1,2}) ([a-z])$/.exec(l.text); if (loose && lines.some(o => o !== l && o.text === loose[1]! + loose[2]!)) l.text = loose[1]! + loose[2]!
      // Words side by side, each of which goes on below itself.
      const up = !checked && !l.choice && !label && (several || row.length > 1) && !ENTRY.test(l.text) && !(lettered && LETTER.test(l.text)) && !NAME.test(l.text) && !BARE.test(l.text) ? out.slice(0, first).findLast(o => !o.grid && !o.aside && (Math.abs((left.get(o) ?? o.x) - l.x) < 2.5 || (/^(?:\d+ )?\p{Ll}/u.test(l.text) && !LETTER.test(l.text) && NAMED.test(o.text) && l.x - o.x > o.size && l.x - o.x < o.size * 4.5)) && (low.get(o) ?? o.y) - l.y > l.size * 0.6 && (low.get(o) ?? o.y) - l.y < l.size * 1.35 && Math.abs(o.size - l.size) < 0.6 && !/[.:;?]$/.test(o.text) && !across.some(r => r.at < (low.get(o) ?? o.y) && r.at > l.y + l.size * 0.5 && r.from < l.x + 12 && r.to > l.x + l.size)) : undefined
      if (up && !lines.some(o => o !== up && o !== l && into.get(o) !== up && o.y > l.y + l.size * 0.6 && o.y - l.y < l.size * 1.35 && o.x < l.right && o.right > l.x)) { up.text += (/\p{L}-$/u.test(up.text) ? '' : ' ') + l.text; low.set(up, l.y); into.set(l, up); before = undefined; continue }
      l.aside = bare || /^[—–-]+$/.test(l.text) || (walled && BARE.test(l.text)) || (BARE.test(l.text) ? undefined : false)
      if (!label && row.length === 1 && !several && !checked && above && !above.grid && above === out.at(-1) && /^\p{Ll}/u.test(l.text) && !LETTER.test(l.text) && !/[.:;?!]$/.test(above.text) && (low.get(above) ?? above.y) - l.y < l.size * 1.8 && Math.abs(above.size - l.size) < 0.6) l.fresh = false
      else if (label) l.fresh = !out.length || Math.abs(out.at(-1)!.size - l.size) >= 0.6 || out.at(-1)!.y - l.y > l.size * 2.2; else if (before && !walled && !checked && !/[.:?]$/.test(before.text) && /^(?:[,;.]\s?)?\p{Ll}/u.test(l.text)) l.fresh = false // A sentence with places to write in goes on after each.
      else if (before || checked || !out.length || begins(l, above) || elsewhere(l, above) || (above && !above.grid && /^\p{Lu}/u.test(l.text) && (low.get(above) ?? above.y) - l.y > Math.max(above.size, l.size) * 2.4) || l.choice || (several && !/^(?:\d+ )?[\p{Ll}(]/u.test(l.text))) l.fresh = true
      out.push(before = l)
    }
    // The strokes and dashes between the places for numbers.
    if (out.length > first + 1) for (const l of out.slice(first)) if (BARE.test(l.text)) l.aside = true
    if (out.length > first) several = out.slice(first).filter(l => !l.aside).length > 1; above = out.slice(first).find(l => !l.aside) ?? above
  }
  return out
}

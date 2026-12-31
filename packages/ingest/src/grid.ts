// SPDX-License-Identifier: AGPL-3.0-only
/** A stretch of a line without a wide gap in it: a word, a few words, or what one cell of a table holds. */
export interface Part { text: string; x: number; right: number; /** Of its letters, where the line has others too. */ size?: number }
export interface Placed { text: string; x: number; right: number; y: number; size: number; parts?: Part[] }
interface Column { x: number; right: number }
export interface Grid<L> { lines: L[]; text: string; header: boolean; x: number; right: number; y: number; low: number; columns: Column[]; /** It goes on with the table that ended the page before. */ goesOn?: boolean; /** Nothing but its numbers says that it is a table. */ bare?: boolean }

export const CAPTION = /^(?:table|tab\.)\s?(?:[A-Z]{0,2}\d|[IVX]+\b)/i, NOTE = /^(?:notes?|sources?|key)\b\s?[:.]/i
const NUMBER = /^[^\p{L}]*\d[^\p{L}]*(?:[\p{L}%°/]{1,5}[^\p{L}]*)?$|^[-–—−✓✗×•*.]+$|^(?:n\/?a|yes|no)$/iu, YEAR = /^(?:19|20)\d\d$/, ORDER = /^\d+(?:st|nd|rd|th)$/
const BULLET = /^[•▪◦‣●■]$/, LITTLE = /\b(?:the|an?|is|are|was|and|for|with|of|to|in|by|on|that|this|which|it|or)\b/gi
const LEADERS = /(?:\s?\.){4,}/g
const words = (s: string) => s.split(/\s+/).filter(Boolean).length
const middle = (v: number[]) => [...v].sort((a, b) => a - b)[v.length >> 1] ?? 0

interface Row<L> { y: number; size: number; cells: Part[]; lines: L[] }
interface Full { y: number; low: number; cells: string[]; spans: [number, number, Part][] }

function rowsOf<L extends Placed>(lines: L[]): Row<L>[] {
  const rows: Row<L>[] = []
  for (const l of [...lines].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const row = rows.at(-1), cells = l.parts?.length ? l.parts : [{ text: l.text, x: l.x, right: l.right }]
    if (row && row.y - l.y <= Math.min(2, l.size * 0.25)) { row.cells.push(...cells); row.lines.push(l); row.size = Math.max(row.size, l.size) } else rows.push({ y: l.y, size: l.size, cells: [...cells], lines: [l] })
  }
  for (const r of rows) {
    r.cells.sort((a, b) => a.x - b.x); const every = r.cells
    // Dots that lead the eye to a number are not cells. A dot alone can be: some tables print it for what is not known.
    const dot = (c?: Part) => !!c && /^[.\s]+$/.test(c.text), near = (a?: Part, b?: Part) => dot(a) && dot(b) && b!.x - a!.right < r.size * 2.5, runs = r.cells.map((c, i, all) => near(all[i - 1], c) || near(c, all[i + 1])); if (runs.filter(Boolean).length > 2) r.cells = every.some((_, i) => !runs[i]) ? every.filter((_, i) => !runs[i]) : [{ text: '.', x: every[0]!.x, right: every.at(-1)!.right }]
    // A bullet belongs to what follows it.
    // So does the sign of a currency, which can stand apart at the edge of its column.
    r.cells = r.cells.flatMap((c, i, all) => { const next = all[i + 1], last = all[i - 1], coin = (a?: Part, b?: Part) => !!a && !!b && /^[$€£¥]$/.test(a.text) && /^[(\d]/.test(b.text) && b.x - a.right < r.size * 4; return coin(c, next) ? [] : [coin(last, c) ? { ...c, text: last!.text + c.text, x: last!.x } : c] })
    r.cells = r.cells.flatMap((c, i) => { const next = r.cells[i + 1], last = r.cells[i - 1]; return next && BULLET.test(c.text) ? [] : [last && BULLET.test(last.text) ? { ...c, x: last.x } : c] })
  }
  return rows
}

/** Where the columns are, judged by the rows that have a cell in each. */
function columnsOf<L>(rows: Row<L>[]): Column[] | undefined {
  const counts = rows.map(r => r.cells.length), most = Math.max(...counts), enough = Math.max(2, rows.length * 0.2)
  for (let n = most; n >= 2 && n >= most - 4; n--) {
    const full = rows.filter(r => r.cells.length === n); if (full.length < enough) continue
    const columns = Array.from({ length: n }, (_, k) => ({ x: Math.min(...full.map(r => r.cells[k]!.x)), right: Math.max(...full.map(r => r.cells[k]!.right)) }))
    if (columns.every((c, k) => !k || c.x > columns[k - 1]!.right + 1)) return columns
  }
  return undefined
}

/** Rows with the lines that are too close to be rows of their own, where a cell takes two lines and the others stand in the middle. */
function closed<L>(rows: Row<L>[]): Row<L>[] {
  const out: Row<L>[] = []; let low = Infinity
  for (const r of rows) {
    const last = out.at(-1); if (!last || low - r.y >= r.size * 0.75) out.push({ ...r, cells: r.cells.map(c => ({ ...c })) }); else {
      for (const c of r.cells) { const over = last.cells.find(o => o.x < c.right && o.right > c.x); if (over) { over.x = Math.min(over.x, c.x); over.right = Math.max(over.right, c.right) } else last.cells.push({ ...c }) }
      last.cells.sort((a, b) => a.x - b.x)
    }
    low = r.y
  }
  return out
}

/** Where names take two lines and the numbers stand in the middle of them, no line has all the cells, but the rows do. */
function columnsFrom<L>(rows: Row<L>[], many: Row<L>[], alone: boolean): Column[] | undefined {
  const plain = columnsOf(many); if (plain && many.length > rows.length * 0.6) return plain
  const whole = closed(rows), better = whole.length > 2 && whole.length < rows.length * 0.7 ? columnsOf(whole) : undefined
  if (plain) return alone && better && better.length === plain.length + 1 && whole.filter(r => r.cells.length === better.length).length >= whole.length * 0.7 ? better : plain
  return alone ? better ?? columnsOf(whole) : undefined
}

/** Without a title, few rows or only two columns are a table when every name has its number and the numbers stand under each other. */
function bare<L>(filled: string[][], all: number, heads: string[], full: Full[], rows: Row<L>[], columns: Column[]): boolean {
  const led = filled.some(c => c.join(' ').search(LEADERS) >= 0); filled = filled.map(c => c.map(x => x.replace(LEADERS, '').trim()))
  const n = columns.length, values = filled.flatMap(c => c.slice(1).filter(Boolean)), named = heads.slice(1).every(h => /\p{L}{2}|%|\$/u.test(h)), amount = values.some(v => /[$€£¥%]|\d[.,]\d/.test(v))
  // Dots lead to the numbers of pages too.
  if ((led && !amount) || filled.length < (named && amount ? 2 : 3) || filled.length < all * 0.7 || values.length < filled.length * (n - 1) * 0.8) return false
  if (values.some(v => !NUMBER.test(v)) || values.filter(v => /\d/.test(v)).length < values.length * 0.8 || values.every(v => YEAR.test(v))) return false
  // Numbers among the names of columns are a row without a name, and rows that begin small go on from text above.
  if (heads.some(h => /\d[.,]\d|[$€£¥]\s?\d/.test(h)) || /^\p{Ll}/u.test(filled[0]![0]!) || filled.some(c => NUMBER.test(c[0]!) && !/(?:19|20)\d\d/.test(c[0]!) && !ORDER.test(c[0]!))) return false
  // A name whose dots lead to nothing has lost its number.
  if (rows.some(r => r.cells.length === 1 && /^\p{Lu}/u.test(r.cells[0]!.text) && r.cells[0]!.text.search(LEADERS) >= 0)) return false
  // Years and dates can be the names of rows, where the columns have theirs.
  const word = (c: string[]) => /\p{L}{2}/u.test(c[0]!), dated = (c: string[]) => /(?:19|20)\d\d/.test(c[0]!)
  if (!filled.every(c => word(c) || (dated(c) && named))) return false
  // What to do on a line of a worksheet is text, and so is a sentence that ends in a number.
  const lengths = filled.map(c => words(c[0]!)); if (middle(lengths) > 7 || Math.max(...lengths) > 16 || filled.some(c => /^(?:\d{1,2}[a-z]?\.|step \d|line \d)/i.test(c[0]!) || /[,;:]$|\p{L}\. \p{Lu}/u.test(c[0]!))) return false
  // The pages in a list of contents, and things that are only counted.
  const last = filled.map(c => c.at(-1)!); if (last.every(v => /^(?:\d{1,4}|[ivxl]+)$/.test(v)) && last.every((v, i) => !i || +v >= +last[i - 1]!)) return false
  // Numbers in a column share an edge or a middle.
  return columns.slice(1).every(k => {
    const own = rows.filter(r => full.some(f => r.y <= f.y && r.y >= f.low)).flatMap(r => r.cells.filter(c => NUMBER.test(c.text) && c.x >= k.x - 1 && c.right <= k.right + 1)), wide = (f: (c: Part) => number) => { const v = own.map(f), m = middle(v); return v.filter(x => Math.abs(x - m) < 2.5).length >= v.length * 0.75 }
    return own.length > 1 && (wide(c => c.right) || wide(c => c.x) || wide(c => (c.x + c.right) / 2))
  })
}

function build<L extends Placed>(rows: Row<L>[], captioned: boolean, given?: Column[], /** Nothing else can be beside it. */ alone = false): Omit<Grid<L>, 'lines'> | undefined {
  const many = rows.filter(r => r.cells.length > 1), columns = given ?? (many.length >= (captioned ? 2 : 3) ? columnsFrom(rows, many, alone) : undefined); if (!columns) return
  const n = columns.length; let clashes = 0
  // Rows whose lines are closer than lines of text can be are one row, with its cells set at different heights.
  const full: Full[] = []
  for (const r of rows) {
    const cells: string[] = Array(n).fill(''), spans: Full['spans'] = []
    for (const c of r.cells) {
      const over = columns.flatMap((k, i) => Math.min(k.right, c.right) - Math.max(k.x, c.x) > 1 ? [i] : []), pieces = c.text.split(' ')
      if (over.length > 1 && pieces.length === over.length && pieces.every(p => /\d/.test(p))) { over.forEach((k, i) => { if (cells[k]) clashes++; cells[k] = `${cells[k]} ${pieces[i]}`.trim() }); continue }
      if (over.length > 1) { spans.push([over[0]!, over.at(-1)!, c]); continue }
      const [far, nearest] = columns.map((k, i) => [Math.max(k.x - c.right, c.x - k.right), i] as const).sort((a, b) => a[0] - b[0])[0]!, at = over[0] ?? nearest
      // Far from every column it belongs to something else.
      if (far > r.size * 3) clashes++
      if (cells[at]) clashes++
      cells[at] = `${cells[at]} ${c.text}`.trim()
    }
    const last = full.at(-1)
    // Two numbers in one column are two rows, however close, unless the second is in brackets.
    const twice = !!last && cells.some((c, i) => c && last.cells[i] && !/^[(±]/.test(c) && NUMBER.test(c) && NUMBER.test(last.cells[i]!))
    if (last && !twice && last.low - r.y < r.size * 0.75) {
       cells.forEach((c, i) => { if (c) last.cells[i] = `${last.cells[i]} ${c}`.trim() }); last.spans.push(...spans); last.low = r.y } else full.push({ y: r.y, low: r.y, cells, spans })
  }
  if (clashes > (given ? 0 : Math.max(1, rows.length * 0.1))) return
  // A name that takes two lines, or one that stands over several rows.
  const only = (f: Full) => !!f.cells[0] && !f.spans.length && f.cells.slice(1).every(c => !c), pitch = middle(full.slice(1).flatMap((f, i) => only(f) || only(full[i]!) ? [] : [full[i]!.low - f.y])) || Infinity
  const join = (a: Full, b: Full) => { a.cells = a.cells.map((c, i) => `${c} ${b.cells[i]}`.trim()); a.spans.push(...b.spans); a.low = b.low }
  for (let i = 0; i < full.length; i++) {
    const f = full[i]!, up = full[i - 1], down = full[i + 1], above = up ? up.low - f.y : Infinity, below = down ? f.low - down.y : Infinity, small = (s: string) => /^[\p{Ll}(&]/u.test(s)
    if (only(f)) {
      if (down && below <= above + 1 && (small(down.cells[0]!) || (below < pitch * 0.85 && down.cells[0]))) { join(f, down); full.splice(i + 1, 1); i--; continue }
      if (up && (small(f.cells[0]!) || above < pitch * 0.85) && above < pitch * 1.2) { join(up, f); full.splice(i--, 1) }
    } else if (up && !f.cells[0] && !f.spans.length && above < pitch * 0.85 && f.cells.every(c => !c || !NUMBER.test(c))) { join(up, f); full.splice(i--, 1) }
  }
  const data = (f: Full) => { const c = f.cells.slice(1).filter(Boolean); return c.length > 0 && c.filter(x => NUMBER.test(x) && !YEAR.test(x) && !ORDER.test(x)).length >= c.length / 2 }
  // The names of the columns can take several rows, some of them over more than one column.
  let from = full.findIndex((f, i) => data(f) && (!!f.cells[0] || f.cells.filter(c => /^\D?\d+\.\d+\D?$/.test(c)).length > 1) && i < 9); const numbers = from >= 0
  if (from < 0) from = captioned ? 1 : 0
  // The last of them can be the name of the first group of rows.
  if (from > 1 && only(full[from - 1]!) && full[from - 1]!.low - full[from]!.y > pitch * 0.85) from--
  // A line over all the columns, the first of them too, is the name of a group of rows.
  while (from > 1 && full[from - 1]!.spans.length === 1 && full[from - 1]!.spans[0]![0] === 0 && full[from - 1]!.spans[0]![1] > 1 && full[from - 1]!.cells.every(c => !c)) from--
  // Two rows with a name of their own are not both names of columns.
  const own = full.slice(0, from).flatMap((f, i) => f.cells[0] && !only(f) ? [i] : []); if (own.length > 1) from = own[0]! + 1
  if (from > 5 || full.slice(0, from).filter(f => !f.cells[0] && data(f)).length > 2) return
  const heads: string[] = Array(n).fill('')
  for (const [i, f] of full.slice(0, from).entries()) {
    for (const [a, b, part] of f.spans) {
      // A name over several columns has the name of each below it. Otherwise it is several names, close together.
      const each: string[] = Array(n).fill(''), below = full.slice(i + 1, from).some(g => g.cells.slice(a, b + 1).some(Boolean) || g.spans.some(s => s[0] <= b && s[1] >= a)); let at = 0
      if (!below) for (const w of part.text.split(' ')) { const x = part.x + (part.right - part.x) * (at + w.length / 2) / part.text.length; at += w.length + 1; const k = columns.slice(a, b + 1).map((c, k) => [Math.max(c.x - x, x - c.right), k + a] as const).sort((p, q) => p[0] - q[0])[0]![1]; each[k] = `${each[k]} ${w}`.trim() }
      for (let k = a; k <= b; k++) heads[k] = `${heads[k]} ${!below && each.slice(a, b + 1).every(Boolean) ? each[k] : part.text}`.trim()
    }
    f.cells.forEach((c, k) => { if (c) heads[k] = `${heads[k]} ${c}`.trim() })
  }
  // Two rows without names of columns are too little to tell.
  if (!given && !heads.some(Boolean) && full.length < 3) return
  let body = full.slice(from).map(f => { const c = [...f.cells]; for (const [a, , t] of f.spans) c[a] = `${c[a]} ${t.text}`.trim(); return c })
  let filled = body.filter(c => c.filter(Boolean).length > 1), rest = filled.flatMap(c => c.slice(1).filter(Boolean)), share = rest.filter(c => NUMBER.test(c)).length / Math.max(1, rest.length)
  const small = !captioned && !given && alone && !!numbers && bare(filled, body.length, heads, full.slice(from), rows, columns)
  const plain = n > 2 && share >= 0.6 && filled.length > 2 && filled.filter(c => /\p{L}{2}/u.test(c[0]!)).length >= filled.length * 0.5
  if (small) { body = body.map(c => c.map(x => x.replace(LEADERS, '').replace(/(?: \.)+$/, '').trim())); filled = body.filter(c => c.filter(Boolean).length > 1) }
  if (filled.length < (given ? 1 : captioned || small ? 2 : 3) || rest.length < filled.length * (n - 1) * 0.5 || filled.length < body.length * 0.5) return
  if (captioned ? share < 0.3 && rest.reduce((a, c) => a + words(c), 0) / rest.length > 4 : !small && (n < 3 || share < 0.6 || !numbers)) return
  if (rest.some(c => words(c) > 25) || body.flat().filter(c => c.includes('=')).length > rest.length * 0.15) return
  if (body.filter(c => c.some(x => /(?:\.\s?){5}/.test(x))).length > body.length * 0.2) return
  if (!small && filled.filter(c => /\p{L}{2}/u.test(c[0]!)).length < filled.length * (captioned ? 0.2 : 0.5)) return
  // A list of contents, with its page numbers.
  const pages = filled.map(c => c[1]!); if (n === 2 && pages.length > 3 && pages.every(c => /^(?:\d{1,4}|[ivxl]+)$/.test(c)) && pages.filter((c, i) => i && +c < +pages[i - 1]!).length < pages.length * 0.15) return
  // Words among numbers come from something beside the table.
  for (let k = 1; k < n; k++) { const own = filled.map(c => c[k]!).filter(Boolean); if (own.filter(c => NUMBER.test(c)).length > own.length * 0.6 && own.some(c => words(c) > 3 && /\p{L}{3}/u.test(c))) return }
  const named = heads.slice(1).filter(Boolean).length >= (n - 1) / 2, line = (c: string[]) => c.map(x => x.replaceAll('|', '¦')).slice(0, c.findLastIndex(Boolean) + 1).join(' | ')
  return { text: [...(heads.some(Boolean) ? [line(heads)] : []), ...body.map(line)].join('\n'), header: named, x: columns[0]!.x, right: columns.at(-1)!.right, y: rows[0]!.y, low: rows.at(-1)!.y, columns, ...(small && !plain && { bare: true }) }
}

/** The title of a table and the names of its columns, alone at the bottom of a page. The rest is on the next one. */
export function stub<L extends Placed>(lines: L[]): { lines: L[]; columns: Column[] } | undefined {
  const rows = rowsOf(lines); while (/^[-–—\s]*(?:\d{1,4}|[ivxlc]+)[-–—\s]*$/i.test(rows.at(-1)?.cells.map(c => c.text).join(' ') ?? '')) rows.pop()
  const at = rows.findLastIndex(r => CAPTION.test(r.cells[0]!.text)), under = rows.slice(at + 1)
  return at < 0 || !under.length || under.length > 6 || (under.length > 3 || Math.max(...under.map(r => r.cells.length)) < 3) && under.some(r => r.cells.length < 2) || under.some((r, i) => rows[at + i]!.y - r.y > r.size * 3.3) ? undefined : { lines: rows.slice(at).flatMap(r => r.lines), columns: under.reduce((a, r) => r.cells.length >= a.cells.length ? r : a).cells }
}

/** Numbers go on beside it, so it is a piece of a wider table that was divided. */
export function torn<L extends Placed>(g: Grid<L>, all: L[]): boolean {
  if (!g.bare) return false
  const own = new Set(g.lines), rows = rowsOf(g.lines), on = rows.filter(r => { const next = all.filter(l => !own.has(l) && Math.abs(l.y - r.y) < 3 && l.x > g.right).sort((a, b) => a.x - b.x)[0]; return next && NUMBER.test((next.parts?.[0]?.text ?? next.text).trim()) })
  return on.length > rows.length * 0.3
}

/** The tables on a page or in a column. It would rather miss one than take text for one. */
export function grids<L extends Placed>(lines: L[], /** The lines are of a whole page, which may have text beside the table. */ page = false, /** The table that ended the page before. */ before?: Pick<Grid<L>, 'columns'>, /** It is known that there is a title. */ titled = false): Grid<L>[] {
  if (lines.length > 3000) return []
  const rows = rowsOf(lines), found: Grid<L>[] = []
  // Long names of columns stand above more cells than they seem to have themselves.
  const names = (r: Row<L>) => r.cells.length > 1 && !/[.;,]$/.test(r.cells.at(-1)!.text) && (rows[rows.indexOf(r) + 1]?.cells.length ?? 0) > r.cells.length
  const named = (r: Row<L>) => r.cells.length > 2 && r.cells.slice(1).every(c => words(c.text) < 5) && r.cells.slice(1).filter(c => NUMBER.test(c.text)).length >= (r.cells.length - 1) / 2
  const single = (r: Row<L>) => !page && r.cells.length === 2 && NUMBER.test(r.cells[1]!.text)
  const prose = (r: Row<L>) => !names(r) && !named(r) && !single(r) && r.cells.some(c => words(c.text) > 7 && (c.text.match(LITTLE)?.length ?? 0) > 1), stops = (r: Row<L>) => CAPTION.test(r.cells[0]!.text) || NOTE.test(r.cells[0]!.text) || prose(r)
  // At the top of a page, with the same columns, it is the rest of that table, even if it is one row.
  const first = (i: number, run: Row<L>[]) => {
    if (!before || i > 1) return
    const own = build(run, true), same = own && own.columns.length === before.columns.length && own.columns.every((c, k) => Math.min(c.right, before.columns[k]!.right) > Math.max(c.x, before.columns[k]!.x)), rest = same ? own : build(run, true, before.columns)
    return rest && { ...rest, goesOn: true }
  }
  for (let i = 0; i < rows.length;) {
    if (rows[i]!.cells.length < 2 || stops(rows[i]!)) { i++; continue }
    let j = i + 1; while (j < rows.length && !stops(rows[j]!) && rows[j - 1]!.y - rows[j]!.y <= Math.max(rows[j]!.size, rows[j - 1]!.size) * 3.3) j++
    // Names of columns that begin higher than the others.
    while (i > 0 && !stops(rows[i - 1]!) && rows[i - 1]!.cells.length === 1 && words(rows[i - 1]!.cells[0]!.text) < 5 && rows[i - 1]!.y - rows[i]!.y < rows[i]!.size * 1.3 && !(rows[i - 2] && stops(rows[i - 2]!) && rows[i - 2]!.y - rows[i - 1]!.y < rows[i - 1]!.size * 1.5) && !found.at(-1)?.lines.includes(rows[i - 1]!.lines[0]!)) i--
    let end = j; while (end > i && rows[end - 1]!.cells.length < 2) end--
    // With nothing beside its title, there is nothing beside the table either.
    const above = rows[i - 1], alone = !!above && above.cells.length === 1 && CAPTION.test(above.cells[0]!.text)
    // The last name can go on below. Closer than lines of text can be, it is of the same row.
    while (end < j && rows[end - 1]!.y - rows[end]!.y < rows[end]!.size * (/^[\p{Ll}(]/u.test(rows[end]!.cells[0]!.text) ? 1.5 : alone || !page ? 0.75 : 0)) end++
    const captioned = titled || [...rows.slice(Math.max(0, i - 7), i), ...rows.slice(j, j + 3)].some(r => r.cells.some(c => CAPTION.test(c.text))), run = rows.slice(i, end)
    // The names of the rows may be long. Text at every height may not.
    const from = Math.min(...run.map(r => r.cells[0]!.x)), text = page ? run.flatMap(r => r.cells).filter((c, i, all) => words(c.text) > 4 && c.text.match(LITTLE) && all.findIndex(o => o.text === c.text) === i) : [], inside = text.filter(c => c.x > from + 12).length
    const grid = first(i, run) ?? (inside > Math.max(1, run.length * 0.06) || (!alone && text.length > run.length * 0.3) ? undefined : build(run, captioned, undefined, alone || !page))
    if (grid) found.push({ ...grid, lines: run.flatMap(r => r.lines) })
    i = Math.max(j, i + 1)
  }
  return found
}

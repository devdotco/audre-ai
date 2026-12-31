// SPDX-License-Identifier: AGPL-3.0-only
/** A Word file does not hold the numbers of its lists and sections, only rules for counting them. "See 2.3(a)" means nothing without them, so they are counted here. */
import { all, parseXml, type Xml } from './xml.ts'

interface Level { start: number; format: string; text: string; legal: boolean; restart: number | undefined; style: string | undefined }
interface Counted { list: string; levels: Map<number, Level>; first: Map<number, number> }

const LEVELS = 9, val = (n: Xml | undefined) => n?.attrs['w:val'], child = (n: Xml | undefined, name: string) => n?.children.find(c => c.name === name)
const whole = (s: string | undefined) => s !== undefined && /^\d{1,6}$/.test(s) ? +s : undefined
const off = (n: Xml | undefined) => /^(?:0|false|off)$/.test(val(n) ?? '')

const roman = (n: number) => ([[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as const).reduce((out, [v, s]) => { while (n >= v) { out += s; n -= v } return out }, '')
// After z, Word goes on with aa, bb, cc.
const letter = (n: number) => String.fromCharCode(97 + (n - 1) % 26).repeat(Math.ceil(n / 26))
const ORDINAL = (n: number) => `${n}${/1\d$/.test(String(n)) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
const WORDS = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ')
const FORMATS: Record<string, (n: number) => string> = {
  decimal: String, decimalZero: n => String(n).padStart(2, '0'), none: () => '', ordinal: ORDINAL,
  lowerRoman: roman, upperRoman: n => roman(n).toUpperCase(), lowerLetter: letter, upperLetter: n => letter(n).toUpperCase(),
  cardinalText: n => { const w = WORDS[n - 1]; return w ? w[0]!.toUpperCase() + w.slice(1) : String(n) },
}

function readLevel(l: Xml): Level {
  return { start: whole(val(child(l, 'start'))) ?? 0, format: val(child(l, 'numfmt')) ?? 'decimal', text: val(child(l, 'lvltext')) ?? '', legal: !!child(l, 'islgl') && !off(child(l, 'islgl')), restart: whole(val(child(l, 'lvlrestart'))), style: val(child(l, 'pstyle')) }
}

/** The document with each number typed in front of its paragraph. Unchanged when it has none, or when its rules make no sense. */
export function withNumbers(files: ReadonlyMap<string, Uint8Array>): Uint8Array | undefined {
  const read = (name: string) => { const f = files.get(name); return f && new TextDecoder().decode(f) }
  const source = read('word/document.xml'), rules = read('word/numbering.xml'); if (!source || !rules) return undefined
  const root = parseXml(rules), styleRoot = parseXml(read('word/styles.xml') ?? '<x/>')
  const abstracts = new Map(all(root, 'abstractnum').map(a => [a.attrs['w:abstractnumid'] ?? '', a])), nums = new Map(all(root, 'num').map(n => [n.attrs['w:numid'] ?? '', n]))
  const styles = new Map(all(styleRoot, 'style').map(s => [s.attrs['w:styleid'] ?? '', s])), usual = all(styleRoot, 'style').find(s => s.attrs['w:type'] === 'paragraph' && /^(?:1|true|on)$/.test(s.attrs['w:default'] ?? ''))?.attrs['w:styleid']

  const lists = new Map<string, Counted | undefined>()
  const listOf = (id: string, depth = 0): Counted | undefined => {
    if (lists.has(id)) return lists.get(id)
    const num = nums.get(id), name = val(child(num, 'abstractnumid')) ?? '', abstract = abstracts.get(name); let out: Counted | undefined
    if (num && abstract && depth < 5) {
      // Some lists only name a style, which names the list that has the rules.
      const link = val(child(abstract, 'numstylelink')), linked = link && val(child(child(child(styles.get(link), 'ppr'), 'numpr'), 'numid')), base = linked && linked !== id ? listOf(linked, depth + 1) : undefined
      const levels = new Map(base?.levels ?? abstract.children.filter(c => c.name === 'lvl').map(l => [whole(l.attrs['w:ilvl']) ?? 0, readLevel(l)])), first = new Map<number, number>()
      for (const o of num.children.filter(c => c.name === 'lvloverride')) { const at = whole(o.attrs['w:ilvl']) ?? 0, own = child(o, 'lvl'), start = whole(val(child(o, 'startoverride'))); if (own) levels.set(at, readLevel(own)); if (start !== undefined) first.set(at, start) }
      out = { list: base?.list ?? name, levels, first }
    }
    lists.set(id, out); return out
  }
  /** What a style says about numbers, or the style it is based on. */
  const styled = new Map<string, { id?: string; level?: number }>()
  const ofStyle = (name: string | undefined, depth = 0): { id?: string; level?: number } => {
    if (!name || depth > 20) return {}
    const known = styled.get(name); if (known) return known
    const s = styles.get(name), own = child(child(s, 'ppr'), 'numpr'), id = val(child(own, 'numid')), level = whole(val(child(own, 'ilvl'))), base = ofStyle(val(child(s, 'basedon')), depth + 1)
    const list = id ?? base.id, named = [...(list && listOf(list)?.levels) || []].find(([, l]) => l.style === name)?.[0]
    const out = { ...(list ? { id: list } : {}), level: level ?? named ?? base.level ?? 0 }; styled.set(name, out); return out
  }

  const counts = new Map<string, (number | undefined)[]>(), begun = new Set<string>()
  const next = (id: string, at: number): string => {
    const list = listOf(id), level = list?.levels.get(at); if (!list || !level || at >= LEVELS) return ''
    const now = counts.get(list.list) ?? []; counts.set(list.list, now)
    const startOf = (l: number) => list.first.get(l) ?? list.levels.get(l)?.start ?? 1
    const key = `${id} ${at}`, again = list.first.has(at) && !begun.has(key); begun.add(key)
    now[at] = again || now[at] === undefined ? startOf(at) : now[at] + 1
    for (let l = at + 1; l < LEVELS; l++) { const r = list.levels.get(l)?.restart; if (r === undefined || (r > 0 && at < r)) now[l] = undefined }
    for (let l = 0; l < at; l++) now[l] ??= startOf(l)
    if (level.format === 'bullet' || !level.text.trim()) return ''
    let known = true
    const text = level.text.replace(/%([1-9])/g, (_, d: string) => { const l = +d - 1, how = level.legal ? 'decimal' : list.levels.get(l)?.format ?? 'decimal', say = FORMATS[how]; if (!say) known = false; const n = now[l] ?? startOf(l); return n > 3999 && how !== 'none' ? String(n) : say?.(n) ?? '' }).trim()
    return known && /[\p{L}\p{N}]/u.test(text) ? text : ''
  }

  let out = '', from = 0
  for (const m of source.matchAll(/<w:p(?:\s[^>]*)?>\s*(?:<w:pPr(?:\s[^>]*)?>)?/g)) {
    const at = m.index + m[0].length, has = m[0].endsWith('/>') ? false : m[0].includes('<w:pPr'); if (m[0].endsWith('/>') && !has) continue
    // What the paragraph was like before a tracked change does not count.
    const close = has ? source.indexOf('</w:pPr>', at) : at; if (close < 0) break
    const all = source.slice(at, close), old = all.indexOf('<w:pPrChange'), changed = old >= 0, own = changed ? all.slice(0, old) : all, end = !has ? at : changed ? source.indexOf('</w:pPr>', source.indexOf('</w:pPrChange>', at)) : close; if (end < 0) break
    const numbers = /<w:numPr>[\s\S]*?<\/w:numPr>/.exec(own)?.[0], pick = (tag: string) => new RegExp(`<w:${tag}\\s[^>]*?w:val="([^"]*)"`).exec(numbers ?? '')?.[1]
    const style = ofStyle(/<w:pStyle\s[^>]*?w:val="([^"]*)"/.exec(own)?.[1] ?? usual), id = pick('numId') ?? style.id; if (!id || id === '0') continue
    // Word counts empty paragraphs, though there is nothing to put a number in front of. It does not count one that only holds the end of a section.
    const stop = source.indexOf('</w:p>', end), empty = !/<w:t[\s>]/.test(source.slice(end, stop < 0 ? undefined : stop)); if (empty && own.includes('<w:sectPr')) continue
    const text = next(id, whole(pick('ilvl')) ?? style.level ?? 0); if (!text || empty) continue
    const place = end + (has ? '</w:pPr>'.length : 0)
    out += `${source.slice(from, place)}<w:r><w:t xml:space="preserve">${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')} </w:t></w:r>`; from = place
  }
  return from ? new TextEncoder().encode(out + source.slice(from)) : undefined
}

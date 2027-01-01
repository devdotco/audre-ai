// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Some PDFs do not say which letters their fonts draw. All that is left is each shape's number, so "Copyright" comes out as "&RS\ULJKW".
 * Many fonts number their shapes in the same order: ASCII from 3, then the old Mac characters. That order gives the text back.
 */
const AFTER = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…ÀÃÕŒœ–—“”‘’÷◊ÿŸ'
export const letterOf = (code: number): string => code >= 3 && code < 98 ? String.fromCharCode(code + 29) : AFTER[code - 98] ?? ' '

/** Old Adobe fonts keep their other set of numbers, and small capitals, at private places of their own. Nothing else says that "mid-\uF645\uF643\uF643\uF648" is mid-2005. */
const PRIVATE = /[\uF642-\uF64C\uF64E\uF653\uF6B0\uF6B1\uF6BA\uF730-\uF739\uF761-\uF77A]/g, SINGLE: Record<string, string> = { '\uF642': '%', '\uF64E': '€', '\uF653': '$', '\uF6B0': '[', '\uF6B1': ']', '\uF6BA': '-' }
export const published = (text: string): string => text.replace(PRIVATE, c => { const n = c.charCodeAt(0); return SINGLE[c] ?? (n < 0xf700 ? String(n - 0xf643) : n < 0xf740 ? String(n - 0xf730) : String.fromCharCode(n - 0xf761 + 65)) })

/** Real text has no control characters. Shape numbers do, because the space is number 3. */
export const looksNumbered = (text: string): boolean => (text.match(/[\x00-\x08\x0e-\x1f]/g)?.length ?? 0) > text.length * 0.02
/** Whether the usual order gave words: mostly letters, a believable share of vowels, and spaces between them. */
export function looksLikeWords(text: string): boolean {
  const count = (r: RegExp) => text.match(r)?.length ?? 0, letters = count(/\p{L}/gu), vowels = count(/[aeiouyàáâãäåæèéêëìíîïòóôõöøùúûüœ]/giu), spaces = count(/ /g)
  return letters > text.length * 0.6 && vowels > letters * 0.25 && vowels < letters * 0.6 && spaces > text.length * 0.05 && spaces < text.length * 0.35
}

/** pdf.js drops shapes whose number is also that of a blank character: & ' ( ) * and =. */
const dropped = (c: string) => /^[\s\p{Cf}]$/u.test(c)
/** A space pdf.js added where it saw a gap, which may be a dropped shape. */
const GAP = '\u{10fffe}', AT_END = /\u{10fffe}$/u
/** The text of each item, with what was dropped put back from everything the page draws. `closes` says an item now ends in one. Undefined if the two do not match. */
export function restore(items: { str: string; numbered: boolean }[], drawn: string): { text: string; closes: boolean }[] | undefined {
  const all = [...drawn], out: { text: string; closes: boolean }[] = []; let at = 0
  for (const { str, numbered } of items) {
    let text = ''
    for (const c of str) {
      if (c === ' ') { text += GAP; continue }
      let lost = ''
      while (at < all.length && all[at] !== c && dropped(all[at]!)) lost += letterOf(all[at++]!.codePointAt(0)!)
      if (all[at++] !== c) return undefined
      if (numbered && lost) text = text.replace(AT_END, '') + lost
      text += numbered ? letterOf(c.codePointAt(0)!) : c
    }
    // What closes a line stays on it. An opening bracket belongs to the next one.
    let closes = false
    while (numbered && str.trim() && at < all.length && dropped(all[at]!) && letterOf(all[at]!.codePointAt(0)!) !== '(') { text = text.replace(AT_END, '') + letterOf(all[at++]!.codePointAt(0)!); closes = true }
    out.push({ text: text.replaceAll(GAP, ' '), closes })
  }
  return out
}

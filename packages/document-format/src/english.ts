// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How English says what is written short: "Henry VIII", "7:00 p.m.", "$3M".
 * Each rule is here because the voice said it wrong. When a form has two readings, it is left alone.
 */
type Rule = [RegExp, string | ((...found: string[]) => string)]

const VALUE: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100 }
const ROMAN = /^(?:C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/
/** 0 when it is not a Roman numeral below 400. */
export function roman(s: string): number {
  const letters = s.toUpperCase(); if (!letters || !ROMAN.test(letters)) return 0
  return [...letters].reduce((sum, c, i) => sum + (VALUE[c]! < (VALUE[letters[i + 1] ?? ''] ?? 0) ? -VALUE[c]! : VALUE[c]!), 0)
}
const FIRST = 'zeroth first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth twenty-first twenty-second twenty-third'.split(' ')
/** In words, because the voice stumbles over "14th's". */
export const ordinal = (n: number): string => FIRST[n] ?? `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`

/** "XIV" and "III. The Storm" as headings. "I", "V" and "X" need to stand alone or before a full stop, because "I Am Legend" is a title too. */
export const headingNumeral = (text: string): string => text.replace(/^(?:[IVX](?=\.?$|[.:]\s+(?![A-Z]\.))|[IVXLC]{2,8}(?=\.?$|[.:]\s|\s?[—–-]|\s+\p{Lu}))/u, s => String(roman(s) || s))

const PARTS = 'chapter|part|book|act|scene|volume|vol\\.|section|canto|article|appendix|table|figure|fig\\.|phase|type|stage|grade|class|title|war|letter|lecture|lesson|number|no\\.|unit|step|module|level|tier|division|schedule|annex|exhibit|round|episode|sonnet|psalm|factor|mark|page|pages|p\\.|pp\\.|item|note'
// An "I" after these is a number only where a sentence would not go on with "I": "Part I, page 3", not "the Part I liked".
const NUMBER_ONE = String.raw`I(?=$|[.,;:)\]”"’—–]|\s(?:of|and|to|is|was|begins|ends|covers|describes)\b)`
const RULERS = 'Adrian|Albert|Alexander|Alfonso|Artaxerxes|Basil|Benedict|Boniface|Carlos|Casimir|Catherine|Celestine|Charles|Christian|Clement|Cleopatra|Constantine|Darius|Edward|Elizabeth|Emmanuel|Eugene|Ferdinand|Francis|Franz|Frederick|Friedrich|George|Gregory|Gustav|Gustavus|Haakon|Harald|Harold|Henry|Honorius|Innocent|James|John|Joseph|Julius|Justinian|Leo|Leopold|Louis|Margaret|Mary|Mehmed|Michael|Murad|Napoleon|Nicholas|Olaf|Otto|Paul|Peter|Philip|Pius|Ptolemy|Rameses|Ramses|Richard|Robert|Rudolf|Selim|Sigismund|Sixtus|Theodosius|Thomas|Umberto|Urban|Victor|Wilhelm|William|Xerxes'

const TENS: Record<string, string> = { '10': 'tens', '20': 'twenties', '30': 'thirties', '40': 'forties', '50': 'fifties', '60': 'sixties', '70': 'seventies', '80': 'eighties', '90': 'nineties' }
const MONTHS: Record<string, string> = { Jan: 'January', Feb: 'February', Mar: 'March', Apr: 'April', Jun: 'June', Jul: 'July', Aug: 'August', Sep: 'September', Sept: 'September', Oct: 'October', Nov: 'November', Dec: 'December' }
const MONTH = [...new Set(Object.values(MONTHS))]; MONTH.splice(4, 0, 'May')
const BEFORE_NAME: Record<string, string> = { Capt: 'Captain', Gen: 'General', Rev: 'Reverend', Col: 'Colonel', Lt: 'Lieutenant', Sgt: 'Sergeant', Maj: 'Major', Adm: 'Admiral', Gov: 'Governor', Sen: 'Senator', Rep: 'Representative', Hon: 'Honorable', Mt: 'Mount', Ft: 'Fort', Messrs: 'Messrs', Mme: 'Madame', Mlle: 'Mademoiselle', MM: 'Messieurs' }
const BEFORE_NUMBER: Record<string, string> = { vol: 'volume', vols: 'volumes', ch: 'chapter', chs: 'chapters', sec: 'section', secs: 'sections', eq: 'equation', eqs: 'equations', figs: 'figures', nos: 'numbers', art: 'article' }
const COMPANY: Record<string, string> = { Co: 'Company', Inc: 'Incorporated', Ltd: 'Limited', Corp: 'Corporation', Bros: 'Brothers', Jr: 'Junior', Sr: 'Senior' }
const LETTERS: Record<string, string> = { 'a.m.': 'AM', 'p.m.': 'PM', 'u.s.': 'US', 'u.s.a.': 'USA', 'u.k.': 'UK', 'd.c.': 'DC', 'b.c.': 'BC', 'ph.d.': 'PhD', 'm.d.': 'MD' }
const UNITS: Record<string, [string, string]> = {
  km: ['kilometer', 'kilometers'], cm: ['centimeter', 'centimeters'], mm: ['millimeter', 'millimeters'], kg: ['kilogram', 'kilograms'], mg: ['milligram', 'milligrams'], lb: ['pound', 'pounds'], lbs: ['pound', 'pounds'], oz: ['ounce', 'ounces'], ft: ['foot', 'feet'],
  mph: ['mile per hour', 'miles per hour'], ms: ['millisecond', 'milliseconds'], KB: ['kilobyte', 'kilobytes'], MB: ['megabyte', 'megabytes'], GB: ['gigabyte', 'gigabytes'], TB: ['terabyte', 'terabytes'], Hz: ['hertz', 'hertz'], kHz: ['kilohertz', 'kilohertz'], MHz: ['megahertz', 'megahertz'], GHz: ['gigahertz', 'gigahertz'],
}
const SCALE: Record<string, string> = { k: 'thousand', m: 'million', mm: 'million', mn: 'million', b: 'billion', bn: 'billion', t: 'trillion', tn: 'trillion' }
const MONEY: Record<string, [string, string]> = { $: ['dollar', 'dollars'], '£': ['pound', 'pounds'], '€': ['euro', 'euros'], '¥': ['yen', 'yen'], '₹': ['rupee', 'rupees'] }
const PIECES: Record<string, string> = { '1/2': 'one half', '1/3': 'one third', '2/3': 'two thirds', '1/4': 'one quarter', '3/4': 'three quarters', '1/5': 'one fifth', '1/8': 'one eighth', '3/8': 'three eighths', '5/8': 'five eighths', '7/8': 'seven eighths', '1/10': 'one tenth' }
const GLYPHS: Record<string, string> = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' }
const piece = (s: string) => PIECES[GLYPHS[s] ?? s]!, after = (s: string) => piece(s).replace(/^one /, 'a ')
const names = (o: object) => Object.keys(o).sort((a, b) => b.length - a.length).join('|'), escaped = (o: object) => names(o).replace(/\./g, '\\.')
const digits = (s: string) => [...s].filter(c => /\d/.test(c)).join(' ')
/** A full stop that also ends the sentence stays. */
const END = String.raw`(?=["”’')\]]*$)`, atEnd = (rest: string) => /^["”’')\]]*$/.test(rest)
const stop = (said: string, at: string, all: string, whole: string) => said + (atEnd(all.slice(+at + whole.length)) ? '.' : '')

const RULES: Rule[] = [
  // Numerals
  [new RegExp(`\\b(${PARTS})(\\s+)([IVX]*[IVX]{2,}|[LC][IVXLC]+|V|X)\\b(?![.’'-]?\\p{L})`, 'giu'), (all, word, gap, n) => roman(n!) && (n === n!.toUpperCase() || /^p/i.test(word!)) && (n!.length > 1 || /^\p{Lu}/u.test(word!)) ? `${word}${gap}${roman(n!)}` : all!],
  [new RegExp(`\\b(Chapter|CHAPTER|Part|PART|Book|BOOK|Act|ACT|Scene|SCENE|Volume|VOLUME|Section|Article|Appendix|Table|Figure|Phase|Type|Stage|Class|Title|Level|Lecture|War|WAR)\\s+${NUMBER_ONE}`, 'g'), '$1 1'],
  [/\bWW(II?)\b/g, (_, n) => `World War ${n!.length}`],
  [new RegExp(`\\b((?:${RULERS})(?:\\s+(?!I\\b)[A-Z][a-z]+)?)\\s+([IVX]{2,}|[VX](?!\\s\\p{Lu}\\p{Ll})|I(?=$|[,.;:)]|\\s(?:of|and|nor|was)\\b))(?=\\b(?!\\p{L}|['’](?!s\\b)\\p{L}))(['’]s\\b)?`, 'gu'), (all, name, n, own) => roman(n!) ? `${name} the ${ordinal(roman(n!))}${own ?? ''}` : all!],
  [/(?<=\b(?:[Aa]n|[Tt]he|\p{Ll}+)\s)IV\b(?=\s\p{Ll})/gu, 'I V'],
  [/\b(\p{Lu}\p{Ll}+\s+)([IVX]{2,})\b(?!['’-]?\p{L})/gu, (all, name, n) => roman(n!) ? `${name}${roman(n!)}` : all!],
  [/\bX(XX?)\b/g, all => [...all!].join(' ')], [/(?<!\S)(I{2,3}|VI{1,3}|IX|XI{1,3}|XIV|XVI{0,3}|XIX)\.(?=\s)/g, (_, n) => `${roman(n!)}.`],
  [/(?<![\p{L}\d])\((i{2,3}|iv|vi{1,3}|ix)\)/gu, (_, n) => `(${roman(n!)})`],
  // Clock times and dates
  [/(?<![\d:.])(\d{1,2}):00(?=,?\s?[ap]\.?\s?m\b)/gi, '$1'],
  [/(?<![\d:.])([1-9]|1[0-2]):00(?![\d:])/g, "$1 o'clock"],
  [/(?<![\d:.])([01]?\d|2[0-3]):0([1-9])(?![\d:])/g, '$1 oh $2'],
  [/\b((?:19|20)\d\d)-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b(?!-)/g, (_, y, m, d) => `${MONTH[+m! - 1]} ${+d!}, ${y}`],
  [/(?<![\d/])(\d{1,2})\/(\d{1,2})\/((?:19|20)\d\d)(?![\d/])/g, '$1 $2 $3'],
  [new RegExp(`\\b(${names(MONTHS)})\\.\\s?(?=\\d)`, 'g'), (_, m) => `${MONTHS[m!]} `],
  [/\b(1\d|20)([1-9]0)['’]?s\b/g, (_, century, tens) => `${century} ${TENS[tens!]}`], [/\b2000['’]?s\b/g, 'two thousands'],
  [/['’‘]([2-9]0)['’]?s\b/g, (_, tens) => TENS[tens!]!], [/\b(the|early|late|mid|his|her|their|my)([\s-])([2-9]0)['’]?s\b/gi, (_, word, gap, tens) => `${word}${gap}${TENS[tens!]}`],
  [/\bAD\s(?=\d)/g, 'A.D. '],
  [/\b(in|since|until|by|before|after|from|year)\s10([1-9]\d)\b(?![,.]\d|\s\p{Ll}+s\b)/giu, '$1 10 $2'],
  // Money
  [/\$\.(\d\d)\b/g, (_, cents) => `${+cents!} cents`],
  [/£\s?(\d+)[\s,]+(\d{1,2})s\.(?:\s(\d{1,2})d\.)?/g, (_, pounds, s, d) => `${pounds} ${pounds === '1' ? 'pound' : 'pounds'} ${s} ${s === '1' ? 'shilling' : 'shillings'}${d ? ` ${d} pence` : ''}`],
  [/\b(\d{1,2})s\.\s(\d{1,2})d\./g, '$1 shillings $2 pence'],
  [/\b(\d{1,2})s\.(?=,)/g, (_, n) => `${n} ${n === '1' ? 'shilling' : 'shillings'}`],
  // "A $5 bill" and "an 800 GB file" have no plural.
  [/\b(an?)\s([$£€¥₹])(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s?(k|mm|mn|bn|tn|[mbt])\b|\s(hundred|thousand|million|billion|trillion)\b)?(?=[\s-]\p{Ll})/giu, (_, article, sign, n, short, scale) => `${article} ${n} ${short ? `${SCALE[short.toLowerCase()]} ` : scale ? `${scale} ` : ''}${MONEY[sign!]![0]}`],
  [/([$£€¥₹])(\d+(?:,\d{3})*(?:\.\d+)?)\s?(k|mm|mn|bn|tn|[mbt])\b/gi, (_, sign, n, scale) => `${n} ${SCALE[scale!.toLowerCase()]} ${MONEY[sign!]![1]}`],
  [/([$£€])(\d+(?:,\d{3})*)\.(\d\d)([½¼¾])/g, (_, sign, n, cents, part) => `${n} ${MONEY[sign!]![n === '1' ? 0 : 1]} and ${+cents!} and ${after(part!)} ${sign === '£' ? 'pence' : 'cents'}`],
  [/([$£€¥₹])(\d+(?:,\d{3})*\.(?:\d|\d{3,}))(?![\d,])/g, (_, sign, n) => `${n} ${MONEY[sign!]![1]}`], [/([¥₹])(\d+(?:,\d{3})*(?:\.\d+)?)/g, (_, sign, n) => `${n} ${MONEY[sign!]![n === '1' ? 0 : 1]}`],
  // Fractions
  [/(\d)\s?([½⅓⅔¼¾⅛⅜⅝⅞])/g, (_, n, part) => `${n} and ${after(part!)}`], [/[½⅓⅔¼¾⅛⅜⅝⅞]/g, all => piece(all!)],
  [new RegExp(`(?<![\\d/.-])(?:(\\d+)[\\s-])?(${names(PIECES)})(?![\\d/\\p{L}]|\\.\\d)`, 'gu'), (_, n, part) => n ? `${n} and ${after(part!)}` : piece(part!)],
  [/\b24\/7\b/g, '24 7'], [/\b9\/11\b/g, '9 11'],
  // Telephone numbers one digit at a time, and ranges
  [/(?<![\d-])(?:\((\d{3})\)\s?|(\d{3})[-.\s])(\d{3})[-.](\d{4})(?![\d-])/g, (_, a, b, c, d) => [a ?? b!, c!, d!].map(digits).join(', ')],
  [/(?<![\d\p{L}.,/-]|[\p{L}\d]\s?=\s?)(\d{1,4})-(\d{1,4})(?![\d\p{L}/-]|[.,]\d|\s?=)/gu, (all, a, b) => a === b ? `${a} ${b}` : +a! < +b! || a!.length < 3 && b!.length < 3 || /^(1[1-9]|20)\d\d$/.test(a!) ? `${a} to ${b}` : all!],
  // Measures
  [/(\d)°\s?(\d+)['’′](?:\s?(\d+)(?:["”″]|′′))?/g, (_, a, m, s) => `${a} degrees ${m} minutes${s ? ` ${s} seconds` : ''}`],
  [/\b(an?)\s(\d+)\sft\.\s(\d+)\sin\.(?=\s\p{Ll})/giu, '$1 $2 foot $3 inch'], [new RegExp(`\\b(an?)\\s(\\d+(?:,\\d{3})*(?:\\.\\d+)?)[\\s-]?(${names(UNITS)})\\b\\.?(?=\\s\\p{Ll})`, 'giu'), (all, article, n, unit) => UNITS[unit!] ? `${article} ${n} ${UNITS[unit!]![0]}` : all!],
  [/(\d)\s?°\s?C\b/g, '$1 degrees Celsius'], [/(\d)\s?°\s?F\b/g, '$1 degrees Fahrenheit'],
  [/\b(\d)['’′](\d{1,2})["”″]/g, '$1 feet $2 inches'], [/\b(\d+)\sft\.\s(\d+)\sin\.(?=\s\p{Ll}|[,;)])/gu, '$1 feet $2 inches'], [new RegExp(`\\b(\\d+)\\sft\\.\\s(\\d+)\\sin\\.${END}`, 'g'), '$1 feet $2 inches.'],
  [new RegExp(`(?<![\\d.])(\\d+(?:,\\d{3})*(?:\\.\\d+)?)\\s?(${names(UNITS)})\\b(?:\\.(?=\\s\\p{Ll}|[,;)]))?`, 'gu'), (_, n, unit) => `${n} ${UNITS[unit!]![n === '1' ? 0 : 1]}`],
  [/(?<![\p{L}\d.,])(\d[\d,.]*)[x×](?=\s|[.,;:)]|$)(?!\s\d)/gu, '$1 times'],
  [new RegExp(`(\\d and [a-z]+ (?:half|quarters?|thirds?|fifth|eighths?|tenth)) (${names(UNITS)})\\b(?:\\.(?=\\s\\p{Ll}|[,;)]))?`, 'gu'), (_, n, unit) => `${n} ${UNITS[unit!]![1]}`],
  // Signs
  [/[~∼≈]\s?(?=[$£€]?\d)/g, 'about '], [/(?<![\p{L}\d&])#(?=\d)/gu, 'number '], [/[−–-]\s?∞/g, 'minus ∞'], [/(?<=[\p{L}\d])∞/gu, ' ∞'], [/∞(?=[\p{L}\d])/gu, '∞ '], [/∞/g, 'infinity'], [/(?<=[\p{L}\d)])(?:\s<\s|<(?=\d))/gu, ' less than '], [/(?<=[\p{L}\d)])(?:\s>\s|>(?=\d))/gu, ' greater than '], [/\s∈\s/g, ' in '],
  [/(?<=^|[\s([=<>−-])\.(?=\d)/g, 'point '], [/\b(\p{Lu})\.(?=\d)/gu, '$1 '],
  [/\bCO[2₂](?!\d)/g, 'C O 2'],
  [/\band\/or\b/gi, 'and or'], [/\b(s?he)\/(s?he)\b/gi, '$1 or $2'], [/\b(his|her|him)\/(hers?|his|him)\b/gi, '$1 or $2'],
  // Words written short
  [new RegExp(`\\b(${names(BEFORE_NAME)})\\.(?=\\s\\p{Lu})`, 'gu'), (_, w) => BEFORE_NAME[w!]!],
  [new RegExp(`\\b(${names(BEFORE_NUMBER)})\\.\\s?(?=\\d)`, 'gi'), (_, w) => `${BEFORE_NUMBER[w!.toLowerCase()]} `],
  [/\bcf\.(?=\s)/gi, 'compare'], [/\bviz\.,?/gi, 'namely'], [/\bapprox\.(?=\s)/gi, 'approximately'], [/\b(?:c|ca)\.\s?(?=1\d{3}\b|[2-9]\d\d\b)/g, 'circa '], [/\bw\.\s?r\.\s?t\.?/gi, 'with respect to'],
  [/(?<!\S)&c(?:\.|\b)/g, (all, at, text) => stop('etcetera', at!, text!, all!)], [/\bet al\./g, (all, at, text) => stop('et al', at!, text!, all!)],
  [new RegExp(`(?<=\\p{L}[,\\s]\\s?|&\\s)\\b(${names(COMPANY)})\\.`, 'gu'), (all, w, at, text) => /^\s\p{Lu}/u.test(text!.slice(+at! + all!.length)) && w !== 'Jr' && w !== 'Sr' ? all! : stop(COMPANY[w!]!, at!, text!, all!)],
  [new RegExp(`(?<![\\p{L}.])(${escaped(LETTERS)})(?!\\p{L})`, 'giu'), (all, w, at, text) => stop(LETTERS[w!.toLowerCase()]!, at!, text!, all!)],
]

export const spokenEnglish = (text: string): string => RULES.reduce((t, [pattern, to]) => typeof to === 'string' ? t.replace(pattern, to) : t.replace(pattern, (...found) => to(...found.map(f => f === undefined ? undefined as never : String(f)))), text)

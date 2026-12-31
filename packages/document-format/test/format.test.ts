// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { buildDocument, isSpeakable, listSentences, readable, speechText, splitLong, splitSentences } from '../src/index.ts'
import { ordinal, roman } from '../src/english.ts'

const cut = (t: string, l?: string) => splitSentences(t, l).map(r => t.slice(r.start, r.end))

describe('sentences', () => {
  test.each([
    ['Dr. Smith met Mr. Jones. They spoke.', ['Dr. Smith met Mr. Jones.', 'They spoke.']],
    ['Lamps are warm.[1]', ['Lamps are warm.[1]']],
    ['He left.[12, 13] Then “it ended.”[4] Later, Dr. Lee [5] came. So.[6][7] And on.[8–10]', ['He left.[12, 13]', 'Then “it ended.”[4]', 'Later, Dr. Lee [5] came.', 'So.[6][7]', 'And on.[8–10]']],
    ['As shown by Lee et al.[3] in part. See the list. [1] A lamp.', ['As shown by Lee et al.[3] in part.', 'See the list.', '[1] A lamp.']],
    ['It cost $3.50 in total. Cheap!', ['It cost $3.50 in total.', 'Cheap!']],
    ['See e.g. Fig. 4 for more. Next.', ['See e.g. Fig. 4 for more.', 'Next.']],
    ['J. R. Miller wrote it. So do I. Then we left.', ['J. R. Miller wrote it.', 'So do I.', 'Then we left.']],
    ['He works at Acme Inc. She does not.', ['He works at Acme Inc.', 'She does not.']],
    ['A line that wraps\nonto the next. Done.', ['A line that wraps\nonto the next.', 'Done.']],
    ['“Stop!” she said. He did.', ['“Stop!” she said.', 'He did.']],
  ])('%s', (text, expected) => expect(cut(text)).toEqual(expected))
  test('other scripts', () => {
    expect(cut('今日は晴れ。明日は雨。', 'ja')).toEqual(['今日は晴れ。', '明日は雨。'])
    expect(cut('مرحبا بالعالم. كيف حالك؟', 'ar')).toHaveLength(2)
  })
  test('long sentences pause at the marks of their own script', () => {
    const arabic = `${'كانت القوارب تعود إلى الميناء ببطء شديد، والرجل يعدها واحدا بعد الآخر؛ '.repeat(8)}ثم أطفأ المصباح.`, parts = cut(arabic, 'ar')
    expect(parts.length).toBeGreaterThan(1); expect(parts.join(' ')).toBe(arabic); expect(parts.slice(0, -1).every(p => /[،؛]$/.test(p))).toBe(true); expect(Math.max(...parts.map(p => p.length))).toBeLessThan(450)
    const chinese = `${'船慢慢地回到港口，老人一艘一艘地数着；'.repeat(20)}然后他熄了灯。`, pieces = cut(chinese, 'zh'); expect(pieces.length).toBeGreaterThan(1); expect(pieces.join('')).toBe(chinese); expect(pieces.slice(0, -1).every(p => /[，；]$/.test(p))).toBe(true)
    expect(splitLong(arabic, 200).join('')).toBe(arabic); expect(splitLong(arabic, 200).slice(0, -1).every(p => /[،؛] $/.test(p))).toBe(true)
  })
  test('a very long sentence is read in parts, divided at a pause', () => {
    const long = 'When the rain had stopped and the lamps were lit along the harbor wall, the keeper walked down to the water; he counted the boats twice, as he did every night, and wrote the number in a small green book, which he had kept since the winter of the great storm, when eleven of them went out before dawn and only nine came home again.'
    const parts = cut(long); expect(parts.length).toBe(2); expect(parts.join(' ')).toBe(long); expect(parts[0]).toMatch(/[;,]$/); expect(Math.min(...parts.map(p => p.length))).toBeGreaterThan(60)
    expect(cut('word '.repeat(100).trim())).toHaveLength(1); expect(cut(`It was 10:30,${' and it cost 1,000,000'.repeat(20)}.`)).toHaveLength(1)
  })
  test('no text is ever lost or repeated (randomized)', () => {
    const bits = ['Mr. ', 'Hello', ' ', '. ', '! ', '\n', '3.14', '“', '”', 'etc. ', 'é', '😀', '? ', 'I. ', '— ', 'مر', '。', 'one two three four five six seven, ', 'and so on; ']
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    for (let i = 0; i < 2000; i++) {
      const text = Array.from({ length: 1 + rnd() * 30 }, () => bits[Math.floor(rnd() * bits.length)]).join('')
      const ranges = splitSentences(text)
      expect(ranges.map(r => text.slice(r.start, r.end)).join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
      ranges.forEach((r, j) => j && expect(r.start).toBeGreaterThanOrEqual(ranges[j - 1]!.end))
      const parts = splitLong(text, 9)
      expect(parts.join('')).toBe(text)
      expect(parts.every(p => p.length <= 9 && p.isWellFormed())).toBe(true)
    }
  })
})

test.each([
  ['Mr. Ito paid $1.', 'Mister Ito paid 1 dollar.'],
  ['It was $1,250.75 then.', 'It was 1250 dollars and 75 cents then.'],
  ['From $5, then $1,650, or £3,300, to $1,234,567.', 'From 5 dollars, then 1650 dollars, or 3300 pounds, to 1234567 dollars.'],
  ['About 10⁶ tokens, 5 m² and 10⁻³ of x³.', 'About 10 to the power of 6 tokens, 5 m squared and 10 to the power of minus 3 of x cubed.'],
  ['A $1.2 million deal, up 5%.', 'A 1.2 million dollar deal, up 5 percent.'],
  ['From 1914–1918', 'From 19 14 to 19 18'],
  ['In 1984, 1905 and 1900; 2001.', 'In 19 84, 19 oh 5 and 19 hundred; 2001.'],
  ['So\u00ADft hyphen', 'Soft hyphen'],
  // Numerals, and an "I", "V" or "X" that is none
  ['Chapter IV, Part I, page xii of Book X.', 'Chapter 4, Part 1, page 12 of Book 10.'],
  ['Henry VIII, Louis XIV’s heir and Charles I of England', 'Henry the eighth, Louis the fourteenth’s heir and Charles the first of England'],
  ['World War II and WWI, Rocky III, Apollo XI', 'World War 2 and World War 1, Rocky 3, Apollo 11'],
  ['The part I liked, the Letter I sent, and George I know.', 'The part I liked, the Letter I sent, and George I know.'],
  ['Malcolm X bought a CD, size XL, in DC. Peter V Desouza has an MD.', 'Malcolm X bought a CD, size XL, in DC. Peter V Desouza has an MD.'],
  ['An IV drip (iii) helps.', 'An I V drip (3) helps.'],
  // Times, dates, years
  ['At 7:00 p.m., 9:05 and 12:00.', "At 7 PM, 9 oh 5 and 12 o'clock."],
  ['On 2026-12-30 or Dec. 23, not 12/25/2026.', 'On December 30, 2026 or December 23, not 12 25 2026.'],
  ['The 1990s, the ’60s, the 1800s, the 2000s and the 20s', 'The 19 nineties, the sixties, the 18 hundreds, the two thousands and the twenties'],
  // Money and measures
  ['It made $3M, $1.5bn and ¥500, or $1.5 each.', 'It made 3 million dollars, 1.5 billion dollars and 500 yen, or 1.5 dollars each.'],
  ['A $5 bill, an 800 GB file and a 2 ft. 6 in. bed', 'A 5 dollar bill, an 800 gigabyte file and a 2 foot 6 inch bed'],
  ['It cost £1 17s. 9d. and $8.03½.', 'It cost 1 pound 17 shillings 9 pence and 8 dollars and 3 and a half cents.'],
  ['3½ miles, 1/2 a cup, 1 3/4 lbs. of tea, 24/7', '3 and a half miles, one half a cup, 1 and three quarters pounds of tea, 24 7'],
  ['20° C, 5\'10", 62° 17′ 20″, 60 mph', '20 degrees Celsius, 5 feet 10 inches, 62 degrees 17 minutes 20 seconds, 60 miles per hour'],
  // Ranges, telephone numbers and names with numbers in them
  ['Pages 12-15, 807-1011 and 1996-97; 50-50.', 'Pages 12 to 15, 807 to 1011 and 19 96 to 97; 50 50.'],
  ['Call (312) 555-0199 about GPT-3, not 747-400 or 978-0-13-1.', 'Call 3 1 2, 5 5 5, 0 1 9 9 about GPT-3, not 747-400 or 978-0-13-1.'],
  // Signs that were silent, or read out by name
  ['p < 0.05, x > 5, ~100, #1, and/or .5', 'p less than 0.05, x greater than 5, about 100, number 1, and or point 5'],
  ['<b>bold</b> a->b, A.1 and Figure G.11', '<b>bold</b> a->b, A 1 and Figure G 11'],
  // Words written short, with the full stop that ends a sentence kept
  ['Capt. Hook met Col. Mustard on Mt. Fuji', 'Captain Hook met Colonel Mustard on Mount Fuji'],
  ['Lin et al. (2020), cf. vol. 3, Sec.3 and c. 1850', 'Lin et al (2020), compare volume 3, section 3 and circa 18 50'],
  ['He left the U.S. at 5 p.m.', 'He left the US at 5 PM.'], ['“I work for Smith & Co.”', '“I work for Smith and Company.”'],
  ['Baldwin, Jr. was there.', 'Baldwin, Junior was there.'], ['Gen. 3:16', 'Gen. 3:16'],
])('speech: %s', (a, b) => expect(speechText(a)).toBe(b))

test('the number of a chapter in a heading is a number', () => {
  const said = (s: string) => speechText(readable(s, 'heading')); expect(['I', 'V.', 'XIV', 'III. The Storm', 'II — Home', 'XII The End', 'I. A Scandal'].map(said)).toEqual(['1', '5.', '14', '3. The Storm', '2 — Home', '12 The End', '1. A Scandal'])
  for (const s of ['I Am Legend', 'X Marks the Spot', 'I. M. Pei', 'C', 'MIX', 'CIVIL WAR', 'Vivid']) expect(said(s)).toBe(s)
  expect(readable('I', 'paragraph')).toBe('I')
})
test('Roman numerals are read strictly', () => { expect(['I', 'iv', 'IX', 'XIV', 'XL', 'XCIX', 'CCCXC', 'IIII', 'VX', 'IC', '', 'MIX'].map(roman)).toEqual([1, 4, 9, 14, 40, 99, 390, 0, 0, 0, 0, 0]); expect([1, 8, 14, 23, 24, 31, 101, 111].map(ordinal)).toEqual(['first', 'eighth', 'fourteenth', 'twenty-third', '24th', '31st', '101st', '111th']) })
test('text made to be slow is not', () => { for (const s of ['1/', '1,', 'Henry ', 'IV', '$1.', '1-', "1'", 'a.', '(', '5 ft. ', 'Co. ', '1 ']) { const start = performance.now(); speechText(s.repeat(40_000)); expect(performance.now() - start, s).toBeLessThan(1500) } })

test('speech options', () => {
  expect(speechText('Known [3, 4] fact [12].', 'en', { skipCitations: true })).toBe('Known fact.')
  expect(speechText('Known [3] fact.')).toBe('Known [3] fact.')
  expect(speechText('Go to https://a.example/x.', 'en', { skipUrls: true })).toBe('Go to .')
  expect(speechText('Nguyen, not Nguyens', 'en', { pronunciations: [{ from: 'nguyen', to: 'win $&' }] })).toBe('win $&, not Nguyens')
  expect(speechText('5 %', 'fr')).toBe('5 %')
  expect(isSpeakable('* * *')).toBe(false)
})

test('document mapping points at the exact original text', () => {
  const doc = buildDocument({ title: ' T ', sections: [{ title: '', blocks: [
    { kind: 'heading', text: 'One' }, { kind: 'image', text: 'alt', asset: 'a.png' }, { kind: 'paragraph', text: 'Mr. A left.  B stayed.' }, { kind: 'paragraph', text: '  ' }] }] })
  const all = listSentences(doc)
  expect(all.map(s => s.text)).toEqual(['One', 'Mr. A left.', 'B stayed.'])
  expect(all.map(s => s.id)).toEqual([0, 1, 2])
  expect(all.map(s => s.endsBlock)).toEqual([true, false, true])
  expect(doc.sections[0]!.title).toBe('Section 1')
  const again = buildDocument({ title: 'Other title', sections: [{ title: '', blocks: doc.sections[0]!.blocks.map(({ kind, text, asset }) => ({ kind, text, ...(asset ? { asset } : {}) })) }] })
  expect(again.revision).toBe(doc.revision)
})

test('lines of a poem, list numbers and titles after a dash', () => {
  expect(cut('Tyger Tyger, burning bright,\nIn the forests of the night;\nWhat hand? Who?\nWhat eye?')).toEqual(['Tyger Tyger, burning bright,\nIn the forests of the night;', 'What hand?', 'Who?', 'What eye?'])
  expect(cut('1. Mix the flour. Bake it.')).toEqual(['1. Mix the flour.', 'Bake it.']); expect(cut('It is so. 1. Then')).toHaveLength(3)
  expect(cut('All five—Mr. Bingley and his sisters--Mrs. Hurst too.')).toHaveLength(1)
  expect(speechText(readable('CHAPTER I\nThe River Bank', 'heading'))).toBe('CHAPTER 1, The River Bank'); expect(speechText(readable('The Adventures of\nTom Sawyer', 'heading'))).toBe('The Adventures of Tom Sawyer')
  expect(speechText('the oﬃce was ﬁne*** and *very* warm. A* is a search, and 2 * 3 is six.')).toBe('the office was fine and very warm. A* is a search, and 2 * 3 is six.')
})

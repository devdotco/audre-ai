// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vitest'
import { buildDocument, isSpeakable, listSentences, speechText, splitLong, splitSentences } from '../src/index.ts'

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
  ['About 10⁶ tokens, 5 m² and 10⁻³ of x³.', 'About 10 to the power of 6 tokens, 5 m squared and 10 to the power of minus 3 of x cubed.'],
  ['A $1.2 million deal, up 5%.', 'A 1.2 million dollars deal, up 5 percent.'],
  ['From 1914–1918', 'From 19 14 to 19 18'],
  ['In 1984, 1905 and 1900; 2001.', 'In 19 84, 19 oh 5 and 19 hundred; 2001.'],
  ['So\u00ADft hyphen', 'Soft hyphen'],
])('speech: %s', (a, b) => expect(speechText(a)).toBe(b))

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

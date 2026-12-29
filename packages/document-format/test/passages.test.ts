// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { buildDocument, listSentences, passagesOf, pickPassages } from '../src/index.ts'

const filler = (n: number) => Array.from({ length: n }, (_, i) => `The road went on past field number ${i} and nothing much happened there that day.`).join(' ')
const book = (parts: [string, string][]) => buildDocument({ title: 'T', language: 'en', format: 'text', sections: parts.map(([title, text]) => ({ title, blocks: [{ kind: 'paragraph', text }] })) } as never)

test('passages cover every sentence once, in order, and stay inside their chapter', () => {
  const d = book([['One', filler(40)], ['Two', filler(25)]]), all = passagesOf(d), ids = all.flatMap(p => Array.from({ length: p.endSentence - p.sentence + 1 }, (_, i) => p.sentence + i))
  expect(ids).toEqual(listSentences(d).map((_, i) => i)); expect(new Set(all.map(p => p.chapter))).toEqual(new Set(['One', 'Two'])); for (const p of all) expect(p.text.length).toBeLessThan(1200)
  const some = passagesOf(d, 3, 9); expect([some[0]!.sentence, some.at(-1)!.endSentence]).toEqual([3, 9])
})
test('the passages that fit the question are found, other forms of a word included, and nothing past the limit', () => {
  const d = book([['One', `${filler(60)} Captain Ruiz buried the lanterns beneath the chapel floor. ${filler(60)}`], ['Two', filler(80)]]), all = passagesOf(d)
  const got = pickPassages(all, 'Where did Ruiz bury the lantern?', 3000); expect(got.map(p => p.text).join(' ')).toContain('beneath the chapel floor'); expect(got.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(3000); expect(got).toEqual([...got].sort((a, b) => a.sentence - b.sentence))
})
test('a question that names nothing is read from beginning to end, and a short text is read whole', () => {
  const all = passagesOf(book([['One', filler(200)]])), got = pickPassages(all, 'What is this book about?', 4000); expect(got.length).toBeGreaterThan(3); expect(got[0]).toBe(all[0]); expect(got.at(-1)!.sentence).toBeGreaterThan(all.at(-1)!.sentence * 0.8); expect(got.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(4000)
  expect(pickPassages(all.slice(0, 2), 'lantern', 4000)).toEqual(all.slice(0, 2))
  const one = pickPassages([{ sentence: 0, endSentence: 0, chapter: '', text: 'x'.repeat(9000) }], 'x', 500); expect(one[0]!.text).toHaveLength(500); expect(pickPassages([], 'x', 500)).toEqual([])
})
test('accents and languages without spaces are found too', () => {
  const p = (text: string, sentence: number) => ({ sentence, endSentence: sentence, chapter: '', text }), rest = Array.from({ length: 30 }, (_, i) => p('昨日は雨が降っていた。'.repeat(5), i))
  expect(pickPassages([...rest, p('船長は灯台の下に宝を埋めた。', 30)], '灯台には何がある?', 60).some(x => x.sentence === 30)).toBe(true)
  expect(pickPassages([...rest, p('El capitán escondió el mapa.', 31)], 'capitan', 60).map(x => x.sentence)).toEqual([31])
})

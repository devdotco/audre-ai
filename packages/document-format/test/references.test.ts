// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from 'vitest'
import { buildDocument, listSentences, referenceBlocks, type RawBlock, type RawSection } from '../src/index.ts'

const h = (text: string, level = 1): RawBlock => ({ kind: 'heading', text, level }), p = (text: string): RawBlock => ({ kind: 'paragraph', text })
const works = [p('[1] A. Lamp. On light. 1999.'), p('[2] B. Wick. On oil. 2004.'), p('[3] C. Flame. On heat. 2011.')]
const left = (...sections: RawBlock[][]) => { const d = buildDocument({ title: 'T', sections: sections.map((blocks, i): RawSection => ({ title: `S${i}`, blocks })) }), all = d.sections.flatMap(s => s.blocks), refs = referenceBlocks(d); return all.filter(b => refs.has(b.id)).map(b => b.text) }
const texts = works.map(w => w.text)

test('a list of references is found under its heading, which is still read', () => {
  for (const title of ['References', 'REFERENCES', '7 References', '7. References', 'VI. References', 'Bibliography', 'Works Cited', 'References:']) expect(left([p('Body, 1990.'), h(title), ...works]), title).toEqual(texts)
  const d = buildDocument({ title: 'T', sections: [{ title: 'S', blocks: [p('Body.'), h('References'), ...works] }] })
  expect(listSentences(d).filter(s => !s.reference).map(s => s.text)).toEqual(['Body.', 'References'])
})
test('a PDF may show the heading as plain text, and split an entry in two', () => {
  expect(left([p('References'), works[0]!, p('Proceedings of the lamp society, pages'), works[1]!, works[2]!])).toHaveLength(4)
})
test('what follows the list is read', () => {
  expect(left([h('References', 2), ...works, h('A. More tests', 2), p('We ran it in 2020.')])).toEqual(texts)
  expect(left([p('References'), ...works, p('Appendix A'), p('We ran it in 2020.')])).toEqual(texts)
  expect(left([p('References'), ...works, p('Thank you for reading.'), p('Goodbye.')])).toEqual(texts)
  expect(left([p('References'), ...works, ...Array.from({ length: 6 }, () => p('Plain words here.')), p('In 1999 it rained.')])).toEqual(texts)
  expect(left([h('References', 2), h('Books', 3), ...works, h('Next', 1), p('In 1999.')])).toEqual(['Books', ...texts])
})
test('it ends with its chapter, unless the next chapter starts in the middle of it', () => {
  expect(left([h('References'), ...works], [p('In 1851 the ship left.'), p('In 1852 it came back.')])).toEqual(texts)
  expect(left([h('References'), ...works.slice(0, 2)], [works[2]!, h('Appendix'), p('In 1999.')])).toEqual(texts)
})
test('a chapter that only has such a name is read', () => {
  expect(left([h('References'), p('Ask your last employer for one.'), p('Call them first.'), p('Then write, as we did in 1999.'), p('Say thank you.')])).toEqual([])
  expect(left([h('Notes'), ...works])).toEqual([]); expect(left([p('References to lamps are common.'), ...works])).toEqual([])
  expect(left([h('References'), p('[1] One. 1999.')])).toEqual([])
})
test('a very long book is quick to look through', () => {
  const d = buildDocument({ title: 'T', sections: [{ title: 'S', blocks: Array.from({ length: 60_000 }, (_, i) => p(i % 2 ? 'References' : `[${i}] In 1999.`)) }] }), t = performance.now()
  referenceBlocks(d); expect(performance.now() - t).toBeLessThan(1500)
})

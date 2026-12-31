// SPDX-License-Identifier: AGPL-3.0-only
import { strToU8 } from 'fflate'
import { expect, test } from 'vitest'
import { importFile } from '../src/index.ts'
import { htmlToBlocks, sectionize } from '../src/html.ts'
import { layoutToSections } from '../src/pdf.ts'
import { hyphens, plainBlocks } from '../src/plain.ts'

const read = (html: string, asset?: (s: string) => string) => htmlToBlocks(html, asset).blocks.map(b => b.kind === 'paragraph' ? b.text : `${b.kind}: ${b.text}`)
const typed = (text: string) => plainBlocks(text).map(b => b.kind === 'paragraph' ? b.text : `${b.kind}: ${b.text}`)

test('the numbers of printed pages are not part of the sentence, and their places are kept', () => {
  expect(read('<p>He went <span epub:type="pagebreak" id="p12">12</span>home.</p><div role="doc-pagebreak">xiv</div><p>The new<span class="pagenum"><a id="Page_9">[Pg 9]</a></span>ly fallen snow.</p>')).toEqual(['He went home.', 'The newly fallen snow.'])
  expect(htmlToBlocks('<p>One.</p><p>Two <span class="pagenum"><a id="Page_9">[9]</a></span>more.</p>').anchors.get('Page_9')).toBe(1)
  // A class can say "page" about the text itself.
  expect(read('<div class="page-break"><p>All of this is the text.</p></div><p class="page">4 lamps</p>')).toEqual(['All of this is the text.', '4 lamps'])
})
test('numbered lists keep their numbers', () => {
  expect(read('<ol start="3"><li>Mix.</li><li><p>Bake.</p><p>Cool.</p></li><li value="9">Eat.<ul><li>Hot</li></ul></li></ol>')).toEqual(['listItem: 3. Mix.', 'listItem: 4. Bake.', 'listItem: Cool.', 'listItem: 9. Eat.', 'listItem: Hot'])
  expect(read('<ol type="a"><li>x</li><li>y<ol type="I"><li>n</li></ol></li></ol><ol reversed><li>last</li><li>first</li></ol>')).toEqual(['listItem: a. x', 'listItem: b. y', 'listItem: I. n', 'listItem: 2. last', 'listItem: 1. first'])
  // They write their own, hide them, or only lead somewhere.
  expect(read('<ol><li>(1) One</li></ol><ol style="list-style: none"><li>Two</li></ol><ol><li><p><a href="#c">Three</a></p></li></ol>')).toEqual(['listItem: (1) One', 'listItem: Two', 'listItem: Three'])
})
test('poems keep their lines, and two line breaks divide paragraphs', () => {
  expect(read('<p>Tyger Tyger,\n  burning bright,<br/>\n In the forests</p><p>One.<br><br>Two.</p>')).toEqual(['Tyger Tyger, burning bright,\nIn the forests', 'One.', 'Two.'])
  expect(read('<pre>  O Captain! my Captain!\n    Our fearful trip is done,\n\nThe ship has weather’d every rack.</pre>')).toEqual(['O Captain! my Captain!\nOur fearful trip is done,', 'The ship has weather’d every rack.'])
  expect(read('<pre>npm install audre</pre><pre><code>The lamp was lit. Nobody spoke at all.</code></pre><pre>if (Ready) {\n  Start(now);\n}</pre><pre>Name     Age     City\nAda      36      London\nBob      41      Paris.</pre>').every(b => b.startsWith('code: '))).toBe(true)
})
test('small marks: ruby, quotations, removed words, and a first letter that is a picture', () => {
  expect(read('<p><ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>です</p><p>She said <q>go</q> and <q>“stay”</q> to <del>him</del>her.</p>')).toEqual(['漢字です', 'She said “go” and “stay” to her.'])
  const picture = () => 'a.png'
  expect(read('<p><img src="t" alt="T"/>he sea</p><p><img src="a" alt="A"/> boy</p><p><img src="x" alt="X"/></p><p><img src="m" alt="A map"/>Here</p>', picture)).toEqual(['The sea', 'A boy', 'image: X', 'image: A map', 'Here'])
})
test('chapters are found below the title, and where they are ordinary lines', () => {
  const h = (level: number, text: string) => ({ kind: 'heading' as const, level, text }), p = (text: string) => ({ kind: 'paragraph' as const, text }), long = p('The lamp was lit and nobody spoke. '.repeat(700))
  expect(sectionize([h(1, 'Around the World'), h(1, 'By Jules Verne'), p('Contents'), h(2, 'One'), long, h(2, 'Two'), long, h(2, 'Three'), long], 'x').map(s => s.title)).toEqual(['By Jules Verne', 'One', 'Two', 'Three'])
  expect(sectionize([p('Chapter One'), p('A.'), p('CHAPTER II.'), p('Chapter 2 was long.'), p('Chapter 3: The Lake'), p('C.')], 'x').map(s => [s.title, s.blocks.length])).toEqual([['Chapter One', 2], ['CHAPTER II.', 2], ['Chapter 3: The Lake', 2]])
})
test('text without markup', () => {
  expect(typed('CHAPTER I.\n\nIt was a won-\nderful day, a wonderful day for a well-\nknown walk along the river, and\nhe _said_ so.\n\nTyger Tyger, burning bright,\nIn the forests of the night;\n\n1. Mix the flour with the\nwater.\n2. Bake.\n\n- A lamp\n- A boat\n\n[Illustration]\n\nA note here.[1]\n\n[1] By Ada.\n\nThe Lake\n--------\n\nEnd.'))
    .toEqual(['heading: CHAPTER I.', 'It was a wonderful day, a wonderful day for a well-known walk along the river, and he said so.', 'Tyger Tyger, burning bright,\nIn the forests of the night;', 'listItem: 1. Mix the flour with the water.', 'listItem: 2. Bake.', 'listItem: A lamp', 'listItem: A boat', 'A note here.[1]', 'note: [1] By Ada.', 'heading: The Lake', 'End.'])
  expect(typed('I\n\nOne.\n\nII\n\nTwo.\n\nIII. THE LAKE\n\nThree.\n\nV\n\nKeep __init__ and snake_case_names.').filter(t => t.startsWith('heading'))).toEqual(['heading: I', 'heading: II', 'heading: III. THE LAKE'])
  expect(typed('Canto II: The Dark Wood.\n\nA.\n\nChapter 2 was long.')).toEqual(['heading: Canto II: The Dark Wood.', 'A.', 'Chapter 2 was long.'])
})
test('Markdown footnotes', async () => {
  const doc = await importFile({ data: strToU8('# T\n\nLamps.[^a] Boats.[^2]\n\n[^2]: See\n    [here](x).\n[^a]: By Ada.\n\n`[^b]`\n'), name: 'a.md' })
  expect(doc.sections[0]!.blocks.map(b => [b.kind, b.text])).toEqual([['heading', 'T'], ['paragraph', 'Lamps.[2] Boats.[1]'], ['note', '1. See here.'], ['note', '2. By Ada.'], ['paragraph', '[^b]']])
})
test('a hyphen at the end of a line in a PDF stays where the word has one elsewhere', () => {
  const lines = ['A self-attention layer is used, and it is wonder-', 'ful. The authors compare it with a second self-', 'attention layer that has the same size as this one.'].map((text, i) => ({ text, x: 72, right: 500, y: 700 - i * 14, size: 11 }))
  expect(layoutToSections([{ number: 1, width: 612, height: 792, lines }], [], 'T').sections[0]!.blocks[0]!.text).toBe('A self-attention layer is used, and it is wonderful. The authors compare it with a second self-attention layer that has the same size as this one.')
})
test('a hyphen before a capital', () => {
  const join = hyphens(['On PASCAL and the Anglo-Saxon'], false); expect([join('the PAS-', 'CAL set'), join('Anglo-', 'Saxon'), join('in the shade-', 'Once')]).toEqual(['the PASCAL set', 'Anglo-Saxon', 'in the shade- Once'])
})
test('pages made to be slow are not', async () => {
  const n = 40_000
  for (const [name, body] of [['x.html', `<ol>${'<li>'.repeat(300)}</ol>${'<q>'.repeat(300)}${'<br>'.repeat(n)}${'<ol><li>a</li></ol>'.repeat(n / 4)}`], ['y.html', `<pre>${'The lamp-\n'.repeat(n)}</pre>`], ['z.txt', `${'won-\n'.repeat(n)}\n\n${'_a '.repeat(n)}\n\n${'*b '.repeat(n)}`], ['w.md', '[^a]: x\n'.repeat(n / 4) + '[^a]'.repeat(n / 4)]] as const) {
    const t = performance.now(); await importFile({ data: strToU8(body), name }); expect(performance.now() - t, name).toBeLessThan(8000)
  }
}, 40_000)

// SPDX-License-Identifier: AGPL-3.0-only
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { expect, test } from 'vitest'
import { Library } from '@audre/library'
import { answer, TOOLS } from '@audre/mcp'
import { shelf } from '../src/shelf.ts'

const options = { changes: false, version: 't' }
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'audre-mcp-')), library = new Library(dir)
  const { summary } = library.add({ title: 'Harbor', author: 'A. Keeper', sections: [{ title: 'Dawn', blocks: [{ kind: 'paragraph', text: 'The boats left. Nine came home.' }] }, { title: 'Dusk', blocks: [{ kind: 'paragraph', text: 'The lamp was lit.' }] }] }, { name: 'h.txt', file: new Uint8Array([1]) })
  const call = async (name: string, args: object, o = options) => { const r = await answer(shelf(library), { id: 1, method: 'tools/call', params: { name, arguments: args } }, o) as any; const text = r.result?.content[0].text; return { error: r.error ?? r.result.isError, text, value: r.result?.isError ? undefined : JSON.parse(text ?? 'null') } }
  return { dir, library, id: summary.id, call }
}
test('reads, searches and finds its place', async () => {
  const { library, id, call } = setup()
  expect((await call('list_books', { query: 'harb' })).value).toMatchObject([{ id, title: 'Harbor', sentences: 3 }])
  expect((await call('get_contents', { book: id })).value.chapters).toEqual([{ title: 'Dawn', sentence: 0 }, { title: 'Dusk', sentence: 2 }])
  expect((await call('read_passage', { book: id, count: 2 })).value).toEqual({ text: 'The boats left. Nine came home.', next: 2 })
  expect((await call('search_books', { words: 'LAMP' })).value).toMatchObject({ found: [{ chapter: 'Dusk', sentence: 2 }], more: false })
  expect((await call('estimate_narration', { book: id })).value).toMatchObject({ characters: 47, minutes: 0.1, speed: 1 }); expect((await call('estimate_narration', { book: id, sentence: 2, endSentence: 2, speed: 2 })).value.characters).toBe(17); expect((await call('estimate_narration', { book: id, sentence: 3 })).error).toBe(true); expect((await call('estimate_narration', { book: id, sentence: 2, endSentence: 1 })).error).toBe(true)
  expect(await call('read_passage', { book: 'nope' })).toMatchObject({ error: true }); expect(await call('read_passage', { book: id, count: 0 })).toMatchObject({ error: true })
  library.close()
})
test('changes need permission, and deleting is never offered', async () => {
  const { library, id, call } = setup(), names = async (changes: boolean, web = false) => ((await answer(shelf(library), { id: 1, method: 'tools/list' }, { ...options, changes, web })) as any).result.tools.map((t: any) => t.name)
  expect(await names(false)).toEqual(Object.keys(TOOLS).filter(n => !TOOLS[n]!.changes)); expect(await names(true, true)).toHaveLength(Object.keys(TOOLS).length); expect(await names(true)).not.toContain('add_web_page'); expect(await call('add_web_page', { url: 'https://a.example/?q=secret' }, { ...options, changes: true })).toMatchObject({ error: true, text: expect.stringContaining('--allow-web') }); expect(Object.keys(TOOLS).join()).not.toMatch(/delete|remove|export|setting/)
  expect(await call('add_note', { book: id, sentence: 0, note: 'x' })).toMatchObject({ error: true, text: expect.stringContaining('read only') }); expect(library.annotations(id)).toHaveLength(0)
  const yes = { ...options, changes: true }
  await call('add_note', { book: id, sentence: 0, note: 'x' }, yes); expect((await call('list_notes', { book: id })).value).toMatchObject([{ note: 'x', text: 'The boats left.' }])
  expect(await call('add_note', { book: id, sentence: 9 }, yes)).toMatchObject({ error: true })
  expect((await call('add_text', { title: 'Note', text: 'The kettle is on.' }, yes)).value).toMatchObject({ title: 'Note', alreadyThere: false })
  expect(await call('constructor', {}, yes)).toMatchObject({ error: { code: -32602 } })
  library.close()
})
test('speaks the protocol as a real program', async () => {
  const { dir, library } = setup(); library.close()
  const child = spawn(process.execPath, [join(import.meta.dirname, '../src/main.ts'), 'mcp'], { env: { ...process.env, AUDRE_DATA_DIR: dir }, stdio: ['pipe', 'pipe', 'inherit'] }), lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const ask = async (m: unknown) => { child.stdin.write(`${typeof m === 'string' ? m : JSON.stringify(m)}\n`); return JSON.parse((await lines.next()).value!) }
  expect(await ask({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).toMatchObject({ id: 1, result: { protocolVersion: '2025-06-18', serverInfo: { name: 'audre' } } })
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  expect(await ask('not json')).toMatchObject({ error: { code: -32700 } })
  expect(await ask({ jsonrpc: '2.0', id: 'a', method: 'tools/call', params: { name: 'list_books' } })).toMatchObject({ id: 'a', result: { content: [{ text: expect.stringContaining('Harbor') }] } })
  const ended = new Promise(r => child.once('exit', r)); child.stdin.end(); expect(await ended).toBe(0)
})

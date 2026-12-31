// SPDX-License-Identifier: AGPL-3.0-only
/** Messages between two parts of a server that do not trust each other: JSON, with files beside it. Nothing in them can become code. */
import type { BlockKind } from '@audre/document-format'
import type { Kind } from './run.ts'

const MOST = 600e6
/** Lengths of the JSON and of the files, then both. */
export function pack(value: unknown): Uint8Array[] {
  const files: Uint8Array[] = []; let size = 0
  // A Buffer turns itself into text before a replacer is asked, so the value is taken from where it stands.
  const json = Buffer.from(JSON.stringify(value, function (this: Record<string, unknown>, key: string, v: unknown) { const raw = this[key]; if (!(raw instanceof Uint8Array)) return v; const at = size; files.push(raw); size += raw.length; return { $file: [at, raw.length] } }))
  const head = Buffer.alloc(8); head.writeUInt32LE(json.length, 0); head.writeUInt32LE(size, 4); return [head, json, ...files]
}

export function frames(got: (value: unknown) => void, bad: () => void): (part: Buffer) => void {
  let parts: Buffer[] = [], have = 0, need = 8, sizes: [number, number] | undefined, broken = false
  return part => {
    if (broken) return
    parts.push(part); have += part.length
    while (have >= need) {
      const all = parts.length === 1 ? parts[0]! : Buffer.concat(parts, have), now = all.subarray(0, need), rest = all.subarray(need); parts = rest.length ? [rest] : []; have = rest.length
      if (!sizes) { sizes = [now.readUInt32LE(0), now.readUInt32LE(4)]; need = sizes[0] + sizes[1]; if (need > MOST) { broken = true; parts = []; bad(); return } continue }
      const [length] = sizes, files = now.subarray(length); sizes = undefined; need = 8
      let value: unknown
      try {
        value = JSON.parse(now.toString('utf8', 0, length), (_, v: unknown) => {
          const at = (v as { $file?: unknown } | null)?.$file; if (!Array.isArray(at)) return v
          const [from, size] = at as number[]; if (!Number.isSafeInteger(from) || !Number.isSafeInteger(size) || from! < 0 || size! < 0 || from! + size! > files.length) throw new Error('outside')
          return new Uint8Array(files.subarray(from, from! + size!))
        })
      } catch { broken = true; parts = []; bad(); return }
      got(value)
    }
  }
}

const text = (v: unknown, most = Infinity): v is string => typeof v === 'string' && v.length <= most, maybe = (v: unknown, ok: (v: unknown) => boolean) => v === undefined || ok(v), record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v), list = (v: unknown, ok: (v: unknown) => boolean) => Array.isArray(v) && v.every(x => ok(x)), count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0
const text1 = (v: unknown) => text(v)
const KINDS = new Set<unknown>(['heading', 'paragraph', 'listItem', 'quote', 'code', 'table', 'image', 'note', 'formula'] satisfies BlockKind[])
const picture = (v: unknown) => record(v) && text(v['name'], 300) && /^[\w.-]+$/.test(v['name']) && ['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(v['mime'] as string) && v['data'] instanceof Uint8Array
/** The shape of a book or feed, so a reader that was taken over cannot hand anything else to the rest. */
export function isAnswer(v: unknown, gives: Kind): boolean {
  if (gives === 'backup') return record(v) && (v['next'] === null || count(v['next'])) && list(v['books'], b => record(b) && ['author', 'language', 'name'].every(k => text(b[k])) && list(b['warnings'], text1) && list(b['tags'], text1) && text(b['folder'], 100) && (b['cover'] === null || text(b['cover'])) && (b['url'] === null || text(b['url'])) && b['file'] instanceof Uint8Array && record(b['sync']) && isAnswer({ title: b['title'], sections: b['sections'], assets: b['assets'] }, 'document'))
  if (!record(v) || !text(v['title'])) return false
  const web = (u: unknown) => text(u, 4000) && /^https?:/.test(u)
  if (gives === 'feed') return web(v['url']) && (v['next'] === null || web(v['next'])) && list(v['entries'], e => record(e) && ['title', 'author', 'summary'].every(k => text(e[k])) && (e['published'] === null || text(e['published'], 40)) && web(e['url']) && ['page', 'book', 'catalog', 'other'].includes(e['kind'] as string))
  return maybe(v['author'], text) && maybe(v['language'], text) && maybe(v['unread'], count) && maybe(v['warnings'], w => list(w, text)) && maybe(v['cover'], picture) && maybe(v['assets'], a => list(a, picture))
    && list(v['sections'], s => record(s) && text(s['title']) && list(s['blocks'], b => record(b) && KINDS.has(b['kind']) && text(b['text']) && maybe(b['level'], count) && maybe(b['page'], count) && maybe(b['asset'], text) && maybe(b['header'], h => typeof h === 'boolean') && maybe(b['brief'], h => typeof h === 'boolean')))
}

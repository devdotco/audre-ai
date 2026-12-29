// SPDX-License-Identifier: AGPL-3.0-only
import { SaxesParser } from 'saxes'
import { ImportError } from './error.ts'

const MOST = 400_000
export class Xml {
  readonly name: string; /** The part before the colon, such as media in media:title. */ readonly prefix: string; readonly attrs: Record<string, string>; readonly children: Xml[] = []
  /** Words and children in order. Words are kept once, not again for every level above them. */
  readonly parts: (string | Xml)[] = []
  constructor(name: string, prefix = '', attrs: Record<string, string> = {}) { this.name = name; this.prefix = prefix; this.attrs = attrs }
  /** All words inside, at any depth. */
  get text(): string { return this.parts.map(p => typeof p === 'string' ? p : p.text).join('') }
}

/** Forgiving XML tree with prefixes removed. saxes never expands custom entities. */
export function parseXml(source: string): Xml {
  const root = new Xml(''), stack = [root]; let count = 0
  const parser = new SaxesParser(), local = (n: string) => n.slice(n.indexOf(':') + 1).toLowerCase()
  parser.on('error', () => {})
  parser.on('opentag', tag => {
    if (stack.length > 200 || ++count > MOST) throw new ImportError('This file has an invalid structure.')
    const node = new Xml(local(tag.name), tag.name.includes(':') ? tag.name.split(':')[0]!.toLowerCase() : '', Object.fromEntries(Object.entries(tag.attributes).map(([k, v]) => [k.toLowerCase(), String(v)]))), into = stack.at(-1)!
    into.children.push(node); into.parts.push(node); stack.push(node)
  })
  parser.on('closetag', () => { if (stack.length > 1) stack.pop() })
  const words = (text: string) => { stack.at(-1)!.parts.push(text) }
  parser.on('text', words); parser.on('cdata', words)
  parser.write(source).close()
  return root
}
export const all = (node: Xml, name: string): Xml[] => node.children.flatMap(c => [...(c.name === name ? [c] : []), ...all(c, name)])

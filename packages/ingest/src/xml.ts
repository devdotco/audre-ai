// SPDX-License-Identifier: AGPL-3.0-only
import { SaxesParser } from 'saxes'
import { ImportError } from './error.ts'

export interface Xml { name: string; /** The part before the colon, such as media in media:title. */ prefix: string; attrs: Record<string, string>; children: Xml[]; text: string }

/** Forgiving XML tree with prefixes removed. saxes never expands custom entities. */
export function parseXml(source: string): Xml {
  const root: Xml = { name: '', prefix: '', attrs: {}, children: [], text: '' }, stack = [root]
  const parser = new SaxesParser(), local = (n: string) => n.slice(n.indexOf(':') + 1).toLowerCase()
  parser.on('error', () => {})
  parser.on('opentag', tag => {
    if (stack.length > 200) throw new ImportError('This file has an invalid structure.')
    const node: Xml = { name: local(tag.name), prefix: tag.name.includes(':') ? tag.name.split(':')[0]!.toLowerCase() : '', attrs: Object.fromEntries(Object.entries(tag.attributes).map(([k, v]) => [k.toLowerCase(), String(v)])), children: [], text: '' }
    stack.at(-1)!.children.push(node); stack.push(node)
  })
  parser.on('closetag', () => { if (stack.length > 1) stack.pop() })
  const words = (text: string) => { for (const node of stack) node.text += text }
  parser.on('text', words); parser.on('cdata', words)
  parser.write(source).close()
  return root
}
export const all = (node: Xml, name: string): Xml[] => node.children.flatMap(c => [...(c.name === name ? [c] : []), ...all(c, name)])

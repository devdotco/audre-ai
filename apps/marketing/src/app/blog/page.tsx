// SPDX-License-Identifier: AGPL-3.0-only
import { posts } from '../../content.ts'
import { metadata as meta } from '../../meta.ts'
export const metadata = meta('/blog', 'Blog | Audre', 'How Audre is built and tested, with the measurements.')
export default function Blog() { return <article className="article"><header><h1>Blog</h1><p className="lede">How Audre is built and tested, with the measurements.</p></header><ul className="list">{posts().map(p => <li key={p.slug}><a href={`/blog/${p.slug}`}>{p.heading}</a><p>{p.description}</p></li>)}</ul></article> }

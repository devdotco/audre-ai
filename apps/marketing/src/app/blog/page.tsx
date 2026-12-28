// SPDX-License-Identifier: AGPL-3.0-only
import { allPosts } from '../../articles.ts'
import { metadata as meta } from '../../meta.ts'
export const revalidate = 300
export const metadata = meta('/blog', 'Blog | Audre', 'How Audre is built and tested, and how to get more from listening.')
export default async function Blog() { return <article className="article"><header><h1>Blog</h1><p className="lede">How Audre is built and tested, and how to get more from listening.</p></header><ul className="list">{(await allPosts()).map(p => <li key={p.slug}><a href={`/blog/${p.slug}`}>{p.heading}</a><p>{p.description}</p></li>)}</ul></article> }

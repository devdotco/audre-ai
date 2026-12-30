// SPDX-License-Identifier: AGPL-3.0-only
import { allPosts } from '../articles.ts'
import { pages } from '../content.ts'
import { shelf } from '../library.ts'
import { SITE } from '../site.ts'
export const revalidate = 300
export default async function sitemap() { return [...['', ...pages().map(p => `/${p.slug}`), '/blog', ...shelf().map(b => `/books/${b.id}`)].map(path => ({ url: SITE.url + path })), ...(await allPosts()).filter(p => p.listed).map(p => ({ url: `${SITE.url}/blog/${p.slug}`, ...(p.updated ? { lastModified: p.updated } : {}) }))] }

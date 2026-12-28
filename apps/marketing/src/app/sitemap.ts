// SPDX-License-Identifier: AGPL-3.0-only
import { pages, posts } from '../content.ts'
import { SITE } from '../site.ts'
export const dynamic = 'force-static'
export default function sitemap() { return ['', ...pages().map(p => `/${p.slug}`), '/blog', ...posts().map(p => `/blog/${p.slug}`)].map(path => ({ url: SITE.url + path })) }

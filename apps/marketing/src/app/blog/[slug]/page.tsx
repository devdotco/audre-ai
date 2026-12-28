// SPDX-License-Identifier: AGPL-3.0-only
import { Article } from '../../../components/article.tsx'
import { posts } from '../../../content.ts'
import { metadata } from '../../../meta.ts'
type Props = { params: Promise<{ slug: string }> }
export const dynamicParams = false
export const generateStaticParams = () => posts().map(({ slug }) => ({ slug }))
const find = async ({ params }: Props) => { const { slug } = await params; return posts().find(p => p.slug === slug)! }
export const generateMetadata = async (props: Props) => { const p = await find(props); return metadata(`/blog/${p.slug}`, `${p.title} | Audre`, p.description) }
export default async function Page(props: Props) { return <Article page={await find(props)} parent={['/blog', 'Blog']} /> }

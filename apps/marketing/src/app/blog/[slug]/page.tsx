// SPDX-License-Identifier: AGPL-3.0-only
import { notFound } from 'next/navigation'
import { allPosts, findPost } from '../../../articles.ts'
import { Article } from '../../../components/article.tsx'
import { metadata } from '../../../meta.ts'
type Props = { params: Promise<{ slug: string }> }
export const revalidate = 300
export const generateStaticParams = async () => (await allPosts()).map(({ slug }) => ({ slug }))
const find = async ({ params }: Props) => (await findPost((await params).slug)) ?? notFound()
export const generateMetadata = async (props: Props) => { const p = await find(props), m = metadata(`/blog/${p.slug}`, `${p.title} | Audre`, p.description); return { ...m, ...(p.listed ? {} : { robots: { index: false } }), ...(p.image ? { openGraph: { ...m.openGraph, images: [{ url: p.image.src, width: p.image.width, height: p.image.height, alt: p.image.alt }] } } : {}) } }
export default async function Page(props: Props) { return <Article page={await find(props)} parent={['/blog', 'Blog']} /> }

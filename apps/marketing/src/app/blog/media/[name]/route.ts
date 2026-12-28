// SPDX-License-Identifier: AGPL-3.0-only
import { fetchPicture, picture } from '../../../../articles.ts'
const none = () => new Response('Not found', { status: 404 }), MOST = 10e6
export async function GET(_: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params; if (!picture(name)) return none()
  const r = await fetchPicture(name).catch(() => undefined), type = r?.headers.get('content-type')?.split(';')[0] ?? ''
  if (!r?.ok || !r.body || !/^image\/(png|jpeg|webp|avif|gif)$/.test(type) || Number(r.headers.get('content-length') ?? 0) > MOST) { await r?.body?.cancel(); return none() }
  return new Response(r.body, { headers: { 'content-type': type, 'cache-control': 'public, max-age=86400, stale-while-revalidate=604800' } })
}

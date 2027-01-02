// SPDX-License-Identifier: AGPL-3.0-only
import { Article } from '../../components/article.tsx'
import { pages } from '../../content.ts'
import { metadata as meta } from '../../meta.ts'
import { service } from '../../service.ts'
/** An old answer would be worse than none. */
export const dynamic = 'force-dynamic'
const page = () => pages().find(p => p.slug === 'status')!
export const generateMetadata = async () => { const p = page(); return meta('/status', `${p.title} | Audre`, p.description) }
const SAYS = {
  working: ['TLK.ai Books is working.', ''],
  slow: ['TLK.ai Books is working, but slowly.', ' Speech is waiting longer than two minutes to be made. What was made before plays as usual.'],
  silent: ['TLK.ai Books did not answer.', ' We asked twice. The free app on your computer does not need it and keeps working.'],
} as const
export default async function Status() {
  const now = await service()
  return <Article page={page()} wide={now && <p className="notice"><b>{SAYS[now.state][0]}</b>{SAYS[now.state][1]} Checked at <time dateTime={now.at.toISOString()}>{now.at.toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })} UTC</time>.</p>} />
}

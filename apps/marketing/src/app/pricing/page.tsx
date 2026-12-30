// SPDX-License-Identifier: AGPL-3.0-only
import { Article } from '../../components/article.tsx'
import { Compare, Plans } from '../../components/plans.tsx'
import { pages } from '../../content.ts'
import { metadata as meta } from '../../meta.ts'
import { offers } from '../../plans.ts'
/** Asks again every minute whether plans can be bought. */
export const revalidate = 60
const page = () => pages().find(p => p.slug === 'pricing')!
export const generateMetadata = async () => { const p = page(); return meta('/pricing', `${p.title} | Audre`, p.description) }
export default async function Pricing() {
  const all = await offers(), open = all.some(o => o.buy)
  return <Article page={page()} wide={<><Plans offers={all} />{!open && <p className="notice"><b>The paid plans cannot be bought right now.</b> We sell only as many as our servers can carry, so all places may be taken. Please look again later. The free app works today.</p>}
    <section className="everything" aria-labelledby="everything"><h2 id="everything">Everything in each plan</h2><Compare offers={all} /></section></>} />
}

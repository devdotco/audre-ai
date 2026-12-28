// SPDX-License-Identifier: AGPL-3.0-only
'use client'
import { useState } from 'react'
import { speechText } from '../../../../packages/document-format/src/normalize.ts'

const EXAMPLES = ['Dr. Lee paid $4.50 for it in 1905 [12].', 'Sales rose 12% from 2019–2021, i.e. to $1.2 million.', 'See Fig. 3 on pp. 40–44, or https://example.com/data.']
/** The same function the app uses. It runs in the page, and nothing is sent. */
export function Speech() {
  const [text, setText] = useState(EXAMPLES[0]!)
  return <div className="speech">
    <label htmlFor="written">What the page says</label><textarea id="written" rows={2} maxLength={400} value={text} onChange={e => setText(e.target.value)} />
    <div className="try"><span>Try</span>{EXAMPLES.map((e, i) => <button key={e} aria-pressed={e === text} onClick={() => setText(e)}>{['a citation', 'numbers', 'a paper'][i]}</button>)}</div>
    <p className="label" id="spoken">What Audre says</p><output htmlFor="written" aria-labelledby="spoken">{speechText(text, 'en', { skipCitations: true, skipUrls: true }) || '…'}</output>
  </div>
}

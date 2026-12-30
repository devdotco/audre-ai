// SPDX-License-Identifier: AGPL-3.0-only
import { opds, OPDS_TYPE } from '../../../../../../packages/catalog/src/opds.ts'
import { shelf } from '../../../library.ts'
import { SITE } from '../../../site.ts'
export const dynamic = 'force-static'
/** The library for reading apps. There is none when the library is off. */
export function GET() { const books = shelf(); return books.length ? new Response(opds(books.map(b => ({ ...b, cover: !!b.cover })), SITE.url), { headers: { 'Content-Type': `${OPDS_TYPE};charset=utf-8` } }) : new Response('Not found', { status: 404 }) }

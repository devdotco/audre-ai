// SPDX-License-Identifier: AGPL-3.0-only
import { importFile, importUrl } from '@audre/ingest'
import type { Library } from '@audre/library'
import type { Shelf } from '@audre/mcp'

/** The library on this computer, as an assistant sees it. */
export const shelf = (library: Library): Shelf => ({
  list: () => library.list(), get: id => library.get(id), content: id => library.content(id), annotations: id => library.annotations(id),
  addText: async (title, text) => { const file = new TextEncoder().encode(text), { summary, existing } = library.add({ ...await importFile({ data: file, name: title, format: 'text' }), title }, { name: 'pasted.txt', file }); return { book: summary, existing } },
  addPage: async url => { const page = await importUrl(url), { summary, existing } = library.add(page.document, { name: page.name, file: page.file, url: page.url }); return { book: summary, existing, warnings: page.document.warnings ?? [] } },
  annotate: (documentId, sentence, endSentence, note) => library.annotate({ documentId, kind: 'highlight', sentence, endSentence, note }),
})

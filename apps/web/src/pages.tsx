// SPDX-License-Identifier: AGPL-3.0-only
/** The pages of a PDF as they were printed, drawn in the browser. Loaded only when someone asks for them. */
import { useEffect, useRef, useState } from 'react'
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerAddress from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'
import { Icon } from './ui.tsx'

GlobalWorkerOptions.workerSrc = workerAddress
export default function Pages({ id, page, title, onListen }: { id: string; page: number; title: string; onListen: (page: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null), [pdf, setPdf] = useState<PDFDocumentProxy>(), [at, setAt] = useState(page), [error, setError] = useState(''), [wide, setWide] = useState(0)
  // The pages turn with the voice.
  useEffect(() => { setAt(page) }, [page])
  useEffect(() => { const size = () => setWide(Math.min(900, document.documentElement.clientWidth - 32)); size(); addEventListener('resize', size); return () => removeEventListener('resize', size) }, [])
  useEffect(() => {
    // The page may not run WebAssembly, so scanned pictures use the slower readers in /pdfjs/.
    const task = getDocument({ url: `/api/v1/documents/${id}/original?view`, useWasm: false, wasmUrl: `${location.origin}/pdfjs/`, enableXfa: false, disableRange: true, disableStream: true }); let live = true
    task.promise.then(p => { if (live) setPdf(p) }, () => { if (live) setError('The pages could not be shown. You need to be connected to see them.') }); return () => { live = false; void task.destroy() }
  }, [id])
  useEffect(() => {
    if (!pdf || !wide) return; let task: { cancel(): void; promise: Promise<unknown> } | undefined, live = true
    void pdf.getPage(Math.min(Math.max(1, at), pdf.numPages)).then(p => {
      if (!live || !canvas.current) return; const scale = wide / p.getViewport({ scale: 1 }).width, sharp = Math.min(devicePixelRatio || 1, 2), viewport = p.getViewport({ scale: scale * sharp }), c = canvas.current
      c.width = viewport.width; c.height = viewport.height; c.style.width = `${wide}px`; task = p.render({ canvas: c, viewport }); c.dataset['page'] = ''; return task.promise.then(() => { c.dataset['page'] = String(at) })
    }).catch((e: Error) => { if (live && e.name !== 'RenderingCancelledException') setError('This page could not be drawn.') })
    return () => { live = false; task?.cancel() }
  }, [pdf, at, wide])
  const last = pdf?.numPages ?? at, turn = (n: number) => setAt(Math.min(Math.max(1, n), last))
  return <section className="pages" aria-label="Original pages" aria-busy={!pdf && !error}>
    <h1 className="unseen">{title}</h1>
    <div className="row"><button className="icon" aria-label="Previous page" disabled={at <= 1} onClick={() => turn(at - 1)}><Icon name="back" /></button><label>Page <input type="number" min={1} max={last} value={at} onChange={e => { if (+e.target.value) turn(+e.target.value) }} /> of {pdf ? last : '…'}</label><button className="icon" aria-label="Next page" disabled={at >= last} onClick={() => turn(at + 1)}><Icon name="next" /></button><button onClick={() => onListen(at)}>Listen from this page</button></div>
    {error ? <p className="error" role="alert">{error}</p> : <canvas ref={canvas} role="img" aria-label={`Page ${at} of ${title}. Its words are in the text view.`} />}
  </section>
}

// SPDX-License-Identifier: AGPL-3.0-only
/** The app's own interface, running on three short passages. See apps/web/demo. */
export function Reader({ book = 'frankenstein' }: { book?: string }) {
  return <figure className="live"><iframe src={`/demo/index.html#/book/${book}`} title="The Audre reader, working, open at Frankenstein" loading="lazy" allow="autoplay" />
    <noscript><p>The reader needs JavaScript.</p></noscript>
    <figcaption>This is the real reader. Press play, click a sentence, change the voice or add a note. The back arrow leads to two more books. Audre made the audio beforehand, so nothing has to download first, and nothing you do here is kept.</figcaption></figure>
}

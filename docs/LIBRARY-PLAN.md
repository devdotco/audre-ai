# Plan: a free library at audre.ai/books

Written on 2026-12-30, and approved by the owner the same day. Public since the same day.

**Built:** step 1, the rights records and the importer, in [`packages/catalog`](../packages/catalog). So is step 2: the owner approved the first 25 books on 2026-12-30, and the search, book pages, chapters and downloads are in `apps/marketing`. The public site is built with `AUDRE_LIBRARY=1`. So are the OPDS catalog, at `/books/opds.xml`, and adding a book to a hosted library from its page or from the Add window. **Not built:** narration, and a one-click button for the app on a person's own computer, which gets the book by its address.

Two of the 25, by H. G. Wells, appear by themselves in the first build after January 1, 2027. See rule 2.

```sh
node packages/catalog/src/main.ts add mary-shelley_frankenstein   # look it up, write its record
node packages/catalog/src/main.ts approve mary-shelley-frankenstein --by "Name"
node packages/catalog/src/main.ts remove mary-shelley-frankenstein --why "Reason"
node packages/catalog/src/main.ts covers   # make small covers for new books
node packages/catalog/src/main.ts list
AUDRE_LIBRARY=1 pnpm build:site           # the site with the library
```

`add` asks GitHub for the book, and Wikipedia and Wikidata for the year each contributor died. It never approves anything. A book that changed at its source has to be approved again, and a removed book cannot come back by itself.

## What people get

- A page at `audre.ai/books` with a search box: title, author, subject, length and language, without an account.
- A page for each book: what it is about, its chapters, how long it takes, the full text to read, and a play button. Speech is labeled as synthetic.
- **Add to Audre**, which puts the book into the app or a hosted library, and downloads as EPUB, and as MP3 or M4B once the narration exists.

"Royalty-free" can mean a book under copyright that is licensed without royalties. This plan uses only books that are out of copyright, and later perhaps openly licensed ones. Nobody has to be paid or asked.

## Where the books come from

| Source | Size | Terms | Use |
|---|---|---|---|
| [Standard Ebooks](https://standardebooks.org/about) | About 1,400 books in March 2026 ([Wikipedia](https://en.wikipedia.org/wiki/Standard_Ebooks)) | Their own work is CC0, which lets anyone reuse it. They believe the texts and covers are free of copyright in the United States only | **Start here.** Clean chapters, subjects, a summary and a cover for each book. Each has a public repository on GitHub. Bulk downloads from their site are for paying members, so use GitHub, slowly, or join |
| [Project Gutenberg](https://www.gutenberg.org/policy/license.html) | More than 70,000 | Out of copyright in the United States, with some exceptions. Using their name in a paid product costs 20% of gross profit. With their name and license taken out, the text is unrestricted there | **Later,** for books Standard Ebooks lacks. Automated visits to their website are blocked, so take a mirror. Their catalog data is free to use |
| [LibriVox](https://librivox.org/pages/public-domain/) | Not checked | Recordings by people, public domain in the United States | **Link to them,** beside our own voice. It is honest, and often better |
| [Wikisource](https://en.wikisource.org/wiki/Wikisource:Copyright_policy) | Not checked | Contributions are CC BY-SA, which asks for credit and the same license | Not at first |
| Internet Archive | Huge | Differs by item, many scans | No |

We name the source on every page as a courtesy, and never suggest that they approve of us.

## Which books may go in

The rules in [CATALOG.md](CATALOG.md) stay, because a public website reaches every country. The first is relaxed by one year, to match United States law:

1. The 95th year after first publication has ended. On January 1, 2027, that takes in everything up to 1931.
2. The author, translator, illustrator and everyone else who added to it died long enough ago that the 80th year after has ended. H. G. Wells died in 1946, so he passes on January 1, 2027.
3. No modern introduction, notes or translation.

Rule 2 will leave out books that are free in the United States but not in Europe. *The Waves* (1931) passes, because Virginia Woolf died in 1941. *Sanctuary*, from the same year, does not: William Faulkner died in 1962. Those could be offered in the United States only, later.

Each book gets a rights record: source and its exact version, first publication, every contributor with the year they died and where we read it, cover, countries, who checked it and when. A program fills in what it can and refuses anything unclear. **A person approves each book.** A book can be taken down in one step, with its files, and stays in the record as removed.

## Narration

Calculated from [our measurements](COST-MODEL.md), for books of 80,000 words. Real books will differ, and Standard Ebooks also has many short ones.

| | 100 books | 1,400 books |
|---|---|---|
| Audio | 860 hours | 12,000 hours |
| Made on one Apple M4, around the clock | 4 days | 55 days |
| Or bought at $0.99 per million characters | $48 | $665 |
| Stored as MP3 | 18 GB | 250 GB |
| Storage at Cloudflare's price from 2027, $0.0185 a GB each month | $0.33 | $4.70 |

Cloudflare R2 does not charge for traffic, so a popular book costs little more than an unpopular one. Since the audio is made once and is the same for everyone, it takes no hours from anyone's plan.

Before making many, a person must listen to a whole book. Nobody has yet, and a mispronounced name would be repeated 1,400 times.

## How it is built

- **A catalog service beside the website, apart from people's libraries.** It holds no accounts and no uploads. A fault in one cannot show private books in the other.
- **Files in a public bucket of their own,** never the private one, named by their fingerprint.
- **Search.** For the first thousand or so, a small list searched in the browser: instant, and we learn nothing about what people look for. Searching inside every book comes later, with PostgreSQL.
- **An OPDS catalog.** Audre already follows these, and so do other reading apps.
- **Adding a book to a hosted library** copies it from our own store. That also solves today's gap: the hosted service cannot offer the eight classics, because one server fetching from Project Gutenberg for many people looks like a robot.
- **Fetched when the site is built,** from the exact version that was approved. A book that differs by one byte stops the build. Chapters keep a short list of tags and nothing that can run.
- **Search engines.** Chapters are never listed, because the same words are elsewhere. A book's page may be found only when it holds the full text or narration and a description of our own. No thousands of near-empty pages.

## Steps

| Step | Result | Done when |
|---|---|---|
| 1. Rights record and importer | Reads one book from its repository, fills the record, refuses unclear ones | Tests with books that must be refused: a late translator, a modern preface, an author who died in 1962 |
| 2. First 25 books | Search and book pages on `/books`, to read and to add | Each approved by a person, pages pass the accessibility checks, removal tried for real |
| 3. Their narration | Play and download | A person has listened to one whole book, and to a part of each |
| 4. 100 books, OPDS, and the hosted service | One click from the page to any library. The catalog and the hosted service are done | A catalog opened in Audre and in one other app. No other app has been tried |
| 5. Up to all of Standard Ebooks that passes | New books each month | Approving a book takes a person under 2 minutes |
| 6. Gaps from Project Gutenberg, other languages, searching inside books | | Decided after we see what people search for and do not find |

## What the first 33 showed

Thirty well-known books were tried, and three more that had to be refused. All three were: *A Room with a View*, *The Art of War* and *The Souls of Black Folk*. So were two nobody expected:

- *Pride and Prejudice*: this edition includes the work of R. W. Chapman, who died in 1960. Another edition may do.
- *Jane Eyre*: it has notes by someone whose year of death nobody could say.

Four books pass without their cover, because its painter died too recently or is unknown, such as *The Great Gatsby*. The painting is then left out of the file as well. Three books that passed were set aside to make 25.

The years of death come from Wikidata alone. The Library of Congress refuses automated questions, and Audre does not work around that.

## Decided by the owner on 2026-12-30

1. Books that are free only in the United States stay out at first.
2. The owner approves the books, 25 at a time.
3. The narrations are given away under CC0.
4. A public bucket on Cloudflare R2 for the audio, when narration begins.

Still open: **a lawyer** has not checked the rules above. The owner chose to open the library first. Registering an agent for copyright complaints [costs $6](https://www.copyright.gov/dmca-directory/faq.html) and lasts three years.

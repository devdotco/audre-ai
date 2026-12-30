# Free books in the app

The Add window offers a few public-domain books. The list and the facts behind each entry are in [`apps/web/src/catalog.ts`](../apps/web/src/catalog.ts). A test checks every entry against the rules below.

> A lawyer has not reviewed this list. It is general care, not legal advice.

## Rules

1. The first publication was more than 96 years ago. That covers the United States.
2. The author, and everyone else who added to the text or pictures, died at least 80 years ago. That also covers countries that protect a work for the author's life plus 70 years.
3. No modern translation, introduction or notes.
4. Each edition was opened in Audre, and its title, author and first chapter checked. `checked` is that date.

A few countries protect works for longer, such as Mexico, at 100 years after death. The window says that rules differ by country.

## Where the books come from

Project Gutenberg, one at a time, when a person asks. The file is not changed: its license stays at the beginning and the end, and Audre starts reading at the first chapter. Audre does not host, copy or resell them, and does not claim Project Gutenberg's approval.

The hosted service does not show the list. Project Gutenberg asks automated systems not to fetch from it, and one server fetching for many people looks like one. It shows the free books at audre.ai instead, see [LIBRARY-PLAN.md](LIBRARY-PLAN.md). The app on a person's computer does not, because it promises not to contact us by itself. Someone can still follow `https://audre.ai/books` as a catalog.

Standard Ebooks makes cleaner editions, but asks visitors to prove they are human before a download. Audre does not work around that. People can download there and add the file.

## Adding or removing one

Add an entry with all its facts, import the book, and listen to where it starts. If a rights question is raised about an entry, remove it first and investigate after.

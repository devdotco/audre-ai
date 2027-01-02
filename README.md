# Audre.ai - Free AI Audio Reader

Audre reads your books, papers and articles aloud in a natural voice, on your own computer. There is no account, no subscription and no tracking. Your files stay with you.

**Status: early development (0.1.0).** The reader, command line and an unsigned Mac build work. There are no published downloads or phone store apps yet, and the [paid cloud service](https://audre.ai/cloud) is new.

## What it does

- Opens EPUB (without DRM), PDF, Word, Markdown, HTML, plain text and web articles, and follows RSS, Atom and OPDS
- Reads with 29 English voices, 28 from [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) and Audre's own blend of three of them, offline after a one-time 107 MB download
- Marks each sentence and word as it is spoken, remembers your place, and keeps bookmarks, highlights and notes
- Exports audiobooks with chapters as M4B or MP3 (needs FFmpeg), or as WAV
- Fixes pronunciations, skips citations and web addresses, and leaves out PDF page numbers and running headers
- Lets an AI assistant search your library through a local MCP server, read only unless you allow more
- Saves books in a phone's browser for offline listening, when you run it on a server with HTTPS
- Turns any text into speech through an API that takes OpenAI-style requests
- Backs up your whole library to one file
- Answers questions about a book and points to the passages, if you connect an AI service of your own

Voices are synthetic. Audre's own speak English. In a browser it can also use the voices your device has, in their languages. It can read scanned PDFs with text recognition, which makes some mistakes.

## Run it

You need [Git](https://git-scm.com) and [Node.js 24](https://nodejs.org) or later.

```sh
git clone https://github.com/devdotco/audre-ai
cd audre-ai
npx pnpm install
npx pnpm build
npx pnpm start    # then open http://localhost:4747
```

For M4B and MP3 export, install FFmpeg (`brew install ffmpeg` or `apt install ffmpeg`).

### Docker

```sh
cp .env.example .env    # set AUDRE_PASSWORD
docker compose up -d
```

Audre listens on this computer only. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) before opening it to a network.

### Command line

Put `npx` in front of `pnpm` if your computer does not know the word.

```sh
pnpm audre model install
pnpm audre add book.epub
pnpm audre list
pnpm audre export <book id> --format m4b
```

## The website and billing

`apps/marketing` is the website: pages made ahead of time, articles from Payload, no tracking. Since 2027-01-02 people read it at [tlk.ai/books](https://tlk.ai/books), and audre.ai sends them there. The TLK.ai site takes its words, pictures, demo and free books from here, at one commit it names, so change them here. `pnpm build:site`, then `node apps/marketing/scripts/serve.ts`.

`apps/cloud` serves many people with separate accounts, and `apps/billing` adds plans to it. The reader needs neither. See [docs/HOSTED.md](docs/HOSTED.md) and [docs/BILLING.md](docs/BILLING.md).

To build, test or run any part, start with the [runbook](docs/RUNBOOK.md).

## Privacy

Audre uses the internet in three cases only: to download the voice, to fetch a web address or feed you enter, and to reach a service you connect yourself: an online voice, an AI service for questions, or an account. The browser tests run the server with outbound network access switched off.

## Your books and your audio

Audre claims no rights in anything you import or make with it. Whatever rights you have in your files, notes and exported audio stay yours. Audre does not give you rights you did not have: making audio from someone else's book does not make it yours to publish. You are responsible for having permission to use what you import and share.

## License

Copyright (C) 2026 Nead, LLC.

[GNU AGPL, version 3 only](LICENSE). You may use Audre for any purpose, including commercially. If you change it and let others use it over a network, you must offer them your source. Included work is listed in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Architecture](docs/ARCHITECTURE.md) · [What is next](NEXT-STEPS.md)

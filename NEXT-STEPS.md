# Plan to launch

Set by the owner on 2026-12-28: articles from the content system, full legal pages, every planned feature, and paid accounts all come **before** the public launch. `docs/ACCEPTANCE.md` holds the evidence for what is done.

## 1. Articles at audre.ai/blog

- [x] The site reads articles from Payload (payload.dev.co) and shows new ones within 5 minutes, without a rebuild
- [x] Audre is a tenant in Payload, with authors
- [x] The sheet's ON-SITE tab knows audre.ai: facts, rules, bylines and colors
- [ ] Add the first audre.ai rows to the ON-SITE tab, with the status "Claude Code Queue". There are none yet. A row with an empty status publishes by itself

## 2. Legal pages

- [x] Full drafts of the privacy policy and terms, with indemnity
- [ ] Counsel answers the questions in `docs/LEGAL.md`
- [ ] Set `legalFrom` and `email` in `apps/marketing/src/site.ts`. The public site cannot be built without `legalFrom`

## 3. Paid accounts

- [x] Open sign-up with a confirmed email address, behind a switch
- [x] Password resets by email, without the operator
- [x] Choose, change and cancel a plan inside the account
- [x] Terms and privacy accepted at sign-up, with the version recorded
- [x] Messages for a failed payment and an ended plan
- [x] Billing runs beside the hosted service in `infra/cloud`
- [x] Create the plans in the live Stripe account
- [x] Pricing page that follows Stripe. When the service is up, set `AUDRE_CLOUD_URL` for the website
- [ ] Try it all with real Stripe: buy, change, fail, cancel. Checkout was opened on 2026-12-29 for the owner's test. Close it afterwards
- [ ] Decide on sales tax

## 4. Remaining features

In this order. Each is described as available only once it is tested.

- [x] Folders
- [x] RSS and Atom feeds
- [x] OPDS catalogs, versions 1 and 2
- [x] An admin page for the hosted service
- [x] Marking each word as it is spoken, at the voice's own times. Not in the website's demo, whose recordings have no times
- [x] Reading scanned pages, in English, in the app, the command line and, with a monthly limit, the hosted service
- [x] Saving books on a phone or tablet for offline listening, a home screen icon and the Share menu
- [x] Printed PDF pages, Up next, search in every book, and notes and text as files
- [x] Speech for any text in the OpenAI shape, and signed messages to a person's own server
- [x] Passkeys, and online voices with a person's own key, on the hosted service
- [x] Voices the phone or computer already has, in whatever languages it has them
- [x] Questions about a book, through an AI service the person connects
- [x] Typefaces for easier reading, and fuller figures on the admin page
- [x] Files opened apart, without a network or anything to take, and assistants that read a hosted library with a key of their own
- [x] A page where assistants ask to be let in (OAuth). Still to try, by the owner: the Claude and ChatGPT websites
- [x] Recent account activity, an email about new browsers, leaked passwords refused, and text from right to left
- [x] Small MP3s while listening to the hosted service, and a capacity plan
- [ ] A free library to search at audre.ai/books, asked for by the owner on 2026-12-30. The importer, the first 25 books, search, book pages, downloads, the OPDS catalog and adding to a hosted library are built, and public since 2026-12-30. Narration is next. The plan is in [docs/LIBRARY-PLAN.md](docs/LIBRARY-PLAN.md)
- [ ] More languages in our own voices, after a listener who speaks each one has judged them
- [ ] Signed installers for Mac and Windows
- [ ] Phone apps. First settle eSpeak NG, see `docs/LICENSE-AUDIT.md`

## 5. The hosted service, open since 2026-12-30

1. Done: a server, app.audre.ai, open sign-up and paid plans for 20 people. Add a worker before raising that
2. Try a private R2 or S3 bucket for real
3. Done: backups are kept 30 days, a restore is tested every week, and the server emails its admins about trouble. A second, encrypted copy goes to another machine every night
4. A security review by someone else. Prepared on 2026-12-29: the reviewer starts with `docs/SECURITY-REVIEW.md`, our own findings are fixed, and `docs/INCIDENTS.md` says what to do in an emergency. The owner still has to choose and pay the reviewer
5. Set the prices, then create them in Stripe

## 6. Open the website

1. Check the competitor figures again. They were read on 2026-12-28
2. The password came off on 2026-12-30, at the owner's request. Search engines were let in the same day, also at the owner's request, with `AUDRE_SITE_LIVE=1`. The owner still has to submit `https://audre.ai/sitemap.xml` in Google Search Console
3. Turn off Cloudflare Web Analytics. The site says it has no analytics, and blocks the script

## Only the owner can do

| What | Why |
|---|---|
| Listen to a chapter in Heart and in Audre, and to a whole book | No person has judged the voice |
| Buy a plan with a real card, then cancel and refund it | Plans are on sale, but nobody has bought one |
| Counsel's review | Privacy, terms, copyright, `docs/CATALOG.md` and the AGPL choice |
| A private bucket | Files are on the server's own disk |
| Apple and Windows signing certificates | Installers |
| Whether the iPhone matters enough to replace eSpeak NG | Its license is a likely App Store obstacle |

## Smaller things

- Test with VoiceOver and NVDA
- Speech on the server is WAV, and about 120 hours of it fill the present disk. Compressing it without loss would save about 40%. When the disk is filling up, old speech is deleted sooner instead
- Publishing the client library on npm needs the owner's approval

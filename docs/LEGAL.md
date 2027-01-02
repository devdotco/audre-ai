# Legal pages: questions for counsel

`/privacy` and `/terms` were written without a lawyer. The owner put them into effect on 2026-12-30, by opening paid plans. **The questions below are still open.** Their date is `legalFrom` in `apps/marketing/src/site.ts`. If they change, raise `AUDRE_TERMS_VERSION` on the server too.

## Decisions in them

| Topic | What the draft says | Question |
|---|---|---|
| Indemnity | People indemnify Nead, LLC for their content, their use of the audio, and breaking the terms. Not for losses we cause | Is it enforceable against consumers where we sell? Should business plans get an intellectual property indemnity from us? |
| The AGPL | The terms, indemnity included, cover the website and TLK.ai Books only | The license forbids adding restrictions to the app. Is the separation clear enough? |
| Law and courts | Arkansas law, Benton County courts, as in our other products. No arbitration and no class waiver | Add either? |
| Liability | Capped at 12 months of fees or $100, whichever is more | Right amount? |
| Age | 18 for a hosted account | Allow younger readers with a parent or a school? |
| Renewal | Monthly, automatic, cancel online, 30 days' notice of a price change | Do the checkout and messages satisfy state renewal laws? |
| Refunds | None, except where the law or the terms say so | Offer a period for everyone? |
| Copyright complaints | A notice and counter-notice process. The operator can block one book, tell its owner and bring it back | Register an agent with the US Copyright Office before opening. The page must then name the agent and a postal address |
| Europe and the UK | Rights for everyone, approved contract clauses | Is a representative needed? Do we sell there at launch? |

## Promises operations must keep

| Promise | Where it must be made true |
|---|---|
| Backups are gone after 30 days | `backup.sh` on the server, and a daily `restic forget` on the machine that holds the second copy. That machine's other mirrors must leave it out |
| Connection records are gone after 30 days | Server and proxy logs, and Cloudflare |
| A library stays available 60 days after a plan ends | Nothing deletes one today. Keep it so |
| Changes are announced 30 days ahead | Whoever changes the terms or prices |
| Suppliers do not train on content, and have contracts | Agreements with Stripe, Twilio SendGrid, Cloudflare and the hosting provider |

If a supplier changes, change the table in the privacy policy first.

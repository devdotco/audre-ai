# When something goes wrong

For whoever runs the hosted service. Commands run in `infra/cloud`, and `audre` below stands for `docker compose exec -T web node apps/cloud/src/main.ts`.

Work in this order: stop the harm, keep the evidence, repair, tell people, learn.

## 1. Stop the harm

| What happened | Do |
|---|---|
| One account is in the wrong hands | `audre disable <email>`. It ends every session and access key of that account |
| An admin account is in the wrong hands | The same, then `audre admin-off <email>`. Read the list of actions on the admin page. A password reset also takes admin away, unless two-step sign-in is on |
| Many accounts, or you do not know | `docker compose stop web worker`. The site goes down, and nothing is lost |
| Everyone must sign in again | `docker compose exec -T database psql -U postgres -d audre -c 'DELETE FROM sessions; DELETE FROM connections'`. This also ends access keys used for sync, and assistants |
| Wrong charges | Remove `AUDRE_BILLING_OPEN` from `.env` and run `docker compose --profile billing up -d --no-build billing`. Refund in Stripe |
| The server itself | Turn on the host's firewall for everything but your own address. Do not delete the server |

## 2. Keep the evidence

Before you change more, make a snapshot of the server at the host, and save the logs: `docker compose --profile proxy --profile billing logs --no-color --timestamps > logs.txt`. Logs go away when a container is replaced. Write down what you saw and when, in UTC. Do not put book text or addresses in a public issue.

## 3. Change what may be known

| Secret | How | What it breaks |
|---|---|---|
| Stripe key | Make a new restricted key, put it in `.env`, restart `billing`, then delete the old one | Nothing |
| Mail password | New key at the mail service, `AUDRE_SMTP_URL`, restart `web` | Nothing |
| `AUDRE_BILLING_TOKEN` | New random value, restart `web` and `billing` together | Nothing |
| `AUDRE_DB_PASSWORD` | `ALTER ROLE audre PASSWORD '…'` in the database, then `.env`, then restart `web` and `worker` | Nothing |
| `AUDRE_SECRET` | New random value, restart `web` and `worker` | Two-step sign-in, until `audre two-step-off <email>` for each person. Keys for voice and AI services and signing secrets must be entered again. **Tell people to replace those keys at the services too** |
| Backup password | A new repository with a new password. The old copies stay readable with the old one | The history starts again |
| Server access | Remove the SSH key, add a new one, and look for others in `authorized_keys` | Nothing |

If the server was broken into, treat all of them as known. Build a new server instead of cleaning the old one.

## 4. Bring it back

1. Choose a backup from before the trouble. `check-backup.sh` tests the newest one on the server, and `offsite.sh check` the newest on the other machine.
2. Restore as in [HOSTED.md](HOSTED.md#backup-upgrade-and-rollback).
3. **Delete again** the books and accounts people deleted after that backup.
4. Fix the cause before opening. Add a test that fails without the fix.

## 5. Tell people

Decide this with a lawyer, the same day. Some laws leave as little as 72 hours after you learn of a breach to tell the authorities. The database shows which accounts exist and what each one stored.

Tell the people concerned what happened, what was reachable, what was not, what you did, and what they should do. Say what you do not know yet. Remember that books are not end-to-end encrypted: someone who controlled the server could have read them.

## 6. Learn

Within a week, write down the cause, how it was noticed, how long it took, and what changes. Update [THREAT-MODEL.md](THREAT-MODEL.md).

## A copyright complaint

Libraries are private, so complaints should be rare. Check with a lawyer what the law asks of you, and how fast. For complaints under United States law, an agent must be registered first: see [LEGAL.md](LEGAL.md).

1. Check that the complaint holds everything the terms ask for. If not, ask for the rest.
2. The complaint must say where the book is. You need the account's address and the book's id, which is part of its address in Audre. Do not search people's libraries for it.
3. `audre block <email> <book>`. The book can no longer be opened, downloaded, listened to, synced or added again from the same file, and audiobooks made from it are deleted. Its owner gets an email, and sees the title in Settings. The email does not name the book.
4. The command says how many books of that account are blocked. The terms promise to close the accounts of people who infringe repeatedly: `audre disable <email>`.
5. If the owner objects, follow the law's steps. When the book may return, `audre unblock <email> <book>` brings it back with its place and notes.

Keep the complaint, the dates and what you decided, outside Audre. Blocking cannot reach copies someone saved on their own device, and the same book in a different file is not recognized.

## A person writes to report a problem

Answer within three days. Thank them, try it on a copy of your own, and tell them what you found. Do not threaten people who follow [SECURITY.md](../SECURITY.md).

## Not in place yet

- Nobody is on duty. Alerts go to the admins by email.
- This plan has not been practiced, except for restoring backups.

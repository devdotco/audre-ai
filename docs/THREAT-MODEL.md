# Threat model

Protects: private books and notes, API keys, the person's money, the computer, and other machines on its network.

| Threat | Defense | Tested |
|---|---|---|
| A hostile picture in a scanned PDF | Drawn and recognized in the same process apart, two minutes a page at most. Only when a person asks | Partly. Limits are shared with other files |
| Archive bombs | Limits on entries, size and ratio, checked before unpacking. Word files are packed again from what was checked, so a false size changes nothing | Yes |
| Malformed or endless files | Each is opened in a process of its own, stopped after 2 minutes or when it has grown by 1.5 GB. Memory outside JavaScript counts too | Yes |
| A file that takes over the program that opens it | That process may read only Audre's own code, has no settings or keys, and cannot write files or start programs. It can still use the network, except on the hosted service. The desktop app cannot start such a process, and only has the limits | Yes |
| Scripts inside books | Books become plain text blocks. No book markup reaches the page. Strict CSP | Yes |
| Path traversal | Nothing is unpacked to disk. Files are named by hash. Web files are checked against their folder | Yes |
| Web import used to reach private networks | Every hop is resolved, checked, and connected to at the checked address. Size and time limits | Yes |
| A page or feed used to reach the home network | Only the computer the person named may be private, and only while they follow it. Redirects, and pages that name another computer, are refused. The hosted service allows public addresses only | Yes |
| A feed built to keep the reader busy | Size limits, only the start of each field is read, and patterns that cannot run away | Yes |
| Other websites calling the local server | Origin, Host and fetch-site checks on every request, reads included. No CORS headers | Yes |
| Other people on the same computer opening the desktop app's address | A random key for each start, known only to its own window | Yes |
| Network exposure by accident | Loopback by default. Will not start on a network without a 12-character password | Yes |
| Password guessing | Ten tries, then a one-minute pause for everyone | Yes |
| Stolen API key through the app | Keys are never returned, never sent after a redirect, and dropped when the service's address changes | Yes |
| Surprise spending | Consent, a monthly cap reserved before sending, cached replays, exports that never pay twice | Yes |
| Altered model files | Pinned revision, size and SHA-256 | Yes |
| Damaged, altered or hostile backups | Everything is checked before anything is added, a part at a time and within size limits. Only files named in its list are unpacked | Yes |
| A book that gives orders to the AI service | Passages are sent as quoted data under rules that say so. The service gets no tools, one book and only the chosen part. Its answer is shown as plain text, and passage numbers it invents are dropped | Yes, and once with a real model. A model can still be fooled into a wrong answer |
| The voice engine reporting usage to Microsoft. Its official builds do by default: computer model, model details, timings and errors | Switched off in code before the engine starts, and in the Docker image. Versions of Audre before 2026-12-29 did not switch it off | Yes, with a control run |
| FFmpeg misuse | Arguments passed as a list, no shell, only generated audio as input | By design |

## The hosted service

| Threat | Defense | Tested |
|---|---|---|
| One person reaching another's books | Row level security that also binds the application's own database user, and 404 for anything not yours | Yes, every address, on PostgreSQL. It catches a forgotten condition in a query. Someone who already ran code as the application could name any account |
| Stolen database | scrypt passwords. Session, invitation and reset links are stored only as hashes | Yes |
| Password guessing | Limits per address and per account, kept in the database. IPv6 visitors count by network. Few passwords are checked at once, so guessing cannot use up the processor. Unknown emails answer the same way after the same work | Yes |
| Stolen password | Optional two-step sign-in. Each code works once, even if sent twice at the same moment. Its keys are encrypted in the database. A reset link does not get around it, and a session that began without a second step cannot change it | Yes |
| Stolen session | HttpOnly, Secure, SameSite=Strict cookie. Listed and revocable. A new password ends all of them | Yes |
| A leaked or reused password | New ones are compared with the public list at Have I Been Pwned. Only 5 of 40 characters of a hash are sent. If the list does not answer within 3 seconds, the password is allowed. Older passwords are not checked | Yes |
| Someone else signing in unnoticed | An email when a browser that has not opened the account before signs in, at most 10 a day, and a list of 90 days of sign-ins and changes. Neither holds an internet address or the full browser line | Yes |
| Surprise cost, or using more than allowed | Speech is held against a hard limit first, under a lock. Uploads reserve their space before they are written | Yes, many at once |
| Paying twice, or after leaving | One open checkout for each person. An account cannot be deleted while Stripe would still charge for it | Yes, against a stand-in |
| One person slowing everyone | Turns between people, and limits on waiting work, storage, notes, feeds and backups | Yes, except under heavy real load |
| A harmful file | Opened in the `reader` container: no network, keys, database or stored files, on a read-only system without privileges. What it hands back is checked. Backups people restore are opened there too | Yes. CI looks inside the container |
| Private text in logs | Error messages are left out. Only their place is logged | By design |
| Using sign-up to flood inboxes or find out who has an account | Limits per address, per visitor and in all. The same answer every time, and the work happens after it | Yes |
| A stolen access key buying or canceling a plan | Plans need a signed-in browser | Yes |
| Harmful text in a website article from the shared content system | Only listed tags survive, scripts and frames are dropped, pictures come through our own address | Yes |
| Syncing more than a person agreed to | Off at first. Places-only mode compares on the computer and sends nothing about other books | Yes |
| A stolen access key | HTTPS only, kept with the API keys, never shown again. It can be ended in the account | Yes |
| A trick to connect a stranger's assistant | A signed-in person must say yes on our page, which cannot be framed or answered from elsewhere. It leads with the address they will be sent to. Only addresses named beforehand are used. The account's owner gets a message | Yes. Someone who chooses Allow for a site they do not know has let it in |
| A copied code or pass | One use, PKCE, bound to the asker and return address. A second use ends the connection. Only hashes are stored | Yes |
| Our server made to fetch private addresses, by an assistant's own description | Only for signed-in people, with the same checks as web pages, 20 KB at most | Yes, the shared checks |
| A misled assistant, or its stolen key | The key works at one address, reads one account and can change nothing. A full key is refused there, so nobody hands one over by habit. What the assistant does with what it read is beyond Audre | Yes |
| An admin account in the wrong hands | Made only from the command line. Two-step sign-in and a browser are required. It cannot open books, change other admins or, with email set up, see password links. Every action is listed | Yes |
| Private books left in a shared browser | The service worker stores only books a person chose to keep. Signing out, or another account signing in, removes them | Yes |
| Using messages to reach the private network | Https only. The address is resolved, checked and used for the connection. Redirects are not followed and answers are not read | Yes |
| Forged or repeated messages | Signed with a secret for each address, sealed in the database. The time and number are signed too | Yes |
| A copied or replayed passkey answer | Each question works once, for five minutes, at one address, and needs a fingerprint, face or PIN. Old counts are refused | Yes |
| A passkey added by someone else | Needs the password. The owner gets a message, and a password reset removes all of them | Yes |
| A stolen key for a voice or AI service | Sealed in the database with the account's number, never returned, and sent only to the address it was entered for. Access keys cannot add or change one | Yes |
| A voice or AI service used to reach the private network | The same checks as messages, and a limit on time and size | Yes |
| Files left after deletion | Deletion list, written with the row changes. Each folder is cleared at once and again an hour later, in case stopped work was still writing | Yes |

## Known gaps

- Hosted: no outside review. The owner opened it on 2026-12-30, for 20 paying people at most, before one was done. Get one before raising that number.
- Hosted: operators can reach what is stored. It is not end-to-end encrypted.
- Hosted: without a mail service, the operator gives reset links by hand, so checking who asks is up to the operator.

- In the desktop app, files are opened in a thread with limits, not a sandbox. Elsewhere, Node's permissions hold back the process, but Node does not promise they stop code that already took it over. The hosted service adds a container.
- The desktop app seals API keys with the system key store. The server and command line keep them in a file only its owner can read.
- The MCP server gives an assistant the text of any book it asks for. On a person's own computer it is read only unless started with `--allow-changes`, and has no tool that deletes, changes settings or makes audio. Book text can still try to mislead an assistant.
- The library is not encrypted. Use disk encryption.
- Anyone who can run programs as the same user can read the library.
- A password sent over plain HTTP can be read on the network. Use TLS.
- There is no malware scan. Originals are stored and offered back unchanged.
- No outside security review has been done.
- `pnpm start` without a password can be opened by other people signed in to the same computer. The desktop app cannot.
- A saved feed on a private computer is trusted by name. If that name later leads elsewhere on the network, links under the same name follow it.
- An assistant that may fetch web pages (`--allow-web`) could be talked into putting private text in an address. That is why it is a separate choice.

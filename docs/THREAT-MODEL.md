# Threat model

Protects: private books and notes, API keys, the person's money, the computer, and other machines on its network.

| Threat | Defense | Tested |
|---|---|---|
| Archive bombs | Limits on entries, size and ratio, checked before unpacking | Yes |
| Malformed or endless files | Parsing in a worker with a 1.5 GB heap cap and a 2 minute limit | Yes |
| Scripts inside books | Books become plain text blocks. No book markup reaches the page. Strict CSP | Yes |
| Path traversal | Nothing is unpacked to disk. Files are named by hash. Web files are checked against their folder | Yes |
| Web import used to reach private networks | Every hop is resolved, checked, and connected to at the checked address. Size and time limits | Yes |
| Other websites calling the local server | Origin and Host checks, no CORS headers, JSON API | Yes |
| Network exposure by accident | Loopback by default. Will not start on a network without a 12-character password | Yes |
| Password guessing | Ten tries, then a one-minute pause for everyone | Yes |
| Stolen API key through the app | Keys are never returned, and are never sent after a redirect | Yes |
| Surprise spending | Consent, a monthly cap reserved before sending, cached replays, exports that never pay twice | Yes |
| Altered model files | Pinned revision, size and SHA-256 | Yes |
| Damaged or altered backups | Everything is checked before anything is added | Yes |
| FFmpeg misuse | Arguments passed as a list, no shell, only generated audio as input | By design |

## Known gaps

- The parsing worker shares the process. It limits memory and time but is not a security sandbox. A hosted service needs separate, locked-down containers.
- The desktop app seals API keys with the system key store. The server and command line keep them in a file only its owner can read.
- The MCP server gives an assistant the text of any book it asks for. It is read only unless started with `--allow-changes`, and has no tool that deletes, changes settings or makes audio. Book text can still try to mislead an assistant.
- The library is not encrypted. Use disk encryption.
- Anyone who can run programs as the same user can read the library.
- A password sent over plain HTTP can be read on the network. Use TLS.
- There is no malware scan. Originals are stored and offered back unchanged.
- No outside security review has been done.

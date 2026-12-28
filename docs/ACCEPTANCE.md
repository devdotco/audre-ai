# Acceptance

Results from 2026-12-28 on an Apple M4 with macOS 27.2.

## Phase 0: passed

| Gate | Evidence |
|---|---|
| Documented model and version | Pinned revision and hashes in `packages/kokoro/src/models.ts` |
| Real audio from cleared text | Public-domain passages, transcribed at 98.8% or better with two voices |
| No cloud call | Tests run with network access blocked |
| Measured | [COST-MODEL.md](COST-MODEL.md) |

## Phase 1: mostly passed

| Gate | State |
|---|---|
| No account or paid key | Passed |
| Offline after the voice download | Passed. The server ran with outbound network denied by the system |
| Restart and resume | Passed, in the browser and the packaged app |
| Export | Passed: M4B with correct chapters, −19.1 LUFS, peak −1.8 dBFS |
| Nothing skipped or repeated | Passed for the 5 minutes transcribed. Differences were spellings and homophones |
| Complete book | **Partly.** All 12 chapters of *Alice* import, and two were narrated in full. No whole book has been listened to |
| Accessibility | Automated WCAG 2.2 AA checks pass in light and dark, wide and narrow. **No screen reader test by a person** |
| Desktop app | Passed for the unsigned Apple silicon build, including quitting while speaking. One earlier run timed out. A quit bug was fixed, and it has not recurred in 3 runs |
| Docker | Passed in CI on x64: builds, starts healthy, and asks for the password. Not run on arm64, and no speech was made in it |
| Windows and Linux | Unit tests pass in CI, and browser tests pass on Linux. Desktop builds **not made** |
| Clean install on another computer | **Not done** |
| Voice quality | **No person has listened.** All checks so far were by machine |

## Website: built, not published

| Gate | State |
|---|---|
| Accessibility | Automated WCAG 2.2 AA checks pass on every page: light and dark at 1280 px, light at 360 px. No screen reader test |
| Links, titles, addresses | Every internal link and anchor resolves. Titles and descriptions are unique |
| No tracking | Tests fail if a page asks for anything from another site |
| Sample player | Plays, follows sentences, changes voice in place |
| Working reader | The app's own interface with recorded audio. Plays, moves on, changes voice, keeps notes, searches. Leaves nothing in the browser |
| Live server | Password, blocked indexing and HTTPS redirect checked on the preview server. Speed **not measured** |

## Billing: written, never connected to Stripe

17 tests run the real Stripe library against a local stand-in. **No request has been sent to Stripe,** in test or live mode.

## Developer tools

| Gate | State |
|---|---|
| API description | A test fails if an address is missing from it, or listed but not served |
| Client library | Tested against the real server |
| MCP server | Unit tests, a test as a separate program, and one session with Claude Code in read-only mode |
| Keys in the system keychain | Passed in the packaged Mac app: encrypted on disk, and still working after a restart |

## Phases 2, 3, 5 and the catalog: not started

# License audit

Checked on 2026-12-28. This is an engineering review, not legal advice.

`pnpm licenses:check` reviews every shipped package (70), fails on any license not on the list, and writes THIRD-PARTY-NOTICES.md.

| Component | License | Notes |
|---|---|---|
| Audre | AGPL-3.0-only | Copyright owner to be confirmed |
| Kokoro-82M weights and voices | Apache-2.0, from the model card | Downloaded, not included. The card lists CC BY training audio, which the notices credit |
| ONNX conversion | Apache-2.0 | Revision `1939ad2a` |
| `phonemizer` 1.2.1 | Labelled Apache-2.0 | **Contains eSpeak NG, GPL-3.0-or-later** |
| ONNX Runtime | MIT | |
| Electron | MIT | Includes Chromium notices |

## Findings

1. **eSpeak NG.** GPLv3 and AGPLv3 code may be combined under section 13 of each license. But Audre's owner cannot grant app store exceptions for eSpeak NG. That is a likely **blocker for the iOS App Store**, where store terms are widely seen as conflicting with the GPL. The way out is a phonemizer with no GPL code.
2. **FFmpeg.** The binary in the npm package `ffmpeg-static` 5.3.0 (macOS arm64) is built with `--enable-nonfree`. It **may not be redistributed**, whatever the package label says. It is a development tool here and is never shipped. Docker uses Debian's build. A desktop app that includes FFmpeg needs its own clean build.
3. **Training data.** The model card says some training audio was synthetic speech from closed commercial models. Counsel should consider that for commercial narration.

## For counsel

- AGPL-3.0-only, and the legal name that holds copyright in Audre's own code. This is separate from users' content, which Audre claims no rights in. The AGPL is granted by a copyright holder, so the code needs one
- Whether the wording on users' content and responsibility is enough
- Apple and Google store terms with AGPL and GPL code
- Whether separate billing services are independent works
- Terms, privacy and takedown policy before any hosted service
- The Audre name: no trademark search has been done

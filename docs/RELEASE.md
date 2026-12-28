# Release

1. `pnpm check` and `pnpm test:e2e`
2. `pnpm --filter @audre/desktop build`, then `node tests/desktop.mjs <executable> <model folder>`
3. Update the version, write release notes, and tag

| Build | State |
|---|---|
| macOS, Apple silicon | Built and tested, unsigned |
| Windows x64, Linux x64 | Same script. Not built or tested |
| macOS Intel | Not possible: ONNX Runtime 1.31 has no Intel Mac binary |
| Docker, x64 and arm64 | Written, not run |
| iOS, Android | Not started |

Public Mac and Windows downloads need an Apple Developer ID with notarization, and a Windows signing certificate. There is no automatic updater. It should wait for signing, because unsigned updates are not safe.

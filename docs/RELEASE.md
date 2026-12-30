# Release

1. `pnpm check` and `pnpm test:e2e`
2. `pnpm build:desktop`, then `node tests/desktop.mjs <executable> <model folder>`
3. Attach the `sbom` file that CI makes for the commit, a CycloneDX list of everything included
4. Update the version, add the changes to `apps/marketing/src/content/pages/whats-new.md` in words for listeners, mistakes included, and tag. Raise `READER_VERSION` when files are read better, so people are offered to read older books again

| Build | State |
|---|---|
| macOS, Apple silicon | Built and tested, unsigned |
| Windows x64, Linux x64 | Built and tested by CI on every change. No person has used either |
| macOS Intel | Not possible: ONNX Runtime 1.31 has no Intel Mac binary |
| Docker | Builds and starts in CI on x64 and arm64 |
| iOS, Android | Not started |

Public Mac and Windows downloads need an Apple Developer ID with notarization, and a Windows signing certificate. There is no automatic updater. It should wait for signing, because unsigned updates are not safe.

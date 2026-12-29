# Blood SMAP

[![Native macOS tests](https://github.com/y521188/blood-smap/actions/workflows/native.yml/badge.svg)](https://github.com/y521188/blood-smap/actions/workflows/native.yml) · [中文指南](README.zh-CN.md)

**Find the source files behind a change in your JavaScript or CSS bundle.** Give SMAP two build directories with source maps. It matches sources across renamed chunks and writes an offline treemap, a JSON report, or a Markdown summary for a pull request.

For example, three new chunk filenames appeared in Excalidraw's development build between 0.18.0 and 0.18.1. Comparing all 65 chunks by source revealed a net increase of **10 bytes**, split equally between two files.

![Offline treemap for Babylon.js 9.40.0 with the size change from 9.39.0](docs/treemap.png)

## Try it locally

Requires Node.js 24 or later. No runtime npm dependencies. The report UI and CLI messages are currently in Chinese.

```sh
git clone https://github.com/y521188/blood-smap.git
cd blood-smap
node smap.cjs example/current --before example/base --html review.html --markdown review.md
```

Open `review.html` in your browser. The report works offline. To run the CLI in another project, install the [versioned npm archive](https://github.com/y521188/blood-smap/raw/main/blood-smap-local-0.4.1.tgz) from this repository.

```sh
npm install --save-dev ./blood-smap-local-0.4.1.tgz
npx --no-install smap dist --before baseline --require-maps --max-growth 20480 --markdown review.md
```

The command returns 2 when raw growth exceeds the budget in bytes. Invalid inputs or missing required maps return 1. Without `--require-maps`, the report lists skipped files.

## Investigate a change

```sh
node smap.cjs dist --root . --deep --sources --gzip --brotli --zstd --html detail.html
```

- **Trace a dependency.** Use `--graph meta.json` with an esbuild metafile, Webpack stats including module reasons, or the Rollup/Vite graph emitted by [rollupGraph](graph.cjs). Add `--lock package-lock.json` to label installed versions.
- **Follow source maps.** `--deep` follows local maps inside the specified root. `--sources` embeds source text in the output. Keep those reports private when working with proprietary code.
- **Check actual use.** `--coverage chrome.json` overlays Chrome or V8 execution data. A highlighted source line can contribute bytes even if that code never ran in your recording.
- **Repeat builds.** `--cache .smap-cache.json` reuses compression sizes for identical bytes. `--jobs 1` reduces memory use. Per-source compression estimates cannot be added to predict transfer size.

## Native engine

The [Blood engine](engine) maps UTF-16 generated positions to UTF-8 byte ranges. Node handles the CLI, optional metrics, dependency graph and reports. The package includes Windows x64, Linux x64 and ARM64, and macOS 15+ Intel and Apple Silicon executables. The Apple Silicon binary is ad-hoc signed. The Mac builds are not notarized.

Use `--require-native` to fail if the expected engine is missing, `--portable` to select the Node implementation, or `SMAP_BIN` for a custom build. See [binary checksums](binaries.json) and [test runs](https://github.com/y521188/blood-smap/actions/workflows/native.yml).

### macOS checks for 0.4.1

The [macOS 15.8.3 test run](https://github.com/y521188/blood-smap/actions/runs/52473523276) installed 0.4.1 offline, verified the native binary and analyzed 65 Excalidraw 0.18.1 chunks with 395 sources. Both architectures matched the full portable output on Node 24.24.0.

| GitHub-hosted runner | Three runs in ms | Median |
| --- | --- | ---: |
| [Apple Silicon](https://github.com/y521188/blood-smap/actions/runs/52473523276/job/162337993733) | 739, 765, 493 | 739 ms |
| [Intel](https://github.com/y521188/blood-smap/actions/runs/52473523276/job/162337995480) | 742, 722, 708 | 722 ms |

The timer covers map chaining, source previews, gzip, Brotli and Zstandard without the compression cache. It includes native startup and excludes Node startup and report serialization. Hosted runner performance varies. In a [separate run](https://github.com/y521188/blood-smap/actions/runs/52473133766) the macOS 15 Intel median was 2,154 ms.

## Verify and build

```sh
npm test
node features.test.cjs
node ci.test.cjs
```

The feature tests generate the fixtures used by the CI tests. The latter mock GitHub comments. To validate the packaged CLI against a pinned public build, run the following in a fresh checkout.

```sh
npm install --prefix packed --offline --no-audit --no-fund --ignore-scripts ./blood-smap-local-0.4.1.tgz
python3 test/fetch-example.py .work/draw
node test/macos.cjs packed/node_modules/blood-smap-local .work/draw local
```

The fixture downloader checks the archive digest and extracts only JS/map pairs. It never executes the downloaded JavaScript. [The macOS workflow](.github/workflows/native.yml) also verifies the host CPU and compares the full output with portable mode.

To rebuild the macOS executables, install [Blood](https://github.com/anomalyco/blood) 0.0.25, Zig 0.15.2 and Python 3. Run these commands from the repository root.

```sh
python3 cross.py darwin-arm64 darwin-x64
python3 verify-binaries.py
node verify-platform.cjs
```

Version 0.4.0 could crash on Intel Macs at startup. The [build script](cross.py) now aligns the Blood runtime's thread-local data to 16 bytes before linking. The binary verifier checks this layout, and the platform test runs the native executable for the current host.

For Linux, use `python3 cross.py linux-x64 linux-arm64`. For a local Windows build, run `blood build smap.main -o ../smap-engine.exe` inside `engine` and point `SMAP_BIN` at that file. Run `python3 pack.py` from the repository root to verify all five binaries and rebuild the archive. [Third-party notices](notices) are included.

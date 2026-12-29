# Blood SMAP

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Benchmarks](benchmarks/README.md) · [Example report](#what-changed-between-builds) · [Mac test results](https://github.com/y521188/blood-smap/actions/runs/52473523276)

**Find the source files that made your JS or CSS bundle grow.** Compare two builds by source path, even when chunk names change. Open an offline treemap or put the size diff in a pull request. No runtime npm dependencies.

## 49–89% less time than source-map-explorer on Linux and macOS

On four [GitHub Actions runners](https://github.com/y521188/blood-smap/actions/runs/52484238742), Blood SMAP finished the same basic JSON task in less time and with less resident memory than both alternatives. The biggest time savings came from the **31.94 MB Babylon.js map**. Even on **65 Excalidraw chunks**, SMAP cut elapsed time by **49–65%** versus source-map-explorer.

[![Time and peak RSS savings vs source-map-explorer and Sonda on four runners. Select the chart for the measured values.](docs/hosted.svg)](benchmarks/README.md#basic-json)

Medians of six runs per tool, including startup and JSON output. Peak RSS was **59–75% lower than source-map-explorer** and **62–79% lower than Sonda**. Windows measured a different metric, [82% less peak committed memory](benchmarks/README.md#windows-x64) versus source-map-explorer.

[Results by platform](#benchmark-results) · [240 measurements](benchmarks/README.md#linux-and-macos) · [Reproduce the tests](benchmarks/README.md#reproduce-on-linux-or-macos)

## Quick start

Use Node.js 24 or later. Try the included builds without installing anything else.

```sh
git clone https://github.com/y521188/blood-smap.git
cd blood-smap
node smap.cjs example/current --before example/base --html review.html --markdown review.md
```

Open `review.html` in your browser or read `review.md`. The CLI messages and report UI are currently in Chinese.

### Check your own build

Download the [0.4.1 npm archive](https://github.com/y521188/blood-smap/raw/main/blood-smap-local-0.4.1.tgz) to your project. Keep two builds with source maps in `dist` and `baseline`.

```sh
npm install --save-dev ./blood-smap-local-0.4.1.tgz
npx --no-install smap dist --before baseline --require-maps --max-growth 20480 --markdown review.md
```

This example fails CI when the build grows by more than 20 KiB. Growth over budget returns 2. Invalid inputs or missing required maps return 1. Without `--require-maps`, the report lists skipped files.

## What changed between builds?

Excalidraw 0.18.1 shipped three new chunk filenames compared with 0.18.0. Across all 65 development chunks, only two source files changed size.

| Source | Change in generated JS |
| --- | ---: |
| `components/App.tsx` | +5 B |
| `components/TTDDialog/common.ts` | +5 B |
| **Net change** | **+10 B** |

For a larger change, drill into the treemap. Babylon.js grew by **34,646 bytes** from 9.39.0 to 9.40.0. Select a folder to see which files contributed to it.

![Offline treemap showing Babylon.js 9.40.0 and its size change from 9.39.0](docs/treemap.png)

## Investigate a change

```sh
node smap.cjs dist --root . --deep --sources --gzip --brotli --zstd --html detail.html
```

- **Trace a dependency.** Use `--graph meta.json` with an esbuild metafile, Webpack stats including module reasons, or the Rollup/Vite graph emitted by [rollupGraph](graph.cjs). Add `--lock package-lock.json` to label installed versions.
- **Follow source maps.** `--deep` follows local maps inside the specified root. `--sources` embeds source text in the output. Keep those reports private when working with proprietary code.
- **Check actual use.** `--coverage chrome.json` overlays Chrome or V8 execution data. A highlighted source line can contribute bytes even if that code never ran in your recording.
- **Repeat builds.** `--cache .smap-cache.json` reuses compression sizes for identical bytes. `--jobs 1` reduces memory use. Per-source compression estimates cannot be added to predict transfer size.

## Benchmark results

[Linux and macOS](https://github.com/y521188/blood-smap/actions/runs/52484238742) · Node 24.15.0 · Blood SMAP 0.4.1 · source-map-explorer 2.5.3 · Sonda 0.15.0

Each cell shows **elapsed ms / peak RSS in MiB**. The sampler includes child processes. Compare tools on the same row. All runs use the same published builds of Babylon.js 9.40.0 and Excalidraw 0.18.1.

| Input | Runner | Blood SMAP | source-map-explorer | Sonda |
| --- | --- | ---: | ---: | ---: |
| Babylon.js | Linux x64 | **167 / 92.7** | 932 / 334.2 | 3,038 / 433.8 |
|  | Linux ARM64 | **159 / 90.0** | 938 / 330.0 | 4,920 / 432.2 |
|  | macOS Intel | **522 / 98.2** | 4,827 / 376.3 | 9,004 / 437.8 |
|  | macOS ARM64 | **199 / 107.2** | 966 / 432.5 | 6,403 / 492.9 |
| Excalidraw | Linux x64 | **102 / 65.7** | 289 / 172.0 | 330 / 201.7 |
|  | Linux ARM64 | **111 / 62.1** | 291 / 188.5 | 348 / 190.2 |
|  | macOS Intel | **266 / 58.5** | 547 / 149.1 | 756 / 182.5 |
|  | macOS ARM64 | **124 / 72.3** | 243 / 177.3 | 310 / 192.1 |

### With source previews, deep lookup and gzip

Comparing the two tools with these options enabled, SMAP took **42–47% less time** and used **54–56% less peak RSS** on the 65-chunk build.

| Input | Runner | Blood SMAP | Sonda |
| --- | --- | ---: | ---: |
| Babylon.js | Linux x64 | **711 / 226.6** | 3,976 / 736.0 |
|  | Linux ARM64 | **687 / 224.4** | 5,854 / 725.5 |
|  | macOS Intel | **1,784 / 286.7** | 11,784 / 755.1 |
|  | macOS ARM64 | **659 / 342.0** | 7,832 / 844.9 |
| Excalidraw | Linux x64 | **425 / 133.0** | 781 / 292.6 |
|  | Linux ARM64 | **395 / 128.8** | 742 / 289.7 |
|  | macOS Intel | **806 / 123.3** | 1,531 / 269.5 |
|  | macOS ARM64 | **592 / 142.3** | 1,019 / 316.6 |

In basic mode, SMAP and source-map-explorer agreed on every source's byte count. Sonda attributes newlines differently and writes more mapping detail. Hosted machine load varies, especially on the Intel Mac. [How we checked the reports](benchmarks/README.md#inputs-and-correctness).

<details>
<summary>Windows x64 results · 82% less peak commit than source-map-explorer</summary>

On Windows, SMAP took 74% less time on Babylon.js and 33% less on Excalidraw than source-map-explorer. The chart measures peak committed memory across the process tree. Linux and macOS use sampled resident memory.

[![Windows x64 basic analysis](docs/benchmarks.svg)](benchmarks/README.md#windows-x64)

With source previews, deep lookup and gzip, each cell below shows **elapsed ms / peak commit in MiB**.

| Input | Blood SMAP | Sonda |
| --- | ---: | ---: |
| Babylon.js | **1,092 / 244** | 5,927 / 693 |
| Excalidraw | **810 / 139** | 1,390 / 328 |

[All 60 Windows runs](benchmarks/windows-x64.json) · [Reproduce on Windows](benchmarks/README.md#reproduce-on-windows-x64)

</details>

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

## Share your results

If SMAP helped you catch a bundle regression, [star the project](https://github.com/y521188/blood-smap). Found a build where it runs slowly or counts bytes differently? [Open an issue](https://github.com/y521188/blood-smap/issues/new) with a public sample, your command and the Node version. Keep private source maps out of public issues.

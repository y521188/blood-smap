# Blood Source Map · 0.4.1

用两份带 Source Map 的 JS / CSS 构建，查看体积变化、重复依赖和引入链。Node 24，无运行时 npm 依赖。本地试用版，未发布到 npm。包内含 Blood 源码和五个原生程序。Windows x64、Linux x64 和 ARM64、macOS 15+ 的 Apple Silicon 和 Intel 会按平台自动选择。Linux 使用静态 musl。其他架构自动走 Node 可移植实现。可设 `SMAP_BIN` 选择自行编译的兼容引擎。使用 `--portable` 强制走 Node。

## 快速试用

克隆仓库后进入项目目录。下面的演示只分析内置文件，生成一个可离线打开的 HTML 和一个适合 PR 的 Markdown。

```sh
git clone https://github.com/y521188/blood-smap.git
cd blood-smap
node smoke.cjs
node verify-platform.cjs
node smap.cjs example/current --before example/base --brotli --sources --html review.html --markdown review.md
```

也可以下载[本地 npm 包](https://github.com/y521188/blood-smap/raw/main/blood-smap-local-0.4.1.tgz)并装入项目，然后分析自己的 dist。基线目录与当前目录各自包含完整的构建文件及配套 map。

```sh
npm install --save-dev ./blood-smap-local-0.4.1.tgz
npx --no-install smap dist --before baseline --require-maps --json review.json --markdown review.md --max-growth 20480
```

- 默认按每个生成文件内的 UTF-16 列定位，按 UTF-8 字节归因。总量包括换行、未映射代码、文件中的 map 注释。目录忽略符号链接、.git 和 node_modules。没有 map 的文件记在 skipped。开启 `--require-maps` 会直接报错。
- 版本视图以解析后的来源路径跨分块对齐。目录基准不同、源文件重命名或打包器变化都会影响归因。总增量是原始字节变化，与首次访问或升级时的网络流量不同。
- 预算单位为整份构建相对基线的原始新增字节。成功退出 0，输入或执行错误退出 1。超出预算或允许跳过但存在漏测文件时返回 2 并保留报告。预算检查需要 `--before`。
- `--gzip`、`--brotli`、`--zstd` 分别启用 gzip 6、Brotli 质量 4、Zstandard 3。整包数字是各产物分别压缩后的总和。分来源单独压缩只用来排序。加总这些来源无法预测下载体积或删除模块后的节省量。
- `--coverage chrome.json` 使用 Chrome DevTools 或 V8 采样。运行覆盖率只覆盖实际采样过的代码。没有提供覆盖率时，报告不会断言代码已执行。
- `--strict` 根据可用的 sourcesContent 检查原始行列。若要核对产物与映射是否属于指定构建，可分别提供 `--manifest`、`--before-manifest`。格式为以相对文件路径为键、SHA-256 十六进制摘要为值的 JSON 对象。

## 从体积定位到源码

```sh
node smap.cjs dist --root . --deep --sources --lock package-lock.json --graph meta.json --html detail.html
```

点击树图中的文件或明细表路径，可查看该文件在各个分块的引入链、二次映射来源和映射到产物的源码行。

- `--deep` 会在指定根目录内读取本地依赖的相邻 map 或跟随内联、相对路径链接。默认根目录为输入目录，单文件则为文件所在目录。要读取项目的 node_modules，请显式设置 `--root`。两版可用 `--before-root` 分开设定。没有二级映射的输入仍按第一层归因。
- 按同一原始行上不超过当前列的最近映射点逐级解析，最多 12 层。顶层支持分段、嵌套和外部 section。深层遇到索引式 map、远程引用或明显过期的依赖会保留上层归因并计数。循环、格式错误和越界读取会中止。没有实物可比时不能证明二级映射和源文件版本一致。
- `--sources` 将 map 中的 sourcesContent **原文写入 HTML 或 JSON**，适合本地排查。默认不嵌入源码。不要公开分享含有私有源码的报告。默认原文预算 32 MiB，可用 `--source-limit` 按字节调整。没有原文的来源仍可计算大小。高亮表示该行有映射点对应非空产物区间，不能证明整行被保留或执行。
- 按 node_modules 路径识别 npm 包的多个安装位置。用 `--lock` 和 `--before-lock` 读取 npm v2/v3 锁文件，也识别常见 pnpm 路径版本。将同一来源在多个分块出现的情况分开列出。两类信号都需要人工复核，不能直接当成可删除字节。
- 引入链需额外提供打包器数据。优先匹配路径，必要时匹配至少两级且在图中唯一的路径后缀。显示一条最短可达链。别名、虚拟模块、模块合并以及错误版本的依赖图都可能影响结果。只有产物和 map 时不生成依赖链。

### 导出依赖图

- esbuild 开启 `metafile: true` 并将构建返回的 metafile 写成 JSON，或在 CLI 加 `--metafile=meta.json`。
- Webpack 从构建回调的 stats 调用 `stats.toJson({ all: false, modules: true, reasons: true, ids: true, modulesSpace: Infinity })`，将返回对象写入 JSON。需要保留 entry 信息和 reasons。
- Rollup 或 Vite 的构建配置加入下面的插件，打开 sourcemap，随后传入 `--graph dist/smap-graph.json`。引入链可包含绝对路径，分享前请检查。

```js
import { rollupGraph } from 'blood-smap-local/graph';
export default { plugins: [rollupGraph()] };
```

## GitHub Actions

在工作流中使用 Node 24 准备好两份构建，再加入下列步骤。示例固定到 0.4.1 的提交。也可以在已有脚本中运行 CLI 并将 Markdown 附加到 [GitHub 作业摘要](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)。

```yaml
- name: Check bundle growth
  uses: y521188/blood-smap@d2491e9ed569812d2f4bc758bfbd8cbbd0e786a0
  with:
    current: dist
    before: baseline
    max-growth: '20480'
```

默认只写摘要，要求所有输入产物有 map。需要同仓库 PR 评论时，显式传入 `comment: 'true'` 和 `token: ${{ github.token }}`，工作流需具备对应写权限。使用 [GitHub 评论接口](https://docs.github.com/en/rest/issues/comments#create-an-issue-comment)，每次运行新增一条，拒绝跨仓库 PR。只在信任的代码上启用写权限。本地测试使用模拟请求，没有对 GitHub 发出评论。

## 核心与平台

默认模式只请求来源字节数。压缩或覆盖率需要生成代码的区间。深层追踪与源码行展示按需解析完整 map。报告的 engine 字段标识实际使用的引擎。使用 `--require-native` 可要求必须使用原生引擎，缺少原生文件将终止。Windows 与 Linux x64 已运行验证，Linux ARM64 通过 QEMU 验证。[GitHub Actions](https://github.com/y521188/blood-smap/actions/workflows/native.yml) 在两种 Mac 上安装压缩包并强制启用原生引擎，对照 Node 版检查 65 个分块的完整结果。Apple Silicon 为 ad-hoc 签名，未公证。macOS 和 Linux 建议优先安装 .tgz 包以保留可执行权限。

0.4.1 已通过 [macOS 15.8.3 双架构测试](https://github.com/y521188/blood-smap/actions/runs/52473523276)。测试使用 Node 24.24.0，离线安装压缩包并校验原生程序。Excalidraw 0.18.1 的 65 个分块、395 个来源在两种架构上的完整输出都与可移植版一致。

| GitHub 托管机器 | 三次耗时（毫秒） | 中位数 |
| --- | --- | ---: |
| [Apple Silicon](https://github.com/y521188/blood-smap/actions/runs/52473523276/job/162337993733) | 739、765、493 | 739 毫秒 |
| [Intel](https://github.com/y521188/blood-smap/actions/runs/52473523276/job/162337995480) | 742、722、708 | 722 毫秒 |

测试关闭压缩缓存，开启深层映射、源码预览、gzip、Brotli 和 Zstandard。计时含原生进程启动，排除 Node 启动和报告序列化。[另一次测试](https://github.com/y521188/blood-smap/actions/runs/52473133766) 中，macOS 15 的 Intel 中位数为 2,154 毫秒，托管机器波动较大，不适合用这些数字比较处理器性能。

## 多分块加速

```sh
node smap.cjs dist --deep --sources --gzip --brotli --zstd --jobs 2 --cache .smap-cache.json --html review.html
```

- `--jobs` 控制同时进行的大块 gzip / Brotli 任务，允许 1–8，默认最多 2 个。设置 1 使用同步压缩。Zstandard 始终按单次压缩计量。小任务直接同步执行，避免在主线程和压缩线程之间来回切换。旧版本只压缩整包，差异视图需要的来源原始字节仍逐个计算。
- `--cache` 可选。指定一个专用的 JSON 文件，首轮建立缓存，之后根据输入字节摘要、压缩算法、参数和运行时版本匹配。只存压缩大小，源文件、映射和覆盖率仍会重新读取。文件会被替换，请仅使用本地可信缓存。连续对比中同一次命令也会复用相同内容的整包压缩结果。不要让多个并发任务写同一路径。
- `node verify-platform.cjs` 检查原生选择、Unicode 文件名、JS 和 CSS、不同并发数的缓存一致性，并与可移植版逐项对比。macOS 如下载的归档被系统拦截，请先核验来源及本地策略。

## 自行构建 macOS 版本

0.4.0 在 Intel Mac 上会因线程局部数据未对齐而崩溃。请在仓库根目录使用下方脚本构建，脚本在链接前将 Blood 运行时的线程数据对齐到 16 字节。需要 Blood 0.0.25、Zig 0.15.2 和 Python 3。

```sh
python3 cross.py darwin-arm64 darwin-x64
python3 verify-binaries.py
node verify-platform.cjs
```

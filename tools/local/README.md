# tools/local：本机的构建、端到端、截图与门禁

跑浏览器测试、截视觉验证的图、跑全量门禁、引用本机帧率之前，读这一份。
仓库根的 `CLAUDE.md` 只留了最常用的几条命令。

## 常用命令

```
npm run dev            # vite dev server :5173（HMR）
npm run build:e2e      # → dist/（带测试钩子，--mode e2e），preview 与 Playwright 唯一服务的目录
npm run preview -- --host 0.0.0.0        # 局域网内其它设备访问（Playwright 也用这个监听地址）
npm run check          # 检查链，组成见 package.json 的 check 脚本
npm run test:smoke     # = npm run build:e2e && playwright test（唯一会先重建的脚本）
node tools/local/e2e.mjs gate 42040 --gpu --trace off <spec…>   # 全量门禁（leader；分段跑，见下）

npx playwright test tests/smoke.spec.ts --reporter=line   # 单文件
npx playwright test tests/smoke.spec.ts:23                # 单条：file:line
node tools/check-style-blocks.mjs src/App.svelte          # 传真实路径；不传则全扫 src/**
```

- **实现 agent 跑自己票的 spec 用 `node tools/local/e2e.mjs <槽位> <端口> [--gpu] tests/<spec>`**（2026-10-12 起）：构建进 `.tmp/<槽位>-dist`，按 `playwright.isolated.config.ts` 在自己的端口跑，不碰 `dist/`
  与 4173。`<槽位>` 用票号，`<端口>` 取 `42000-42999`（被占用会拒绝，不会去结束占用它的进程）。只改了测试时加
  `--no-build`。**只跑自己的 spec，全量仍由 leader 跑**；leader 的全量门禁沿用 2026-10-07 基线的口径：
  `node tools/local/e2e.mjs gate <端口> --gpu --trace off`。
  - **失败现场**（`error-context.md`、截图）写进 `.tmp/<槽位>-results/`，下一次同槽位开跑时清空，要留证据先拷走。
    2026-10-13 以前所有槽位共用 `test-results/`，一次补跑就清掉了别的槽位的失败现场。
  - **临时文件不出工作区**（2026-10-17）：`e2e.mjs`、`shot.mjs` 会把子进程的 `TEMP`、`TMP`、`TMPDIR` 指进 `.tmp/<槽位>-tmp`。
    - 不经这两个工具、直接跑 node 或 npm 的命令（单测、`npm run check`、自己起浏览器的一次性脚本），要在同一条命令的开头先把这三个变量指进 `.tmp/<槽位>-tmp`。
    - 仓库根的 `.npmrc` 让 npm 不写 debug 日志（`logs-max=0`）。其中 `logs-dir` 那一行不能删：npm 即使不写日志也会清理 `logs-dir`，删掉这一行就会删掉工作区外已有的日志。
    - 系统临时目录里已有的 `playwright_chromiumdev_profile-*` 是修复之前留下的。不删、不动。
  - **逐次读 annotations**（`--reporter=line` 不打印它们）：加 `--reporter=line,json`，并设环境变量
    `PLAYWRIGHT_JSON_OUTPUT_NAME=<文件>`，JSON 的 `suites[].specs[].tests[].results[].annotations` 每次运行一份。
    `--repeat-each N` 时要证明「每次都是某个值」就这样直接读，不要从断言通过去反推（19g 用它读到 ×5 每次的发光偏移）。
  - **整次运行默认 110 分钟封顶**（`playwright.isolated.config.ts` 的 `globalTimeout`），到点由 Playwright 自己收尾。
    harness 掐断时只结束外层 shell，Windows 上浏览器与 preview 会留成孤儿、继续占着端口（2026-10-13 一次 18 个进程）。
    ⇒ **前台调用加 `--global-timeout <毫秒>`，取值低于那次 Bash 的超时**；可能超过 9 分钟的跑法改用后台任务，
    在前台用有界轮询看日志（不结束回合去等通知）。
  - **后台任务同样要显式给 `timeout`**：它的默认上限是 30 分钟，最大 2 小时（7200000 毫秒）。门禁一段要跑 40–50 分钟，
    所以起后台任务时写 `timeout: 7200000`，`--global-timeout` 取得比它低。
    - 2026-10-23 有一次没给，A 段在 30 分钟处被 harness 报「已停止」，但整棵进程树其实都还在，测试照样全部跑完。
      跑完之后 Playwright 卡在停 webServer 这一步：日志停在最后一条用例，没有汇总，也没有 JSON，CPU 不再增长。
    - 补救步骤：
      1. 用端口找监听进程（`netstat -ano`）；
      2. 沿父进程链核对起始时刻，要等于日志头里的 `start=`，确认是自己那棵树。只投影 PID、父 PID、名字、时刻，不读命令行；
      3. 只结束 webServer 那一枝：`taskkill /PID <它的 cmd> /T /F`。

      结束之后 Playwright 照常写完汇总与 JSON，外层脚本的收尾（`exit.txt`、拷现场）也跑完了。
  - **全量门禁分 A / B 两段串行**，每段都要在 2 小时内跑完。各段的口径、结果与定性见 [`.scratch/rebuild/audits/2026-10-13-local-gate-baseline.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/audits/2026-10-13-local-gate-baseline.md)。
  - **浏览器锁**（2026-11-10）：`e2e.mjs`、`shot.mjs` 构建完、起浏览器之前拿一把锁（`<git 公共目录>/ow-browser.lock`，所有 worktree 共用）。拿不到时立即退出，退出码 75，消息里写着占用的槽位和你前面还排着谁；45 秒后重跑，源码自上次构建没改就加 `--no-build`，不要自己写循环排队。排队按首次尝试的先后（`ow-browser-queue/`），10 分钟没再来的登记作废；持锁的 PID 已不在时下一次运行自动接管。构建不占锁，可以并行。
  - **在 worktree 里同样可用**（2026-10-20）：`.claude/worktrees/<名>/` 下照常跑；`tools/local/` 和 `vite.config.ts` 按 Node 的查找顺序逐级向上找 node_modules，worktree 没有自己的 node_modules 时用主仓的那份。
- **发布构建（issue #4）**：`node tools/local/e2e.mjs <槽位> <端口> --release <spec…>` 用默认模式构建（`vite build`，测试钩子整段剥掉）。
  `tests/release-no-hooks.spec.ts` 只在这个模式下真跑，别的构建里直接跳过；其它 spec 照常跑。Pages 段读 `dist-pages/`，先 `npm run build:pages`。
  `--no-build` 只复用同为发布构建的产物（来源记录里有 `mode`）。
- **视觉验证循环的截图用 `node tools/local/shot.mjs <槽位> <端口> <脚本.tmp.mjs> [--gpu]`**：截图脚本读
  `OW_BASE_URL`、把 PNG 写进 `OW_SHOT_DIR`（每次运行一个新的 `.tmp/<槽位>-shots/<时间戳>/`），preview 按 PID 收掉。`--gpu` 时与 e2e.mjs 一样，拿锁后探测一次独显 LUID，经 `OW_GPU_ADAPTER_LUID` 交给截图脚本（210）。
- **`npx playwright test` 不重建**，且 `reuseExistingServer` 复用的是 4173 **端口**而非监听地址——
  裸跑既可能测的是过期 `dist/`，也可能顶掉正在验收的实例。除非确知 `dist/` 是新的，
  一律以 `npm run build:e2e &&` 开头。
- `playwright.config.ts` 的 **`workers: 1` 与 `--host 0.0.0.0` 不得改**：前者因为 timing 敏感用例
  在多个 headless Chromium 抢 CPU 时会假失败；后者因为默认只绑 `::1`，每跑一次测试就会把局域网
  验收实例挤下线。`vite.config.ts` 的 `preview.allowedHosts` 是这条路径的另一半。
- `npm run check` **覆盖** `tests/`（`tsc -p tsconfig.tests.json`，2026-10-13 起；spec 运行时仍由 Playwright 内置转译）与 `src/**/*.mts`（全部单测、它们 import 的模块与两份非测试 `.mts`，`tsc -p tsconfig.unit.json`，2026-10-18 起；`node --test` 只做类型擦除，不查类型）；`tools/` 里只有 `tools/local/gpu-adapter.test.mjs` 进了 check（`test:tools`，2026-11-18 起）。**其余 `tools/` 与 `playwright.config.ts` 不覆盖**。
- `check-style-blocks.mjs` 排在 `check` 链首是刻意的：`.svelte` 的 `<style>` 里一处失衡的块注释
  会让组件编译失败 → Vite 注入全屏错误遮罩 → 吞掉全站指针事件 → **任何地方**的 Playwright
  点击/截图都超时，而报错指向完全无关的位置。`svelte-check` 抓不到它。此事已被误诊两次。
  截图脚本里同理**不要 `force: true`**：被拦截的点击正是在报告有东西挡着。
- GPU 启动参数的唯一出处是 `tools/local/chromium-gpu-args.mjs`（按平台分支）；`playwright.isolated.config.ts`
  在 `OW_E2E_GPU=1` 时 import 它。

## 首次运行向导（41）与存量 e2e

产品里设置 `showFirstRunSetup` 缺省为真（官方 `OsuConfigManager.cs:170`），空存储的浏览器在 Intro 之后会在主菜单上弹出向导，向导盖住主菜单、挡住后面的点击。
存量 spec 都从空存储开始，所以靠**测试环境的存储**绕开，产品代码里没有为测试开的分支：

- `playwright.config.ts` 与 `playwright.isolated.config.ts` 的 `use.storageState` 预置一条 IndexedDB 记录——设置库（库 `settings`、store `kv`）里 `showFirstRunSetup = false`，
  即玩家走完向导之后浏览器里的真实状态。内容由 `tests/helpers/firstRunStorage41.ts` 的 `firstRunDismissedStorage(origin)` 生成（键名取 `SETTINGS_SCHEMA`，不手写）；
  isolated 配置的 origin 跟着端口走。
- **新访客**（41 号 spec 自己）用 `test.use({ storageState: FIRST_VISIT_STORAGE })` 覆盖成空存储，走真实入口。
- **持久化上下文**（`tests/helpers/persistentPage.ts` 的 `withPersistentPage`，`launchPersistentContext`）不继承 `use.storageState`，helper 启动后用 `context.setStorageState` 写同一份内容；
  站点存储被拒的 profile（`siteStorageDenied`）里写不进去，传 `seedFirstRunDismissed: false`（只有 `10b-storage-failure` 的 E-D1 用）。
- 自己用 `browser.newContext({…})` 建的上下文会继承默认的 `use.storageState`，不用另外处理；若新 spec 显式传了自己的 `storageState`，要把预置的那条一并带上。
- 想在某条 spec 里看向导：用 `FIRST_VISIT_STORAGE`，或在页面里读 / 写 `showFirstRunSetup` 键（键名 `SETTINGS_SCHEMA.showFirstRunSetup.key`）。

## 本机 GPU 与帧率

本机有可用 GPU（NVIDIA RTX 4060 Laptop，8188 MiB；另有 Intel UHD iGPU）。**headless Chromium 默认会落到
SwiftShader 软件渲染**。`--gpu`（= `OW_E2E_GPU=1`）注入的参数让它在独显上硬件渲染，2026-10-12 实测 Playwright 里读到
`ANGLE (NVIDIA, NVIDIA GeForce RTX 4060 Laptop GPU …, D3D11)`：
`--use-angle=d3d11` 只能拿到默认适配器（核显 Intel UHD），`--force_high_performance_gpu` 在 headless 下不起作用，
真正起作用的是 `--use-adapter-luid=<高位>,<低位>`（十进制）。LUID 每次开机都可能变，由 `tools/local/gpu-adapter.mjs`
读 `chrome://gpu` 现场探测、按开机时刻缓存在 `.tmp/local-gpu-adapter.json`。
**不得给 `app.init()` 加 `powerPreference: 'high-performance'`**（历史回退两次）。

- **本机可信**：DOM 结构与交互是否正确、静态版面与配色、任何由时钟驱动的**时序计算结果**、帧率与限帧的计算逻辑。
- **本机 `--gpu` 下 rAF 只有约 32 fps**（2026-10-13 leader 实测，证据 [`.scratch/rebuild/lane-reports-2026-10-01/24g-evidence/leader-raf-probe.txt`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/lane-reports-2026-10-01/24g-evidence/leader-raf-probe.txt)）：
  `channel: 'chromium'` + 硬件渲染时 p50 31.3 ms，有头无头、核显独显都一样；默认的 headless-shell + SwiftShader 是 16.7 ms；
  加 `--disable-gpu-vsync --disable-frame-rate-limit` 回到 17.6 ms ⇒ vsync 源约 32 Hz。
  - **32 Hz 是远程桌面会话的属性，不是这台机器的**（2026-10-18 leader 读数）：
    `Win32_VideoController` 里绑在这个会话上的 Microsoft Remote Display Adapter 报 32 Hz，1000/32 = 31.25 ms；两块物理面板是 165 Hz。
    02g 第二阶段（2026-10-19）读了 `chrome://gpu`：有头时显示器列表里是这块 RDP 远程显示器、32 Hz，与 rAF 31.2 ms 吻合；
    无头时的列表是合成的 800×600 / 60 Hz，rAF 照样 31.2 ms，所以那份列表不是 vsync 源。控制台会话下的读数按 02g 裁定不做。
  - **不固定 vsync 源**（02g 裁定）。按帧计时的阈值从本次运行实测的帧间隔推出，16.7 ms 与 31.3 ms 都不要写死。
- **引用本机帧率/延迟数字时**：写明渲染后端（D3D11 硬件 / SwiftShader 软件）。软件渲染下的数字只证明机制存在。
- **量长帧先分冷暖**（142，2026-11-17）：`--repeat-each` 每轮是新 worker、新浏览器，读到的都是「这个浏览器第一次」，长帧里常常大半是首次用到的 GPU 着色器程序编译（trace 里的 `shader_compile` / `GpuPersistentCache::StoreImpl`），不是光栅或布局。比较改前改后时，冷启动（新浏览器第一遍）和暖读数（同一浏览器先走一遍再量）各记一档；证据与做法见 `close-2026-11-14/c-raster.md`。
- **量长帧要关 tracing**（261，2026-11-19）：Playwright 的 trace 打开时，每个动作都会给整页拍一次快照排版，本机耗时 56–69 ms，会混进长帧读数。复查 D 的 D-N2 就是这样误判的。量长帧的 spec 加 `test.use({ trace: 'off' })`，或命令行带 `--trace off`。证据见 `close-2026-11-14/c-sslayout.md`。
- **e2e 测到的是首访成本**（260，2026-11-19）：e2e 的浏览器是无痕的，GPU 程序缓存不落盘，所以每轮读到的都是「这个浏览器第一次」。玩家的普通浏览器第二次打开时，程序会从磁盘缓存取。要比较第二次访问，用持久 profile 取成对读数，见 `close-2026-11-14/c-boot.md`。
  - **持久 profile 里数真编译要看 `cache_miss`，不看 `shader_compile`**：命中磁盘缓存的程序同样发 `shader_compile`，每个只要 0.4–3 ms；未命中的 10 ms 以上，同一时段有 `cache_miss`。
  - **选歌页的两处首次长帧属于这一类**（270 / 288，2026-11-22，远端 RTX 4090 D，证据 `close-2026-11-14/c-perf270.md`）：
    - 暂停「退出」回选歌页（270）：
      - 新浏览器第一次：点「退出」后 1.5 s 内新编 8–12 个程序，合计约 0.4–0.6 s，有两帧长帧，各 0.16–0.43 s。
      - 同一浏览器再走一遍：新编 0–2 个。
      - 同一持久 profile 的第二、三次会话：磁盘缓存未命中 0–2 个，但露面仍有一帧 70–167 ms。这一帧里没有编译，舞台不跟工具栏时降到 50–67 ms（131 的舞台重排）。
    - 按住 ← 的轮播滚动（288）：
      - 新浏览器第一下：按下后 0.8 s 内新编 6–9 个程序；按下后约 0.2 s 的那一帧 183–260 ms，其中 3–5 次编译占 135–202 ms。
      - 同一浏览器再按（同页或新页）：新编 0–2 个，没有超过 72 ms 的帧。
      - 持久 profile：第二次会话未命中 1–3 个（3 次里 1 次有一帧 109 ms），第三次 0–1 个。
    - 两处的编译都只付一次（每个浏览器 profile 一次），没改产品。量这两处的长帧、比较改前改后，按上面「量长帧先分冷暖」各记一档。
- **不得把用户可见的 bug 归因于 GPU / 渲染引擎**。

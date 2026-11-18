# UI/UX 模块级复查 F：横向流畅度与屏幕过渡时序（2026-11-19，复查提交 2c308a56）

结论先说：8 条原发现里 3 条已修（F-02、F-07、F-08），4 条部分（F-01、F-03、F-04、F-05），1 条未修（F-06），没有裁定保留的。
坏消息有两条。第一，F-01 的大难度冻结没有消失，只是换了地方：解析挪进 Worker 之后，解析结果在主线程上结构化克隆回来，再整份克隆一遍发给星级 Worker。本机 Ice - iL 点一下集合，仍然冻住 1.7 s（见 N-1）。第二，冷启动后主菜单出现约 150 ms，本机会卡 0.4 s：主菜单第一次判拍读振幅时，才在主线程上 `new AudioContext()`（见 N-2）。这一条基线就有，上次审计没覆盖到。

## 方法

- 被测：集成分支 `2c308a56`（下称「改后」）；对照：2026-11-16 审计的被测提交 `3092b00f`（下称「基线」）。两边加同一份一次性 spec，放在临时分支（改后 `b8340c34` / `df9ff1c0` / `959bfb8d`，基线 `a3cdce34` / `ce7cab22`），不并入，复查完已删。spec 原文在 `<repo>/.tmp/recheck-2026-11-19/F/method/`。
- 远端（4090 Linux，60 Hz）：改后与基线同一时段成对跑，标签 `recheck-F-1`（改后）/ `recheck-F-2`（基线）各 ×3；冷暖分档 `recheck-F-7`（改后）/ `recheck-F-8`（基线）各 ×3；存量 spec `recheck-F-3`（改后，121:158、124、140、139、129、204，19 过 1 跳过，跳过的是 204 暂停用例的 fixme）；截图 `recheck-F-4`（改后，DPR 2）。
- 本机（4060 Laptop，D3D11，RDP 会话）：沿用原审计的 unlimited 口径（`--disable-gpu-vsync --disable-frame-rate-limit`，帧间隔约等于每帧成本），改后与基线各一遍；另加 test_map 里的真实谱面（Mothtek、UNDEAD CORPORATION、Ice - iL）。冷启动主菜单另录了一次 CDP CPU 采样（0.5 ms 间隔）。
- 读数：页内 rAF 帧间隔，long-animation-frame（脚本归因、blocking、renderStart），longtask，CDP `Performance.getMetrics`。LoAF 的 `sourceCharPosition` 用同一提交带 sourcemap 的构建映射回源码（产物文件名的哈希与远端、本机运行时一致：改后 `index-BlWpBTAj.js`，基线 `index-Blio1Dfc.js`）。
- 冷 / 暖：远端 `--repeat-each` 每轮都是新浏览器。下文「冷」指这个浏览器第一次走这条路径，「暖」指同一页里第二次（按 `tools/local/README.md`「量长帧先分冷暖」与 142 的口径）。

证据根目录 `<repo>/.tmp/recheck-2026-11-19/F/`：`remote/<标签>-art/`（远端采样 JSON 与截图）、`local-head/`、`local-base/`（本机采样）、`analysis/`（汇总表、LoAF 位置映射、CPU 采样归因、冷暖对照）。

## 1. 复核表

| 编号 | 标题 | 状态 | 证据 | 说明 |
|---|---|---|---|---|
| F-01 | 选中谱面集时主线程同步解压、解析整份归档 | 部分 | `analysis/local-head-summary.txt`、`local-base-summary.txt`（L1a/L1b）；`analysis/remote-head-summary.txt`、`remote-base-summary.txt`（S6a/S6b）；`analysis/loaf-positions-head.txt` | 常见谱面已修：本机切到 Mothtek 等集合，脚本任务不超过 93 ms，`osz.ts` 的整份解压不再出现（基线 122–151 ms）。含大难度的集合没修：本机点 Ice - iL，基线 2321 ms，改后 1716 ms（另有一段 1398 ms）；远端合成重集（20 万行 mania），基线 571–871 ms，改后 383–765 ms 与 337–379 ms。成本从解析换到了主线程上的结构化克隆，见 N-1 |
| F-02 | 选歌页开关设置时整页每帧重算样式并重排 | 已修 | `remote/recheck-F-1-art/recheckF/S4-select-settings-*.json`（cdp 字段）；`remote/recheck-F-4-art/recheckF-shots/P1-open-samples.json`、`P1-select-settings-open.png` | 打开后 1.5 s 内的样式重算：远端基线 462–475 ms，改后 109–111 ms（同长空闲窗 88–96 ms）；本机基线 663 ms，改后 204 ms（空闲 175 ms）。推屏期间最长帧：远端基线 150–167 ms，改后 33–67 ms。推屏只改 `translateX`（终值 26.7 px = 28.5·s1），`.screen-stage` 宽度恒为 1280，没有横向滚动。截图看过，版式与关着时相同，只是整体右移 |
| F-03 | 每次打开设置，抽屉要等整份 DOM 挂完才开始滑入 | 部分 | `remote/recheck-F-{1,2}-art/recheckF/S3-*.json`（posChanges）；`analysis/warm-cold-paired.txt`（W3） | 起步推迟已修：远端抽屉第一次移动，基线在点击后 207–222 ms，改后 33–38 ms（第 2 帧）；点击任务的脚本，基线 153–176 ms（强制样式布局 84–94 ms），改后没有 ≥ 50 ms 的脚本。剩下的问题：新文档第一次打开，滑到约 1/3 时还有一帧 117–150 ms（blocking 0，在等渲染），抽屉一下从 −297 跳到 −87 px。同一页回过主菜单再开，冷档 67–83 ms，暖档 33 ms（基线冷 150–167 ms、暖 67–83 ms）。230 裁定「首次光栅与 GPU 任务约 40–60 ms 不做」，实测比裁定时的读数大 |
| F-04 | 进入选歌页时整页一次性同步构建 | 部分 | `analysis/remote-*-summary.txt`（S5、S8）；`analysis/warm-cold-paired.txt`（W1、W2）；`local-*-summary.txt`（S5、S8） | 暖档已修：主菜单→选歌，远端改后 33–50 ms；暂停「退出」后第一帧 +2–3 ms（基线 +7 ms），暖档最长帧 66.7 ms（基线 83–167 ms）。没修的两处。（1）新文档第一次进选歌页，`IDBRequest.onsuccess` 里还有一段 36–65 ms 的脚本，其中强制样式布局 26–40 ms（远端与本机都有，基线没有这一段）。（2）冷档 GPU 等待：主菜单→选歌 250–383 ms，基线 133–227 ms，属 142 裁定接受的冷档首编；暂停「退出」见 N-3 |
| F-05 | 过渡屏上 logo 节拍与加载动画停顿 | 部分 | `analysis/remote-*-summary.txt`（S7）；`remote/recheck-F-3-art/E-loader.json`、`A-compositor-slide.json` | 远端最长帧，基线 300–700 ms（Pixi `import.then` 270–831 ms），改后 200–217 ms；过渡屏期间仍有一串 96–239 ms 的长任务（`PlayerLoader.svelte:394` 的帧回调 147–189 ms、Pixi 初始化 108–135 ms、若干 setTimeout 96–151 ms）。左列卡片与右栏已改成合成器动画（140 A 远端过），主线程卡住时照样滑；logo 节拍和加载圈仍会停。剩余部分已开 247（ready-for-agent） |
| F-06 | DPR 1.5 下指针移上轮播并滚轮时起手冻住 | 未修 | `analysis/local-head-summary.txt`、`local-base-summary.txt`（L2-real-wheel-dpr1.5）；远端 S9 | 本机真实谱面库、DPR 1.5：基线 242–262 ms，改后 153–248 ms（LoAF 没有脚本，在等渲染）；DPR 1 最长 34 ms。远端合成库两边都没复现（≤ 50 ms），与 124、140 的结论一样。124、140 都没改这一条 |
| F-07 | 结算页按 Esc 没有反应 | 已修 | `remote/recheck-F-3-art/121-f08-results-exit.json`；`tests/121-ux-play-around.spec.ts:158` 远端过 | 按 Esc，结算页立即进入退场（testid 换成 `results-leaving`），151 ms 后卸载，落在选歌页（侧键「后退」属 C-01，本次没跑） |
| F-08 | 结算页退场硬切，没有 100 ms 淡出 | 已修 | `remote/recheck-F-3-art/121-f08-results-exit.json`；`remote/recheck-F-4-art/recheckF-shots/P2-results-exit-50ms.png`、`P2-results-exit-anims.json` | 淡出动画时长 100 ms、线性，起步在按键前 1.9 ms（取的是上一帧的时钟，与官方 `Transformable` 一致），逐帧不透明度与 1 − t/100 的误差为 0，151 ms 卸载。50 ms 处定格的截图看过：结算页半透明 |

## 2. 新发现

### N-1（高 · animation-smoothness · 已证实）含大难度的谱面集，Worker 的解析结果在主线程上整份克隆回来，再整份克隆给星级 Worker：Ice - iL 仍冻住 1.4–1.7 s（F-01 换了个地方）

- **位置**：
  - `src/beatmap/oszOffThread.ts:52-58`：`worker.onmessage` 里 `decode(result)`，整份 `Beatmap` 在主线程上反序列化。
  - `src/screens/songSelectRawBeatmap.ts:64-75`：为了算星级，把解析好的整份 `Beatmap` 取回主线程，还会缓存。
  - `src/screens/songSelectStarRating.ts:320-334`：在 setTimeout 里调 `calculate`。
  - `src/difficulty/workerClient.ts:131,164`：`postMessage` 发整份谱面和控制点快照，主线程上同步结构化克隆。
  - 星级跟随方给每个可见难度行都发请求，所以只选集合里的小难度也会触发。
- **官方**：`BeatmapDifficultyCache.cs:39`：`ThreadedTaskScheduler(1, …)`；`:187-200`：`Task.Factory.StartNew(() => ruleset.CreateDifficultyCalculator(beatmap).CalculateTimed(…))`，取谱面与计算都在后台线程，Update/Draw 线程不碰谱面对象。`WorkingBeatmap.cs:228-253` 只在后台线程解析被选中的那一份。
- **实测**：
  - 本机，真实谱面：点 Ice - iL 的集合，一个 1716 ms 的任务（LoAF 归因 `TimerHandler:setTimeout` → `songSelectStarRating.ts:320`，没有强制布局）；按 → 切到它时另有一个 1398 ms 的长任务。基线同一操作 2321 ms（`osz.ts:32` 的 rAF 续体）。
  - 远端，合成重集（同 124 A 的夹具，20 万行 mania，×3）：按 → 切到重集，`Worker.onmessage`（`oszOffThread.ts:58`）383 / 765 ms（2/3 次）；点重集面板，`songSelectStarRating.ts:320` 337–379 ms（3/3）。基线是 571–871 ms 与 349–363 ms。
  - 124 的 A 用例只点 Tiny 行，扁平模式下 Huge 行不在可见范围、不发星级请求，所以测不到这一段。
- **复现**：本机 `--gpu`，导入 test_map 的 2383542 Ice - iL，在选歌页点它的集合面板（选中哪个难度都一样），画面冻住约 1.7 s。合成复现：`<repo>/.tmp/recheck-2026-11-19/F/method/recheckF-audit.spec.ts.txt` 的 S6。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/F/local-head/unl/L1b-real-ice-small-diff-0.json`；`<repo>/.tmp/recheck-2026-11-19/F/local-head/unl/L1a-real-next-set-0.json`；`<repo>/.tmp/recheck-2026-11-19/F/local-base/unl/L1b-real-ice-small-diff-0.json`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-1-art/recheckF/S6a-select-next-set-{0,1}.json`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-1-art/recheckF/S6b-select-heavy-tiny-*.json`；`<repo>/.tmp/recheck-2026-11-19/F/analysis/loaf-positions-head.txt`
- **建议的修法方向**：让星级 Worker 直接从归档字节（或 oszWorker 的同一份解析）算星级，主线程只收一个数。主线程上不再持有大难度的 `Beatmap`。

### N-2（中 · animation-smoothness · 已证实）冷启动后主菜单出现约 150 ms 卡 0.4 s：第一次判拍读侧翼振幅时，才在主线程上 `new AudioContext()`

- **位置**：`src/screens/menu/MainMenu.svelte:592` 的 `kiaiTick`（rAF）→ `:444` `readLeftAmplitude` → `src/shell/jukebox.ts:631` `getLeftAnalyser` → `:611` `#ensureStereoAnalysers` → `src/audio/AudioManager.ts:140` `get context` → `:262` `new AudioContext()`。
- **官方**：osu-framework `Audio/AudioManager.cs:182-199,333`：音频设备在游戏启动时由音频线程（`AudioThread` 的 scheduler）初始化，主菜单判拍时不初始化设备，也不在 Update/Draw 线程上初始化。
- **实测**：
  - 本机改后：主菜单出现后约 150 ms，一个 396–447 ms 的 LoAF，blocking 367–381 ms。CPU 采样里这一帧 452 个样本中 415 个落在 `AudioManager.ts:262`，调用链如上（`analysis/N2-boot-menu-cpu-profile.txt`）。
  - 本机基线：同一时刻 392 ms，LoAF 记在 `SharedLogo.svelte:168` 的帧回调上，同类，没单独采样。
  - 远端 Linux：同一处只有 63 ms，那边创建 AudioContext 便宜。
  - 原审计说「Intro→主菜单没有长任务」，量的是到主菜单出现为止，这一帧落在之后，所以没覆盖到。
- **复现**：本机 `--gpu`，新上下文（空存储）打开站点，不点任何东西，等片头放完。主菜单出现后约 0.15 s，logo、背景、频谱环一起停住约 0.4 s。Performance 面板可见 `new AudioContext` 自耗时约 400 ms。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/F/analysis/N2-boot-menu-cpu-profile.txt`；`<repo>/.tmp/recheck-2026-11-19/F/local-head/prof/T1-profile.json`；`<repo>/.tmp/recheck-2026-11-19/F/local-head/unl/S1-boot-intro-menu-0.json`；`<repo>/.tmp/recheck-2026-11-19/F/local-base/unl/S1-boot-intro-menu-0.json`

### N-3（低 · animation-smoothness · 已证实，冷档）浏览器里第一次从暂停「退出」回选歌，连续两帧各等渲染 226–364 ms 与 258–307 ms；基线冷档只有 83–117 ms

- **位置**：暂停菜单「退出」→ 选歌页露面（129 / 177 / 204 的挂起与露面路径，`src/App.svelte` 屏幕栈、选歌页挂起样式）。两帧的 LoAF 都没有脚本（blocking 0），renderStart 在帧末，即主线程空闲、在等 GPU。
- **官方**：`Screens/Select/SongSelect.cs:671-676` `OnResuming` 只做 `this.FadeIn(fade_duration, Easing.OutQuint)`，选歌页在屏幕栈里一直保持加载状态；GL 绘制没有分块光栅这笔成本，回来时不停帧。
- **实测**（远端，同一时段成对，×3）：
  - 改后冷档：最长 267 / 383 / 400 ms，两段 LoAF 226–364 ms（点击后约 +175 ms）与 258–307 ms（约 +540 ms）。暖档 66.6–66.7 ms，比基线暖档的 83–167 ms 好。
  - 基线：冷档 83–117 ms。
  - 远端 S8 也有：改后 181–233 ms，基线 67 ms。
  - 本机：改后 53 ms，基线 45 ms，本机不明显。
  - 204 票面记的已知偏离是暖档约 50 ms 级；142 裁定接受的冷档首编只点名了主菜单展开、进选歌页、确认框三处，这一处不在其中。
- **复现**：远端新浏览器，导入一份谱面，开始游玩，Esc 暂停，点「退出」。同一页再做一遍，就是暖档。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/F/analysis/warm-cold-paired.txt`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-7-art/recheckF-warm/W1-pause-quit-*.json`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-8-art/recheckF-warm/W1-pause-quit-*.json`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-4-art/recheckF-shots/P3-pause-quit-150ms.png`
- **定级理由**：只在这个浏览器第一次出现，真实浏览器有着色器磁盘缓存，可能只在第一次使用时付这笔成本；但量级是基线冷档的 3 倍，要不要并进 142 的口径请 leader 定。

### N-4（低 · animation-smoothness · 存疑）远端冷浏览器：主菜单出现后约 150 ms，有一帧等渲染 0.85–1.0 s；基线同样有

- **位置**：片头 → 主菜单交接之后的第一批帧。LoAF 917–1014 ms，blocking 0，renderStart 909–943 ms，没有脚本归因。前面是 81–89 ms 与 70 ms 两个长任务（Intro 帧回调、MainMenu 帧回调）。
- **官方**：`MainMenu.cs:278-296` `LogoArriving`：logo 淡入 100 ms，菜单 `FadeIn(FADE_IN_DURATION)`；官方没有这一帧的停顿。
- **实测**：远端改后 917 / 1014 / 951 ms，基线 851 / 874 / 979 ms（×3，每次新浏览器）。本机没有这一段（本机的对应位置是 N-2 的 0.4 s 脚本）。没录 GPU 进程 trace，不知道等的是着色器首编还是光栅。
- **复现**：远端新浏览器打开站点，等片头放完，看主菜单出现后第一秒。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-1-art/recheckF/S1-boot-intro-menu-*.json`；`<repo>/.tmp/recheck-2026-11-19/F/remote/recheck-F-2-art/recheckF/S1-boot-intro-menu-*.json`
- **定级理由**：只在新 profile 的冷浏览器上量到，与 N-2 是否同源没拆开，所以记「存疑」。要确认得用 231 的 GPU 进程读法（`close-2026-11-14/c-logotrace/tools/`）录一次。

## 3. 覆盖面与没查的部分

**查了的**（远端改后与基线成对各 ×3，本机改后与基线各一遍；场景编号对应 `method/recheckF-audit.spec.ts.txt`）：
- 冷启动片头→主菜单与之后 6 s（S1）；
- 主菜单展开 / 收起（S2）；
- 主菜单设置开关两次（S3）；
- 选歌页设置开关两次，带 CDP 样式布局计数（S4）；
- 有内容时主菜单→选歌（S5）；
- 切集与重集（S6）；
- 选歌→过渡屏→游玩（S7）；
- 暂停「退出」回选歌（S8）；
- DPR 1.5 滚轮（S9）；
- 本机真实谱面：切集、Ice 小难度、冷启动主菜单→选歌、DPR 1 / 1.5 滚轮（L1、L2）；
- 冷暖分档：暂停退出、主菜单→选歌、主菜单开设置（W1–W3）；
- 存量 spec：121:158（F-07/F-08）、124、140、139、129、204，远端 19 过、1 跳过（204 暂停用例的 fixme）。

截图（DPR 2，远端，全部看过）：选歌页设置关着、开着、再关上；结算页静止、Esc 后 50 ms 定格、回到选歌页；主菜单→选歌 150 ms 定格；暂停「退出」180 ms 定格、走完。`P2-*` 左上的「设置 / CTRL-O」悬停提示，是脚本把指针停在 (4, 4) 引起的，不是产品问题。

**其余已看过、没有报成发现的**：
- 主菜单展开时 GPU 等待 133–283 ms（基线 233–250 ms），属 142 裁定接受的冷档首编。
- 设置抽屉推屏的时序：DampContinuously 半衰期 100 ms，终值 26.7 px，与 `OsuGame.cs:1735-1751` 一致。
- 结算页→选歌页淡入比官方晚约 100 ms，已登记在 129 / 177，本次没重测曲线。

**没查的**：
- L3（真实谱面 autoplay 中按 Esc 回选歌）：基线与改后都卡在用例自己（`Control+Enter` 没进 autoplay，Esc 变成暂停），F-01 的「游玩退回选歌」一路没有读数。
- 真实 60 / 144 Hz 物理屏、Intel 核显、DPR 2 / 4K、taiko / catch / mania 游玩画面、故事板、皮肤切换、导入过程的流畅度。
- F-06 的具体图层，N-3 / N-4 的 GPU 进程 trace：没开 layers / gpu 类别。
- 本机 RDP 会话下 vsync 32 Hz，本机读数用的是 unlimited 口径（每帧成本），不是真实掉帧。
- 缓动曲线逐条比对：本次只核了 F-08（线性 100 ms）与设置推屏，其余留给各模块复查。

# 模块 D 复查（游玩中 HUD 与四模式画面）：集成分支 `2c308a56`

复查人：审计员 D（2026-11-19）。原始发现见 `.scratch/rebuild/audit-2026-11-16/findings.md` 的 D 节（基准 `3092b00f`）。修复票是 122（D-01/02/03/04）和 124（D-05），之后 141、173、185、243 也改过这一块。

**结论先说**：
- 5 条原发现全部已修，没有部分修好、未修或裁定保留的。
- 新发现 2 条：中 1、低 1。
  - **N2（中）**：本机 `--gpu` 下，D-05 那一帧确实没了，但起播后 0.44–0.62 s 又冒出一帧 110–142 ms。这时 HUD 和游玩区都已经可见。成对跑了 4 次，现在 4/4 都有；在 `3092b00f` 上跑 3 次，同一时段 0/3。远端没有复现。原因没定位到。
- 票 122 关票时留了一句「待所有者定：taiko Great 判定字用的本仓色值 `--judgement-great` 偏暗」，至今仍没定。截图里 GREAT 是暗蓝色，叠加混合后在暗底上偏暗（`r2/shots/taiko-1920x1080-band.png`）。

## 方法

- **远端**（RTX 4090 D，60 Hz）
  - 标签 `recheck-D-1` 到 `recheck-D-7c`。审计 spec 只提交在临时分支上：
    - `tmp/recheck-D-1`：`2c308a56` 加 spec，提交 `c9d869b7`、`52989981`、`4267ad9f`、`452c5cf7`；
    - `tmp/recheck-D-base`：`3092b00f` 加同样的 spec，提交 `1532223b`、`28968037`，用来成对对照。
  - 复查完两个分支都已删。spec 与分析脚本的副本在 `<repo>/.tmp/recheck-2026-11-19/D/method/`。
- **本机**（`--gpu`，RTX 4060，ANGLE D3D11）
  - 解锁 vsync 与帧率上限，量每帧主线程忙碌时长，专门用来看 D-05 和 N2。
  - 本机同时有其他审计在跑，帧间隔 p50 是 5–8 ms（上次 2.8 ms）。所以改前、改后交替各跑 3–4 次再比，不和上次的绝对值比。
- **复现步骤沿用原审计**：设置一律保持默认，**不再**像原审计截图 spec 那样先打开按键计数器。
  - D-01：四模式 demo 走 Autoplay；另用回放夹具（前 12 个物件命中、之后全空），从排行榜进。
  - D-03：实况开局，不按键。
  - D-04：回放夹具。`data-missing` 一变真就暂停截图。
  - D-02：taiko demo 用 Autoplay，在判定后约 30 ms、170 ms 各暂停截一次；Miss 另用夹具。
- 采样：页内 rAF 逐帧读计算样式、元素 rect 和 `__ow*` 钩子，同时用 PerformanceObserver 抓 longtask 与 LoAF。
- 截图：元件级，DPR 2，三个视口。所有 PNG 都逐张看过。
- 证据目录（本机，未入库）：`<repo>/.tmp/recheck-2026-11-19/D/`
  - `r1/` 是时序、血条、失误回放、taiko 判定字；
  - `r2/shots/` 是三视口 × 四模式的元件截图；
  - `r3/` 是四模式画面、排行榜多行、改窗口尺寸；
  - `r4/` 是 D-05 远端剖析；
  - `local-*/` 是本机解锁 vsync 的成对读数。

## 1. 复核表

| 编号 | 标题 | 状态 | 证据 | 说明 |
|---|---|---|---|---|
| D-01 | 看回放和 Autoplay 时按键计数器不出现（默认设置下） | 已修 | `r1/timing-{osu,taiko,catch,mania}.json`、`r1/miss-osu.json`、`r1/shots/miss-osu-keys.png`、`r2/shots/*-full.png` | 设置保持默认。Autoplay 下，`key-counter-row` 行数是 osu 2、taiko 4、catch 3、mania 4，只在 HUD 挂载前那几帧是 0。回放夹具结束时读数为 `012\|00`，即 K1 计 12 次、K2 计 0 次，与夹具的 12 次按键对得上。实况默认不显示，由票 122 的 spec 守着，这次没重跑。 |
| D-02 | taiko 判定字太短、匀速淡出、不上飘，字形、字距、混合不对，没有环爆，Miss 不下坠、不倾斜 | 已修 | `r1/taiko-judgement-{early,mid}.json`、`r1/taiko-miss-hook.json`、`r1/shots/taiko-judgement-early-band.png`、`r1/shots/taiko-miss-band.png`、`r2/shots/taiko-*-band.png` | 判定后 32 ms：alpha 0.813（官方 (1−p)^5 = 0.815），缩放 1.075（官方 1.074）。172 ms：alpha 0.298（官方 0.298），缩放 1.281。字号 20、字距 10、加色混合，Great 带 8 个环。文字落在判定线正上方、轨道上沿之外，三个视口都一样。Miss 约 40 ms 时整块缩放 1.45，正从 1.6 回落；没有环；倾斜和下坠由票 122 的 spec 逐帧守着。色值一事见文首。 |
| D-03 | 开局血条没有 3 s 逐步充满的动画 | 已修 | `r1/live-health-{osu,mania,catch}.json` | osu 实况：起播后 533 ms 时 HUD 不透明度已是 0.998，血条只有 0.078。之后 783 → 0.16、1283 → 0.33、1783 → 0.49，每 150 ms 一步，2 s 内光晕闪白 12 次。2.0 s 第一次失误时，按官方 `FinishInitialAnimation` 用 500 ms 补到当前值：2033 时 0.71，2283 时 0.97。mania、catch 同形。读数整体比「从第一帧起算」的理想线晚约 150 ms（差 0.05）：起播头一帧本身长 133 ms，挂载时刻在它之后，不算偏差。上次的读数是约 250 ms 就满了。 |
| D-04 | 命中时光晕不闪；失误时损伤段从全透明淡入 | 已修 | `r1/miss-{osu,taiko,mania}.json`、`r1/shots/miss-osu-health-at-miss.png` | 失误那一帧，损伤段 `opacity` 是 1、颜色白，光晕 `red` = 1。之后颜色 17 ms 到 (255,191,191)、33 ms 到 161、67 ms 到 (255,147,147)，即官方 100 ms OutQuint；再往 (255,93,93) 走，117 ms 时 142、150 ms 时 132。命中段光晕闪白：osu 24 次，含开局逐步充满的那几步。截图里损伤段是粉色，末端光晕是红色。catch 的失误夹具没跑成，见第 3 节。 |
| D-05 | osu 首个滑条出现时卡一下（Pixi 现编着色器） | 已修 | `r4/profile-osu-auto-early.json`、`local-base-{1,2,3}/`、`local-art/`、`local-cur-{2,3,4}/`（都是 `perf-demo-osu-unlocked.json`） | 远端：track 2.4–3.1 s 每一帧都是 16.8 ms（上次 349.9 ms）。本机成对：`3092b00f` 3/3 次在 track 2681–2682 ms 有一帧 87.8 / 102.3 / 120.7 ms，复现了原问题；`2c308a56` 4/4 次在同一位置最长只有 9.7–17.1 ms。不过本机起播后 0.5 s 左右新出现一帧长帧，记为 N2。 |

## 2. 新发现

### D-N2（中 · animation-smoothness · 已证实，原因未定位）本机 `--gpu` 起播后 0.44–0.62 s 有一帧 110–142 ms，这时 HUD 与游玩区已经可见

- **位置**：起播后 HUD 入场的后半段：`.hud` 不透明度从 0.26 走到 1、缩放已到 0.98 以上。LoAF 归因（`local-art`、`local-cur-2` 的 `loafs`）是一帧 120 / 138 ms，没有任何 ≥ 5 ms 的脚本，渲染起点在第 107 / 131 ms。另一次锁 vsync 的 CPU 剖析（`local-prof-cur/profile-osu-auto-early.json`）里，长帧窗口内主线程自耗时最多的是 `(program)` 43.6 ms，即原生代码，JS 只占几毫秒。可疑的是 124 的着色器预热（`src/engine/shaderWarmup.ts`）或 243 的 HUD 预热副本（`src/screens/Gameplay.svelte`，`hudPrewarmScore`），在 D3D11 上没覆盖到首次真实光栅要的程序，但没证实。
- **官方**：`osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler` 在启动时编好着色器，游玩中不现编。`Player.cs:1120-1125` 的入场期间画面已经可见。
- **实测**（本机解锁 vsync，同一时段交替跑）：

  | 提交 | 0.25–1.5 s 内最长帧 | 首个滑条处（track ≈ 2.68 s） |
  |---|---|---|
  | `3092b00f` 第 1–3 次 | 30.5 / 26.0 / 27.2 ms | 120.7 / 87.8 / 102.3 ms |
  | `2c308a56` 第 1–4 次 | 135.8（track 471）/ 142.4（621）/ 110.4（438）/ 110.9（619）ms | 13.5 / 9.7 / 17.1 / 11.5 ms |

  忙碌时长同样是 112–159 ms。远端 60 Hz 在 0.2–0.5 s 内最长 67 ms，`3092b00f` 时期的远端读数同量级，所以远端看不出这一帧。实际效果是：原来落在首个滑条处的那一顿还在，只是挪到了 0.5 s 左右，在第一个物件（2.0 s）之前，HUD 淡入收尾时。
- **复现**：本机 `node tools/local/e2e.mjs <槽位> <端口> --gpu`，跑 `method/recheck-D-localperf.tmp.spec.ts`（demo osu，Ctrl+Enter，`--disable-gpu-vsync --disable-frame-rate-limit`），看 `perf-demo-osu-unlocked.json` 里 track 300–700 ms 的帧间隔。
- **证据**：
  - `<repo>/.tmp/recheck-2026-11-19/D/local-base-{1,2,3}/perf-demo-osu-unlocked.json`
  - `<repo>/.tmp/recheck-2026-11-19/D/local-art/perf-demo-osu-unlocked.json`
  - `<repo>/.tmp/recheck-2026-11-19/D/local-cur-{2,3,4}/perf-demo-osu-unlocked.json`
  - `<repo>/.tmp/recheck-2026-11-19/D/local-prof-cur/profile-osu-auto-early.json`
- **要定位还差**：本机带 `gpu` 和 `disabled-by-default-gpu.service` 类别的 Chrome trace，看这一帧 GPU 进程里是不是 `GrGLProgramBuilder::finalize` 或 ANGLE 的 `driver_link_program`；再分别关掉 124 的预热、243 的副本各跑一次，看长帧跟着哪一个走。

### D-N3（低 · animation-timing · 读码，未实测）游玩中切换按键计数器设置，计数器瞬间出现、消失，没有官方的 100 ms 淡入淡出

- **位置**：`src/settings/KeyCounter.svelte:68` 的 `{#if visible && legacy}` 与 `:109` 的 `{:else if visible}`，可见性一变就整块挂上或卸下。
- **官方**：`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:70-80`：`Content.FadeTo(visible ? 1 : 0, 100)`，`AlwaysPresent = visible`。
- **实测**：没有实测，只读了代码。只在实况中改「按键计数器」设置时才会遇到；回放、Autoplay 下计数器一直显示，不受影响。
- **复现**：实况游玩中暂停 → 打开设置切换「显示按键计数器」→ 继续，看右下角。
- **证据**：代码位置见上。

### 看过、判定不算问题的

- 「正在观看 Autoplay……」滚动横幅从右上角齿轮下面穿过：官方 `ReplayOverlay.cs` 的 `messageContainer` 是 `Depth = float.MaxValue`，在设置面板之下，同样会穿过去。
- Autoplay 和回放时，导入完成的通知卡片在游玩中弹出：官方 `Player.cs:559` 只在 `LocalUserPlayingState.Playing` 时禁用浮层，回放、Autoplay 是 `UserTriggered`，`NotificationOverlay.cs:134-140` 照样弹卡片。
- 4:3 下 catch 接盘长线穿过左下「连击」标签：长线是官方 `ArgonCatcher.cs:41-72` 的两条 0.25 白线，加上残影叠亮，上次审计已判过。
- mania 改窗口尺寸后，有一条小节线比舞台宽：这是主小节线的两端延伸，官方 `DefaultBarLine.cs:50-62` 有 `major_extension`。
- taiko 排行榜在左下：底边 588.8 px，与官方 `TaikoArgonSkinTransformer.cs:40-41` 的 (36, −140) 换算值 589 一致。

## 3. 覆盖面与没查的部分

**覆盖了**

- 原发现 5 条全部按原复现步骤重测。D-01 与 D-04 跑了 osu / taiko / mania 三种模式，D-03 跑了 osu / mania / catch 三种。
- 三个视口 × 四模式的 HUD 元件裁切逐张看过：分数、准确率、连击、血条、进度、按键计数器、误差条、排行榜。HUD 随 `--hud-u` 线性缩放：1024×768 → 1920×1080 时 rect 正好 × 1.406。
- 四模式在滑条、连打、长条出现时的整屏截图（`r3/shots/gallery-*`）。
- 排行榜多行：本地 4 条成绩，autoplay 从 #5 依次超到 #1，重排截图 4 张（`r3/shots/lb-osu-*`）。
- 游玩中改窗口尺寸（osu、mania 各两次）：版式跟着重排，改尺寸那一帧远端 167–200 ms。这是 Playwright 改视口的代价，没有当成问题。
- 起播 1.5 s 内的帧间隔：远端与上次同量级；本机成对比较的结论见 N2。

**没查到或没重跑**

- catch 的失误回放夹具没跑成：`watch27` 夹具的物件都在 x = 256，接盘不动也全接住，`data-missing` 不会变真。D-04 改用 osu / taiko / mania 验证。
- catch 的四模式画面截图只拍到 8.15 s。
- 本机 DPR 2 截图（Windows 字体下的版式）没拍。截图全部来自远端 Linux；本机只用来量帧。
- Shift+Tab 切 HUD、按住 Ctrl 显示、误差条入场时序：上次已核对一致，这几处这轮没有改动，没重跑。
- 旧版（.osk）皮肤的 HUD 与各模式旧版件、故事板、触屏、高刷新率显示器、本机 test_map 真实谱面，都没查（同上次）。
- N2 的根因：GPU 进程 trace 没拍。
- taiko 判定字 Great 色值偏暗：属于口味与色值，交所有者定（票 122 关票语），这里没有判。

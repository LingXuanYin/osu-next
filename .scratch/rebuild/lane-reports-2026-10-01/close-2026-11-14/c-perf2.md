# c-perf2 段报告（115，2026-11-16）

证据在 `c-perf2/115/`。远端读数全部来自 RTX 4090 D 槽位（Linux，`latchedL` = 32 ms），本机没有跑浏览器（理由见「本机」）。

## 分支与提交

分支 `impl/c-perf2`：

- `1c262f34`：115 修复（`src/mods/metronome.ts` 与单测）。
- `674e5467`：同一文件的注释删减（只删注释）。
- `c9c172f1`：并入集成分支 `e8cf146a`（只多了一张票面）。
- 末尾的证据提交见 `git log`。

临时分支 `tmp/c-perf2-probe-{base,tip,nofr,oldviz,fix}` 只用来把探针与变体送到远端，不并入，leader 可以直接删。

## 结论

**46b 没有引入错误时序，它让一个早就存在的节拍器缺陷露了出来。缺陷在 `src/mods/metronome.ts`，已在那里修掉；46b 的代码一行没动。**

### 原因

24d:718 与 24f:717/721 的夹具里，第一个物件在 500，节拍器门槛（第一个物件前一整小节）是 −1500，起播时刻（`first − 2000`）也是 −1500。也就是说，起播那一刻正好是一拍（小节第一拍）。

1. 这一拍的点击要和音乐对齐，就得在到达时间轴上的 −1500 起播（`AudioClock.contextTimeAtTrackTime`，只加用户偏移，不加输出延迟）。这个时刻比 `clock.play()` 早 `outputLatencyMs`（32 ms），所以它不可能准点排上。
2. 旧代码有两处在听到的时间轴上判断，本该在到达时间轴上判断：
   - **门槛整帧返回 null**：`timeMs < 门槛` 时整帧直接返回，门槛那一拍的前瞻也一起被挡掉。
   - **反应式分支的 16 ms**：只拿听到的 `sinceLastBeat` 和 16 比。点击此刻才排时立即起播，真正晚的是 `sinceLastBeat + outputLatencyMs × rate`。
3. 于是这一拍响不响，只取决于起播之后第一次主循环调用来得多快（g1）：
   - g1 ≥ 16 ms：听到的时间已经过了拍点 16 ms，跳过。46b 之前总是这样。
   - g1 < 16 ms：反应式分支放行，点击晚 g1 + 32 ms 响出来。

**三个红读数都对得上 g1 + 32**，g1 是远端记到的值：

| g1 | g1 + 32 | 红读数 |
|---|---|---|
| 8.71 ms | 40.71 | 40.707 |
| 11.61 ms | 43.61 | 43.610 |
| 20.32 ms | 52.32 | 52.317 |

20.32 ms 那一行，按听到的时间只过了拍点 11.6 ms，所以放行了。

### 46b 怎么触发的

远端探针 `tests/c-perf2-115-probe.tmp.spec.ts`（临时文件，没入库，副本在 `c-perf2/115/diag/probe-spec.ts.txt`），每种构建各跑 ×6：

| 构建 | 起播后第一帧（performance.now，ms） | 开局拍 −1500 响了几次 |
|---|---|---|
| `1cbeb003`（46b 之前） | 51.6–59.5 | 0/6 |
| tip（`e7ab060e` 的 src） | 12.5–21.7 | 4/6，晚 40.7–52.3 ms |
| tip，去掉 `frameReads.start()` | 12.3–13.9 | 4/6 |
| tip，`LogoVisualiser.svelte` 换回 46b 之前 | 38.0–97.6 | 0/6 |
| 修复后（`1c262f34`） | 8.4–13.7 | 0/6（−1000 起每拍误差 0） |

- 触发点是频谱环从 1000 个 rect 改成 5 条 path。这正是 46b 的性能收益：每帧开销小了，起播后第一帧从约 55 ms 提前到 9–22 ms，落进了 16 ms 窗口。
- `frameReads`、`beatSync` 与它无关。
- 修复后第一帧仍然在 8.4–13.7 ms：46b 让帧变轻的效果还在，只是这一拍不再晚响。
- 为什么频谱环会影响游玩第一帧：过渡屏的共享 logo（`MenuLogo` → `LogoVisualiser`）在放行后的退场里还在画。这一条是推断，没有单独核。

### 对 brief 说法的核对

- 「第一次排程用的时刻和后面各拍不是同一个时间基准」：**不成立**。各拍走的都是 `contextTimeAtTrackTime`。
- 「第一次排程被推迟了」：**不成立**。排程发生在起播后第一帧，只是目标时刻那时已经过去了 g1 + L。
- 「回退是 46b 引入的」：触发点确实是 46b，原因不在 46b 的代码里。所以修在原因上（`metronome.ts`），46b 不动，性能收益自然不回退。

## 改了什么（`src/mods/metronome.ts`）

官方两道门槛判的都是「点击发声的那一刻」：

- `AllowMistimedEventFiring = false`（`MetronomeBeat.cs:24`）：`BeatSyncedContainer.cs` 对该字段的文档是「fired more than MISTIMED_ALLOWANCE from the related beat will be skipped」。
- 门槛判的是 `OnNewBeat` 里的 `BeatSyncSource.Clock.CurrentTime`。

官方的点击和主音轨走同一条输出管线，所以官方时钟对应本仓的到达时间轴。修法：

- 新增 `eventFor(b)`，两条分支共用。到达时间轴上的「现在」= `timeMs + outputLatencyMs × rate`；点击在 `max(拍点, 现在)` 发声。
  - 晚于拍点 ≥ 16 ms：返回 null。
  - 发声时刻早于门槛：返回 null。
- 门槛不再整帧返回 null。门槛那一拍可以被前瞻准点排上（第一个物件不在拍上的谱面就是这种情况）。

**改后的结果**：起播正好落在一拍上时，这一拍在 L ≥ 16 ms 下总是跳过，与 46b 之前远端的读数一致（第一条记录是 −1000）。这一点的代价写在「范围外发现」第 1 条。

## 先红后绿

- **e2e 先红**：tip 上已经红，用 leader 远端的 `FC-tip-579b9ab2`（×3，24d:718 3/3 红、24f:717 3/3 红、24f:721 1/3 红）。摘录在 `c-perf2/115/red-before-579b9ab2.txt`，同一份里附了 `824cc0ce` 的对照（全过）。
- **单测先红**（`src/mods/metronome.test.mts`，`/tdd` 两片）：
  - 片 1：新增「开局拍与起播重合」「16 ms 量在到达时间轴上」两条，改前 2/31 红（`unit-red-slice1.txt`）。
  - 片 2：新增「门槛那一拍能被前瞻排定」，改前红（`unit-red-slice2.txt`）。
  - 旧用例「提前一整小节起播，之前不响」在 1999 断言整帧 null，这正是被修的行为。改成：1500 那一拍不响，1999 返回 2000 那一拍的前瞻排定。原意（门槛之前的拍不响）保留。
  - 改后 32/32 过（`unit-green.txt`）。
- **e2e 改后**：远端 `c-perf2-115-accept-1`（`1c262f34`，×3）9/9 过（`accept-bbace9bd-x3*.log.txt`）。
  - 24d:718 最大偏差 < 1 ms。
  - 24f 的 AS 最大 0.036–0.081 ms，WU 最大 0.657–0.668 ms。
  - 第一条记录都是 −1000，与 46b 之前的读数相同。

## 回归

都在远端，跑的是 `1c262f34`。它和交付的 `c9c172f1` 在 src 上只差 `674e5467` 的注释。

- **节拍器面** `c-perf2-115-metro-1`（`24d-clock-interpolation`、`24f-metronome-start-gap` 整份，`24b-challenge-mods`、`24bc-muted-hitsound-orphan-up`）：29/29 过（`regress-metro-bbace9bd*.log.txt`）。
- **46b 面** `c-perf2-115-face46b-1`（brief 点名的 7 份）：100 过、2 跳过、0 红（`regress-face46b-bbace9bd*.log.txt`）。
  - 2 个跳过是 `46e-results-structure.spec.ts:307`、`:347` 两条视觉取证用例，和 46b 报告里的一样，本来就跳过。
- **46b 读数**：没有动 46b 的任何代码，所以样式重算、强制同步布局、帧间隔占比不会变。旁证是修复后探针的第一帧仍在 8.4–13.7 ms（46b 之前约 55 ms）。

## check

- `1c262f34`：退出 0，9456/9456（末尾 20 行在 `c-perf2/115/check-bbace9bd-tail20.txt`）。
- 并入集成分支之后（`c9c172f1`）：退出 0，9456/9456（`c-perf2/115/check-251b7db0-tail20.txt`）。

## 本机

本机没有跑浏览器。票面要的读数和三条用例都是远端读数；工单要求 e2e 的先红、改后、回归优先投远端。这次改动没有本机才有的现象，也没有界面改动。

- 截图三轮：不适用，没有可见改动。
- impeccable：不适用，没有改 `.svelte` 或 CSS。

## 受影响的 spec 面

- **直接受影响**（用 `advanceMetronome` 或 MU 的）：
  - `24d-clock-interpolation`
  - `24f-metronome-start-gap`
  - `24b-challenge-mods`
  - `24bc-muted-hitsound-orphan-up`
- **单测**：`metronome.test.mts`、`metronomeSchedule.test.mts`、`SamplePlayer.test.mts`，都在 check 里过了。
- **46b 面**（brief 点名）：
  - `05b-menu-kiai-visualiser`
  - `05b-r11-d28-arms`
  - `05e-shared-logo-handoff`
  - `shell-toolbar-jukebox`
  - `46j-reduced-motion`
  - `32c-settings-drawer`
  - `46e-results-structure`

## 范围外发现

1. **门槛那一拍刚好是起播时刻时，节拍器少一声重音（与官方不同）。** 第一个物件落在拍上的 120 BPM 4/4 谱面就是这样：门槛 `first − 2000` = 起播时刻。
   - 官方：第一次 `Update` 时 `TimeSinceLastBeat ≈ 0`，`CurrentTime == StartTime`，这一拍照响（`BeatSyncedContainer.cs` `Update()`、`MetronomeBeat.cs:39`），而且是小节第一拍（`Frequency = 1`）。
   - 本仓：原因在 `AudioClock.play()`（`src/engine/AudioClock.ts:506` `rawTrackTimeMs = trackTimeMs + totalOffsetMs × rate`）。起播时 buffer 位置已经领先读数 L，这一拍的到达时刻在起播前 L，准点排不进去。
   - 本票的验收（< 16 ms）只能选择跳过它。46b 之前远端也是跳过，只不过是碰巧。
   - 要补回这一声，得改起播语义：例如前奏是静音时，让读数从 `StartTime − L` 开始走，或者把起播推迟 L。这会动到 D13 与 24d 的锚点约定。建议 leader 定要不要开票。
2. **测试注释过期**（只读，没改）。
   - `tests/24d-clock-interpolation.spec.ts:800-815`：说要排除的第 0 拍「与主音轨自己的起播锚点重合」。16c 之后起播在 −1500，第 0 拍已经是普通的前瞻拍，过滤 0 只是少了一个样本。
   - `tests/24f-metronome-start-gap.spec.ts:684-685`：说「第一条记录是拍 0（起播后第一拍）」，实际第一条是 −1500 或 −1000。
   - 都不影响判据。

---

# 第二波：259 → 263（2026-11-19）

同名的第二个段（上面是 115 那一段，2026-11-16）。

分支 `impl/c-perf2`，基于集成分支 `16a1b224`。证据在同名子目录 `c-perf2/`：`259/`、`263/`、`tools/`（诊断 spec 与分析脚本的副本，`.txt`）。
诊断 spec 只放在临时分支上（`tmp/c-perf2-diag`，以及放在旧提交上的 `tmp/c-perf2-old251`、`tmp/c-perf2-old247`、`tmp/c-perf2-259red`），不并入。
远端读数都是 RTX 4090 D（`<remote-runner>`），量长帧时 Playwright 的 trace 一律关掉。

## 259：过渡屏按 Esc 返回的长帧

**处置：核对不成立（当前代码不复现），没有改产品代码；补了一份守卫 spec。**

### 核对

- 票面的 183–300 ms 来自 251 收尾时的远端读数（`c-sstrans/green2/N2-back.json` 等）。在 `16a1b224` 上，同一场景（六个带背景图的谱面集、真实过渡屏时钟、过渡屏出来 700 ms 后按 Esc）一帧也没有出现：
  - 251 整份 spec 远端跑一遍（`c-perf2-259-base251all-1`）：B-N2 的逐帧读数里没有 ≥ 45 ms 的帧；B-N1 滑回可比帧 24 对（251 当时只剩 1 对）。
  - 只跑 B-N2 ×3（`c-perf2-259-base251n2-1`）：最长 50 ms。
  - 诊断 spec（`tools/259-diag.spec.ts.txt`）冷（新浏览器第一次）/ 暖（同一浏览器第二遍）/ 晚（装配完再按）各 ×2，加 251 的逐帧探针、换成 Playwright 自带夹具各 ×2：返回窗口里最长 50–100 ms，多数 50 ms（`259/readings/attribution.txt`）。
- 所以排除了「251 用例的逐帧探针造成长帧」：探针在两边都加过，长帧只跟代码版本走。

### 归因（在 251 的合并点 `68050ce2` 上复现后逐线程拆）

| 版本 | 返回窗口里的长帧（远端） |
|---|---|
| `68050ce2`（251 合并点） | 300、333、350、200、183 ms，连续好几帧 |
| `fd896532`（247 合并点） | 最长 50 ms |
| `16a1b224`（本段起点） | 最长 50–100 ms |

`68050ce2` 上每个长帧（`259/readings/attribution.txt` 的 old251 一节）：

- 渲染主线程上是一个 `setTimeout` 任务，87–290 ms。其中 76–280 ms 是 `CommandBufferProxyImpl::WaitForGetOffset`，也就是同步等 GPU。
- 同一时段 GPU 主线程是 `Finish`，76–283 ms。
- 这些任务是还在装配的那一局游玩在建 Pixi 应用、逐条预热 WebGL 程序（当时的 `src/engine/shaderWarmup.ts`：一条管线一个 `setTimeout` 任务，WebGL 链接同步等完成）。
- 按 Esc 之后预热照样跑完。预热只看 `alive = () => !entry.destroyed`，而应用退出时归还给池（141），并不销毁，所以 `alive()` 一直为真。
- Esc 那一帧本身只有 17 ms 的 keydown（游玩卸载的同步段 5 ms）。

**结论**：与 247 同源，不是 213（游玩拆除），也不是 260 / 270（Skia 程序首编：窗口里没有 `GrGLProgramBuilder::finalize`）。247（`fd896532`）把游玩用的 Pixi 应用与程序挪到启动期之后，这组长帧随之消失。官方同样在启动时编着色器（`osu.Game/Screens/Loader.cs:117-144`），返回时 `PlayerLoader.OnExiting` 先 `cancelLoad()`（`PlayerLoader.cs:429-438`）。

### 现在还剩的 50–67 ms（未改，交回）

`16a1b224` 上返回窗口里最长的是两帧，都是 3–4 个 vsync。读数见 `259/readings/esc-frame-profile.txt` 与 `attribution.txt` 的 diag-1 一节。

1. **Esc 那一帧**（主线程 33–65 ms）：
   - keydown 任务 12–22 ms。V8 采样里分三块：
     - 过渡屏退场把各轨道重定目标，约 3 ms（`loaderSideTracks.ts` `retarget`）；
     - 游玩卸载的同步段 4–6 ms：装配中途取消的一局按 213 的设计当场销毁场景与 Pixi 归还；
     - Svelte 换分支约 5 ms。
   - 样式重算 8–21 ms。
   - 选歌页醒来那一帧的 rAF 4–7 ms。其中强制样式 4–5 ms，来自 `wake()` 读 `a.playState`（`SongSelect.svelte:3756`）。
2. **露面那一帧**（GPU 主线程 49–66 ms）：
   - 选歌页起淡入时光栅约 60 个分块（`Flush` 17–19 ms）；
   - 加上几次 4–10 ms 的 render pass（`FinishPaintRenderPass`）。

两帧里各项都在 20 ms 以下，没有单一主因。官方同帧交叉，不出长帧。要压到两帧以内，方向如下：
- 装配中途取消的那一局也走 213 的延后销毁（要先改 36c 用例 11b「卸载那一刻场景已销毁」的约定）；
- `wake()` 不读 `playState`，改为记下自己暂停过哪些动画。

这两处都动 213 / 177 的既定语义，本段没有动。

### 守卫（先红）

`tests/259-loader-back-frames.spec.ts`：同一场景，Esc 起 1000 ms 内页内 rAF 的最长间隔不超过 150 ms。
- 页内只记时刻，不读样式，不给帧添活；
- 起点在按键前就地记下；
- Playwright trace 关掉；
- 注解里带最长五帧与 LoAF。

上限的依据：集成分支远端 50 ms（负载重、中位帧 33 ms 时 67 ms），改前 183–350 ms。

| 运行 | 结果 |
|---|---|
| 改前：`68050ce2` + 本 spec（`fbcc1368`），远端 ×3 `c-perf2-259-red-2` | 3 failed：250 / 283 / 317 ms |
| 集成分支：`16a1b224` + 本 spec（`5ae59018`），远端 ×5 `c-perf2-259-green-1` | 5 passed：最长 33–50 ms |
| 回归：`019ce4c2`，远端 `c-perf2-259-reg-1`（259、251、177、213、16b 四份） | 59 passed |

读数见 `259/red-green-regression.txt`。第一次先红（`c-perf2-259-red-1`）红在「窗口里帧数 > 10」：改前 1 s 只出 8 帧。随后把这条下限放到 > 2，让判据落在最长帧上，再跑的就是上表的 red-2。

## 263：DPR 1.5 下选歌页合成线程接近饱和

**处置：已修。** 原因是列表在 DPR 1.5 下交给合成线程滚，不是某个合成层太大。改法：让列表回到主线程滚，与 DPR 1 一致。

### 归因

读数在 `263/readings/`。
- 远端：每条都是新浏览器，用合成重库夹具（`tests/helpers/heavyLibrary263.ts`：6 个谱面集、23 个难度、1920×1080 照片感背景，不用真实谱面）。
- 本机：成对读数是同一次运行里交替跑，vsync 解锁，同 254 的 F-06 口径。

| 变体（DPR 1.5，除注明） | 远端滚轮 2 s 帧数（满 120） | 本机合成线程忙（ms / 2 s） |
|---|---|---|
| 现状 | 49–83 | 1293–1634 |
| DPR 1 | 119–120 | 789–801 |
| DPR 1 + `--enable-prefer-compositing-to-lcd-text`（打开合成滚动） | 83–95 | 1350–1371 |
| DPR 1.5 + `--disable-prefer-compositing-to-lcd-text`（关掉合成滚动） | 111–120 | 775–799 |
| 列表直接子元素加透明 `background-attachment: fixed`（主线程重画着滚） | 115–119 | 793–794 |
| 藏掉面板里的三角纹 | 76–85 | 1282–1314 |
| 藏掉背景 / 左栏 / 工具栏 / 面板背景图 / 面板高亮层，`overflow: clip` 替 `hidden`，去掉三角纹蒙版 | 58–85，不改善 | — |

**开关是合成滚动。** Chromium 在 DPR ≥ 1.5 时优先合成、不再保 LCD 文字，`.ss-list` 因此成了合成滚动层；DPR 1 时它在主线程上滚。只拨这一个开关，DPR 1 就复现，DPR 1.5 就消失。

**为什么合成滚动反而慢：**
- 滚动期间合成调度一直是「滚动优先」（`TREE_PRIORITY_SMOOTHNESS_TAKES_PRIORITY`），84–89% 的快照里有 `main_thread_missed_last_deadline`。
- 主线程每帧要写面板弧形偏移与阻尼、虚拟化、logo。它的提交到激活 p90 22.9 ms、最长 56 ms（DPR 1 时 2.4 / 5.7 ms）。被挤掉的主帧就是长帧。
- 合成线程每帧给 163–358 个层算绘制属性，出 37–45 个 render pass（DPR 1 时 26 个）。其中：
  - 37–128 层是难度面板三角纹逐个三角形的变换动画层；
  - `OverflowScrolling` 层 25–53 个（DPR 1 时 10 个）。

**`will-change` / `backdrop-filter` / `filter` 的分布（不是原因）：**
- 选歌页没有 `backdrop-filter`。
- `filter` 只在背景 `.bg-stage`（模糊缺省 0）与几个按钮上。
- `will-change: transform` 共 10 层（背景视差、logo 各部件、三角纹渐变平面），各变体相同。
- 画内容的层总面积 11.7–15.8 M CSS px²，随展开的难度数变，与卡顿不同步。

**远端与本机读数不一致：**
- 远端合成线程忙时在 DPR 1.5 与 DPR 1 下差不多（577–987 对 684–740 ms），掉的是主线程帧；本机合成线程忙时翻倍。
- 因此先红判据没有用 brief 写的「合成线程忙时上限」（远端分不开两者），改用「滚动帧数 / 静置帧数」。本机忙时的成对读数见上表，作补充。

### 改法

`src/screens/SongSelect.svelte`：三种面板（`.ss-group-header` / `.ss-set` / `.ss-row`）各加一个 `::before`：
- 绝对定位铺满，圆角随面板，不接指针；
- 背景是两层透明渐变，第一层 `fixed`。

滚动内容里有画出来的固定背景时，Chromium 改在主线程重画着滚，与 DPR 1 相同。这样滚动位置、显示的面板、面板弧形同一帧落地，同官方 `Graphics/Carousel/Carousel.cs:954-973`（`Update`）、`:1010-1020`（`UpdateAfterChildren`）。

几处要点：
- **第一版只有一层固定背景**：远端 ×3 只绿 1 次，本机 ×2 也只好 1 次。只有一层、又没有圆角时，Chromium 能把它单独提成合成层，列表照旧合成滚动。第二版垫一层随内容滚的透明层、圆角随面板，让它留在面板自己的绘制里，之后稳定。
- **挂在屏外的占位元素上不生效**（`bgFixedSpacer`，远端 73–81 帧）：固定背景要真的画出来。
- **代价**：滚动时每帧重画可视区里的面板。光栅任务 2 s 里 219 → 364–380 个，15 → 27 ms（本机），与关掉合成滚动的变体同量。

### 先红 / 改后

`tests/263-songselect-dpr15-scroll.spec.ts`：DPR 1.5、合成重库、Playwright trace 关。判据：滚轮 2 s 里每秒帧数 ≥ 静置每秒帧数的 `MIN_RATIO`。先红到并入后 ×5 用 0.85，之后改为 0.80（`c38d7de0`）：并入后 ×5 有一次 0.836（远端与别的槽位同机并跑）；改后 19 次 0.836–1.0，改前十余次 ≤ 0.74，0.80 取两簇之间。

| 运行 | 结果 |
|---|---|
| 改前 `f6a2a0d4` 远端 ×3 `c-perf2-263-red-1` | 3 failed，比值 0.60 / 0.64 / 0.74 |
| 第一版 `<pruned>` 远端 ×3 `c-perf2-263-green-1` | 1 passed、2 failed（0.98 / 0.69 / 0.73） |
| 第二版 `ed350658` 远端 ×3 `c-perf2-263-green-2` | 3 passed，0.97–1.0 |
| 并入后 `de883828` 远端 ×5 `c-perf2-263-green-3`（阈值 0.85） | 4 passed、1 failed（0.836） |
| 并入后 `de883828` 远端 ×10 `c-perf2-263-dist-1` | 10 passed，0.883–1.0 |
| 本机 `--gpu` ×3（第二版，vsync 32 Hz） | 3 passed |

### 视觉

截图三轮：DPR 1.5、合成重库，分别是静置、滚轮停稳、展开谱面集 + 键盘移动。脚本 `263/shots/shot263.mjs.txt`。

每轮在同一页面上截两张，逐像素比列表区：一张是改后，一张注入样式撤掉 `::before` 的背景（即改前的画法）。
- 不同像素 10 / 513 / 292（共 396,500 个），最大通道差 1，属光栅取整。
- 整屏第一次比时差 9.5 万像素，都在导入通知收起与 logo 可视化上（`notes-round0-fullframe.txt`）。
- 亲眼看过 `r3-hover-keyboard-fixed.png`：圆角、三角纹、阴影、选中边照旧。

impeccable `detect --json src/screens/SongSelect.svelte` → `[]`（`263/impeccable-SongSelect.json`）。

## 交付前（第二波）

- 并入集成分支 `128f7a8b` 得 `de883828`；其后只加了阈值提交 `c38d7de0` 和证据提交。
- `npm run check` 在 `de883828` 上退出 0（末 20 行 `263/check-tail.txt`）。
- 本机 `node tools/local/e2e.mjs c-perf2 42831 --gpu --trace off tests/259-loader-back-frames.spec.ts tests/263-songselect-dpr15-scroll.spec.ts`（`c38d7de0`）：2 passed。
- 远端回归：
  - `c-perf2-263-reg-1`（`de883828`，35 项）：437 passed、1 skipped（204:179 本就是 fixme）、3 failed：43m-c:373 E8、43m:834 TR17、43m:1220 TR20。三条单独重跑 ×3 时，本分支（`c-perf2-263-43m-fix`）与集成分支 `128f7a8b`（`c-perf2-263-43m-base`）结果相同：E8、TR20 都 3/3 红，TR17 都 3/3 绿。与本段无关，见「范围外发现」第 5 条。
  - `c-perf2-263-reg-2`（`c38d7de0`；254 为 261 的守卫、268 为 276 的守卫、263）：5 passed。

- 交付前再并入集成分支 `23f149ab`（含 c-perfdiag 281），得到 `5b4660dc`，无冲突。
  - `npm run check` 退出 0。
  - 本机 `--gpu` 跑 259 + 263：2 passed。
  - 远端 ×3 `c-perf2-final-1`：6 passed。259 最长帧 33–50 ms；263 帧数比 0.98–1.0。

## 受影响的 spec 面（第二波）

- 新增：
  - `tests/259-loader-back-frames.spec.ts`
  - `tests/263-songselect-dpr15-scroll.spec.ts`
  - `tests/helpers/heavyLibrary263.ts`（合成重库夹具，截图脚本共用）
- 产品改动只有 `src/screens/SongSelect.svelte`：三种面板的 `::before`，不接指针、透明。
  - 碰到面板截图或逐像素比对的 spec 都在回归里跑过：43n、43o、43p、43q、43e、252。
  - c-perfdiag（281）在同一文件里改伪元素动画。本段只加了一个新的 `::before` 规则，没动已有的伪元素与动画。合并时留意同一处冲突。

## 范围外发现（第二波）

1. **三角纹逐个三角形一个合成层**：`src/shell/Triangles.svelte`。
   - 现象：选歌页难度面板里有 37–128 个变换动画层。把它们藏掉，每帧 render pass 37 → 23，远端合成线程忙时约降四成（`263/readings/remote-layers-threads.txt` 的 `noTri`）。
   - 官方：三角纹是一个 drawable 批量画（`osu.Game/Graphics/Backgrounds/TrianglesV2.cs`、`Triangles.cs` 的 `TrianglesDrawNode`）。
   - 归属：c-tri 的文件，本段没改。
2. **logo 每帧重画**：`src/screens/sharedLogo/SharedLogo.svelte:282`、`:344` 的 rAF 和 307×307 的可视化 SVG 每帧重画。
   - 现象：静置时每帧 paints 28–32，主线程 2 s 里 100–145 ms。
   - 官方：`LogoVisualisation.cs` 是一个 drawable，每帧只更新顶点。
3. **259 的残余 50–67 ms**：见上文 259 一节「现在还剩的 50–67 ms」。
   - `SongSelect.svelte:3756` `wake()` 读 `playState`，强制样式 4–5 ms。
   - 已取消的游玩同步卸载 4–6 ms（213 / 36c 11b 的合同）。
4. **263 的修法靠的是 Chromium 的行为**：画出来的固定背景会让滚动回到主线程。
   - 将来 Chromium 改了这条规则，守卫 spec 会红。
   - 那时的替代：在 `.ss-list` 上自管滚动（`overflow: hidden` + 滚轮驱动 `transform`），即官方 `Carousel` 的做法。代价大，这次没选。
5. **43m 两条在集成分支上就是红的**。在 `128f7a8b` 上单独重跑 ×3，都 3/3 红，与本段无关（`263/red-green-regression.txt` 末尾）。
   - `tests/43m-c-global-selection.spec.ts:373` E8 红在前提「第一次提交在窗口结束之前」，第一次提交的时刻是 Infinity。
   - `tests/43m-songselect-keyboard-traversal.spec.ts:1220` TR20 卡在 `rebind` 的 `keybinds-tab-global` 点击（`:824`），元素「not stable」之后一直「not visible」。
   - 同一个 helper 的 TR17（`:834`）单独跑是绿的，全量里红过 1 次。
   - 本段没查原因。

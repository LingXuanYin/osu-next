# c-stats333：Ctrl+F11 帧统计叠层（票 333）

分支 `impl/c-stats333`，基于集成分支 `9b17b2773`，已并入 `f351ff71d`。提交：

- `18bd0db97`：功能。框架热键登记、记录器与柱图、游玩屏四个检查点、单测与 e2e。
- `591320cf6`：并入集成分支最新，只动票面来源行，与本票文件无重叠。
- `fa0b5de8e`：修正。布局、读数口径、柱图残留、红帽、周期未知时的取值，计时 e2e 的选帧与归段判据。
- 本报告所在的提交是分支上的最后一个。

证据在同名子目录 `c-stats333/`（截图 7 张、JSON 3 个）。

## 结论

- 功能：Ctrl+F11 在关闭、Minimal、Full 之间循环，选歌页和游玩中都能用。关闭时四个采样入口第一行返回，单测断言不读时钟、不读堆。
- 远端门禁 `c-stats333-gate-1`（提交 `fa0b5de8e`，15 个 spec 文件）：96 个用例通过，1 个失败，共 97 个。失败的是 `327-seek-catchup-hud.spec.ts` 的 C 用例，间歇性，见「旁支」；同一提交之后又跑了 12 次，全部通过。
- `npm run check`（`fa0b5de8e`）：退出 0。svelte-check 0 错 0 警告；单测 9732，9731 过、1 跳过、0 失败；tools 9/9。
- impeccable detect（改动的 4 个 Svelte 文件）：`[]`。它只查设计上的反模式，下面的布局问题是肉眼看截图发现的。
- 截图五轮，第五轮的全部画面都已逐张看过。

## 验收逐条

| 验收 | 结果 |
| --- | --- |
| Ctrl+F11 三态循环，游玩中和菜单里都能用，不和现有快捷键冲突 | 通过。单测（globalActions、globalHandlers）；e2e `tests/333-frame-statistics.spec.ts`：选歌页三态循环，游玩中开启后记录增长、关闭后计数不再变。Ctrl+Shift+F11、Ctrl+Alt+F11 不触发。 |
| 注入一帧 20 ms 忙等，图上出现超预算柱，分段归到判定推进段（e2e） | 远端（`c-stats333-gate-1`）通过：注入帧周期 16.60 ms，判定推进 20.30 ms，渲染 1.00 ms，其余 0.00 ms，DOM 1.40 ms；超预算红帽 2 px；柱图 39 列中 38 列的亮像素与该帧耗时吻合（`timing-remote-reading.json`）。本机烟雾（`timing-local-smoke-reading.json`，只作参考，计时证据以远端为准）：注入帧判定推进 20.2 ms，其余段 ≤ 1.1 ms；超预算红帽 4 px；柱图 39 列中 38 列的亮像素与该帧耗时吻合。 |
| 关闭时无采样开销；打开时自身每帧成本 < 0.3 ms（读数） | 关闭：入口第一行返回（单测断言）。打开：远端读数 0.141 ms；本机 0.17 ms。读数是挂载以来柱图每帧 tick 的平均（拉帧、绘制、文字重画），不含游玩循环里四个检查点的调用。 |
| 截图三轮并亲眼看过；impeccable | 截图五轮（证据 01–07）。第一轮发现布局问题，第三轮 2 倍放大发现残留柱，第五轮为修后的结果。impeccable `[]`。 |
| 回归：游玩屏帧循环、HUD、快捷键相关 spec | 基本通过，有一次间歇失败。13 个回归 spec 共 94 个用例：门禁整段里 93 过、1 失败（327 的 C，见「旁支」）。同一清单单独在提交 `fa0b5de8e` 与基线 `9b17b2773` 各跑一遍，都是 94/94 通过。 |
| 327 改动 Gameplay.svelte，等它合入后再开工 | 已满足：327 在基线 `9b17b2773` 之内（`8bd07073a`、`9b17b2773`）。 |

## 红用例与修复

| 修前的现象 | 原因 | 修后 |
| --- | --- | --- |
| 第一轮截图：图例和读数压在最近的柱上 | 三张画布叠在同一块 800×100 上 | 文字条独立在柱图上方（证据 04） |
| 第一轮读数「60fps (1.68ms)」对不上 | 「平均」用的是帧耗时，官方的是帧间隔（`FrameTimeDisplay` 的 `rollingElapsed`） | 平均 = rAF 间隔的均值；抖动 = 总体标准差（官方 `FramedClock.Jitter`）。单测钉住数值（均值 8、帧率 125、抖动 2） |
| 第三轮 2 倍放大：柱图是一整块，每列都是路过它的最高柱（证据 02） | 整张左移用了默认的 source-over，透明像素叠在旧像素上 | 左移改用 copy 合成。第五轮起逐列吻合（计时 e2e 的列吻合判据） |
| 计时 e2e：红像素 0，注入帧没有红帽 | 图表的刷新周期是每 250 ms 才更新的缓存；周期刚估出来的头 250 ms 里画进去的柱没有预算分段、没有红帽，之后也不重画 | 周期未知时每帧取一次。本机 e2e 红像素 4 |
| 红帽被 GC 方块盖住 | 绘制顺序：GC 方块在红帽之后画 | GC 方块先画，红帽最后画 |

## 计时 e2e 的判据（改过一次）

第一版要求「判定推进比其余最大的那段多 15 ms 以上」。第一次在本机跑到这一步时，注入帧的渲染段同时停了 23 ms（同一帧里的另一次绘制停顿），判据误报。现在的判据是：注入帧的判定推进比注入前的常态中位数（判定推进低于 19 ms 的帧）高 15 ms 以上，注入帧按注入时刻之前不远的 rAF 时间戳选取。其余段照实记在读数里，不做断言。注入的 20 ms 确实落在判定推进段，判据没有被放宽到看不出归段的程度。

## 官方对照与偏离

- Minimal：官方在 Minimal 隐藏时间柱（`osu.Framework/Graphics/Performance/FrameStatisticsDisplay.cs:88-93`，`timeBarsContainer.Hide()`）。这里按 brief 显示柱和预算线。
- 图例与坐标：官方的展开态（图例、坐标）只在按住左 Ctrl 时出现（`PerformanceOverlay.cs:101`、`:117`，`FrameStatisticsDisplay.cs:335-350`）。这里 Full 常驻图例，Ctrl 只把不透明度拉到 1。
- 触摸：官方的 Touch1 展开、Touch2 冻结（`PerformanceOverlay.cs:128-157`）未实现。双击也未实现。
- 位置：仍在右上角，与官方锚点一致（`PerformanceOverlay.cs:179-192`，`TopRight`）。它盖住游玩右上角的准确率读数（证据 04、05）。要不要挪位置是所有者的口味，等所有者定；如果挪，我会建议放到不挡 HUD 的位置。
- 菜单：菜单没有插桩的帧循环（54 个文件用 rAF，没有统一的帧采样点）。选歌页的柱图是空的，只剩参考线（证据 03）。采样只在游玩屏，与现有 FpsMeter 的 `markRender` 同口径。
- 读数的 fps 取自 rAF 间隔（显示器的刷新节奏）；官方的 fps 取自游戏更新线程的帧计数。口径不同。

## GC 近似（只在 Chromium）

- 标记规则：`performance.memory.usedJSHeapSize` 回落 ≥ 256 KiB 的那一帧标 gc，采样间隔 ≥ 100 ms。别的浏览器不显示图例项。
- 游玩中确有标记：本机游玩环 161 帧中 5 帧带 gc（`timing-local-smoke-reading.json` 的 `gcMarkedFrames`），远端门禁 168 帧中 4 帧（`timing-remote-reading.json`）。
- 探针（游玩中、截图之后，`gc-probe.json`）：空转 2 秒，121 帧里读数有 35 个不同的值，其中 34 次逐帧变化；人为分配约 30 万个小对象，读数增加约 13.2 MB；释放引用后读数回落约 33 MB，其间有 3 次 ≥ 256 KiB 的回落（最大 31.4 MB）。读数最小的非零跳变约 6.7 KB，没有 100 KB 量级的取整。
- 上一版探针说「读数不动」，那是探针的错：它把 `performance.memory` 对象存在变量里再读属性，读到的是取得那一刻的快照。改成每次采样重新读之后，读数是动的。之前写的「探针与游玩标记不一致」作废；旧的 `gc-probe-round5.json` 已从证据里删掉。
- 限制：近似标记只看堆读数的回落，分不清 GC 与别的回落；只在 Chromium 上有效。

## 旁支（不挡本票）

- 票 333 的「来源」行（第 6 行）仍含「7.43% 的帧占两个刷新周期」。leader 的更正说它是探针假象。按指示只标记，没有改票；代码、测试、注释和本报告里都没有这个数。
- 游玩起步偶发卡在 `loading`：本段的计时 spec 起步 8 次中 1 次，功能 spec 第一轮也出现过一次。`tests/helpers/gameplayReady.ts:50` 的超时报错没有给出原因，帮助函数也没读到 trackTime 的抛错。没有查根因，靠重跑通过。
- 327 的 C 用例（稳态游玩时悬停检测不每帧扫描动画）在门禁整段里失败一次：`getAnimations` 在 2 秒内被调 115 次（121 帧，阈值 48）。同一提交之后又跑 12 次（整文件 3 次、C 单独 8 次、13 个回归 spec 整段 1 次），全部通过；基线 `9b17b2773` 用同样方式跑 12 次，也全部通过。没有找到根因。唯一调用 `document.getAnimations()` 的是 `src/shell/hoverWatch.ts:328`（`tick()`）：只有 `needMotionCheck` 或 `motionActive` 为真时才扫；`motionActive` 由「会移动命中区域的在跑动画」决定（`animationMovesHitArea`），那时每帧扫是设计如此。失败那次 115 / 121 帧都扫，意味着 2 秒里一直有这样的动画在跑；具体是哪个动画没有查，自动游玩里判定动画的时机因跑次而异，可能是原因之一，未验证。本段没有增加动画，也没有改 hoverWatch。它是间歇性的，怎么处理要所有者或 leader 定：当作已知 flake 记下，还是另开票去查。

## 回归清单（远端，提交 `fa0b5de8e`）

| spec | 用例（通过 / 总数） |
| --- | --- |
| `333-frame-statistics-timing.spec.ts` | 1 / 1 |
| `333-frame-statistics.spec.ts` | 2 / 2 |
| `38f-global-actions.spec.ts` | 19 / 19 |
| `84-osd-scale.spec.ts` | 1 / 1 |
| `106-hud-keys-overlay.spec.ts` | 3 / 3 |
| `48j-hud-overlay.spec.ts` | 6 / 6 |
| `07b-hud-argon.spec.ts` | 13 / 13 |
| `327-seek-catchup-hud.spec.ts` | 5 / 6（C 失败，见「旁支」） |
| `243-gameplay-start-frames.spec.ts` | 2 / 2 |
| `200-event-frame-phase.spec.ts` | 2 / 2 |
| `36c-gameplay-framebuffer.spec.ts` | 17 / 17 |
| `32e-keybind-override-persist.spec.ts` | 3 / 3 |
| `283-drawer-ghost-keybinds.spec.ts` | 2 / 2 |
| `50d-keybind-display-names.spec.ts` | 8 / 8 |
| `39i-legacy-hud-skin.spec.ts` | 12 / 12 |

「游玩屏帧循环」一项指 `243`、`200`、`36c`、`327`（`Gameplay.svelte` 的帧循环与起播）；「HUD」指 `48j`、`106`、`07b`、`39i`；「快捷键」指 `38f`、`84`、`32e`、`283`、`50d`，外加单测 `src/shell/globalActions.test.mts`、`globalHandlers.test.mts`。

## 证据

`c-stats333/` 下：

- `01-round1-play-full.png`：第一轮游玩 Full，布局问题（文字压在柱上）。
- `02-round3-zoom-residual-bars.png`：第三轮 2 倍放大，残留柱。
- `03-round5-select-minimal.png` 至 `07-round5-zoom-dpr2.png`：第五轮，选歌 Minimal、游玩 Full、Ctrl 展开、Shift 冻结、2 倍放大。
- `gc-probe.json`：GC 探针原始读数（游玩中，修正后的版本）。
- `timing-local-smoke-reading.json`：本机计时烟雾读数（参考）。
- `timing-remote-reading.json`：远端门禁的计时读数（若拉回）。

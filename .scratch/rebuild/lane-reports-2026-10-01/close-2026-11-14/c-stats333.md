# c-stats333：Ctrl+F11 帧统计叠层（票 333）

分支 `impl/c-stats333`，基于集成分支 `9b17b2773`，最终并入集成分支最新 `<pruned>`（合并提交 `0a0a4af15`，no-ff，并入一次）。

提交（按顺序）：

- `18bd0db97` 功能：框架热键登记、记录器与柱图、游玩屏检查点、单测与 e2e。
- `591320cf6` 并入当时的集成分支（`f351ff71d`），只动票面来源行。
- `fa0b5de8e` 修正：布局、读数口径、柱图残留、红帽、周期未知时的取值，计时 e2e 的选帧与归段判据。
- `fef75b0d0`、`2b39cac1b`、`91fd8729d`：段报告与证据，报告修正。
- `ba01c1f64` 红：掉帧、开关切换、收尾 microtask、叠层成本的新单测，以及计时 spec 的注入。实现未做，此提交的单测在导入时失败（见「红用例」）。
- `e68a109c6` 实现：掉帧读数与柱，开关、分配、窄视口、GC 标签、Pixi 改名、检查点上移。
- `0a0a4af15` 并入集成分支 `<pruned>`。
- 本报告所在的提交是分支上的最后一个。

同一提交的说明：功能与它的单测在同一提交里落地的有两处：`18bd0db97`（第一版：功能、单测、e2e 同一提交，没有先红）和 `fa0b5de8e`（修正：功能与它改动的单测同一提交）。审查六条的新测试先单独成红提交 `ba01c1f64`（导入时失败，见「红用例」），实现与它改动的既有单测在 `e68a109c6` 同一提交（既有单测只改了 7 行和 2 行）。

证据在同名子目录 `c-stats333/`，清单见末尾。

## 结论

- 功能：Ctrl+F11 在关闭、Minimal、Full 之间循环，选歌页和游玩中都能用。叠层在全局层（`App.svelte`）挂载；模式为 off 时不挂画布层、不起循环。叠层仍在右上角。
- 远端门禁 `c-stats333-gate-2`（提交 `0a0a4af15`，15 个 spec 文件，两块）：98 个用例全部通过，0 失败。前一次门禁 `c-stats333-gate-1`（`fa0b5de8e`）为 96 过、1 失败，失败的是 327 的 C 用例，间歇，另记（见「旁支」）。
- `npm run check`（`0a0a4af15`）：退出 0。svelte-check 0 错 0 警告；单测 9746，9745 过、1 跳过、0 失败（跳过的那个不在本段文件里）；tools 9/9。
- impeccable detect：相对集成分支改动的 4 个文件（`App.svelte`、`FrameStatisticsCanvas.svelte`、`FrameStatisticsOverlay.svelte`、`Gameplay.svelte`），结果 `[]`，退出 0。没有加忽略项。
- 掉帧读数：远端的 20 ms 脚本注入这次没有计入掉帧（间隔 16.7 ms）；本机另一次同样的注入计入了（33.4 ms）。远端 5 次约 2.5 个周期的渲染注入全部计入（5/5）。这台机器上，约 1.2 个周期的停顿结果不稳定，1.5–2.5 个周期之间的灵敏度没有测。
- 截图四轮（第一、三、五、七轮，编号是本段内部的，第七轮为当前构建）。第七轮的 7 张都已逐张看过。
- 需要所有者定的一处：叠层盖住右上角的准确率读数，900 px 宽时图例第一行和它挤在一起（证据 10）。位置按 leader 的指示保持右上角；挪不挪是所有者的口味，由所有者定。如果挪，建议放到准确率读数下面，那一块在游玩画面里是空的（证据 04）。

## 验收逐条

| 验收 | 结果 |
| --- | --- |
| Ctrl+F11 三态循环，游玩中和菜单里都能用，不和现有快捷键冲突 | 通过。单测 `src/shell/globalActions.test.mts`、`src/shell/globalHandlers.test.mts`；e2e `tests/333-frame-statistics.spec.ts`（远端 2/2）：选歌页三态循环、启动时默认关闭；游玩中开启后记录增长，关闭后计数不再变。修饰键组合 Ctrl+Shift+F11、Ctrl+Alt+F11 不命中，由单测 `globalActions.test.mts` 第 188 行钉住。 |
| 注入 20 ms 忙等，超预算柱出现，分段归到注入的那一段（e2e） | 远端 `0a0a4af15`（`timing-remote-reading.json`）：注入帧总耗时 22.4 ms，判定推进 20.3 ms，渲染 0.8、DOM 1.2、其余 0.1；超过周期 16.6 ms，红帽 2 像素；柱图 26 列中 24 列的亮像素与该帧耗时吻合（阈值 0.9）。这次注入没有计入掉帧，用例 A 只记读数、不断言掉帧（见「掉帧读数的已知限制」）。 |
| 掉帧读数（审查第 1 条） | 远端渲染注入（`render-injection-remote-reading.json`）：5 次 41.5 ms 忙等，各放在单独的 rAF 回调里，5/5 计入掉帧（间隔 33.3–33.4 ms）；注入帧的脚本总耗时 1.4–2.5 ms，都在周期之内；紫色掉帧柱 6 列。 |
| 关闭时无采样开销；打开时自身每帧成本 < 0.3 ms（读数） | 关闭：单测断言四个采样入口不读时钟、不读堆、不记帧。打开：远端 0.177 ms（计时注入）、0.184 ms（渲染注入）。口径见审查第 5 条；本机烟雾读数更高（0.191、0.254 ms），见下。 |
| 截图三轮，并亲眼看过；impeccable | 截图四轮，证据 01–10；第七轮 7 张逐张看过。impeccable `[]`。 |
| 回归：游玩屏帧循环、HUD、快捷键相关 spec | 15 个 spec 文件，98/98 通过（见「回归清单」）。 |
| 327 改动 `Gameplay.svelte`，等它合入后再开工 | 已满足：327 在基线 `9b17b2773` 之内（`8bd07073a`、`9b17b2773`）。本段在 `Gameplay.svelte` 里只改了检查点的位置。 |

## 审查意见的落实

| 项 | 落实 |
| --- | --- |
| 1 掉帧读数 | 掉帧 = 一帧的 rAF 间隔（记在它自己的帧上）超过刷新周期的 1.5 倍（`DROP_FACTOR`）；断开（超过 1000 ms）两边都不计。Full 里两个比例分开叫：`dropped`（掉帧）与 `script>period`（脚本超周期），两个都不叫「超预算」。掉帧柱在脚本栈之下先画，从底到时长（夹到 20 ms 量程），脚本栈仍可见。e2e 见上面的渲染注入。 |
| 2 刷新周期的限制 | 写在 `src/perf/frameStatistics.ts` 的注释里（第 13 行的头注释，第 84 行的低帧率说明），也写在本报告「掉帧读数的已知限制」。窗口在关闭和重开时清空；Minimal 与 Full 之间切换不清空（单测「开关：真正切换才清空」）。 |
| 3 GC 标签 | 英文 `≈GC (up to 100 ms late)`，避开 CJK 检查。标记的是读到堆回落的那一帧，所以实际 GC 最多晚 100 ms。普通 Chrome（不带精确内存信息）下读数可能取整，回落难以达到 256 KiB 阈值，标记可能很少，甚至看不到；没有在普通 Chrome 上实测。 |
| 4 打开时不分配 | 验证方式是代码检查加单测。rAF 路径上的环形缓冲、列矩形、排序缓冲都是构造时预分配的；收尾的 microtask 只建一次（单测「收尾的 microtask 只建一次」）。文字每 250 ms 重画一次，会产生字符串，但不在每帧路径上。没有做运行时堆测量，这一条是代码层面的保证。 |
| 5 `overlayCostMs` | 口径：（记录器各入口的耗时，含 `begin`、`checkpoint`、`seal`、`finish` 及其中的堆读数）+（叠层每次 tick 的耗时），除以挂载以来的 tick 次数。远端读数 0.177 / 0.184 ms，低于 0.3 ms。它只包含脚本侧时间（JS 主线程上叠层自己的代码），不含合成和 GPU 的开销。 |
| 6 小项 | 检查点已移到注释块之上（`Gameplay.svelte`）。`Pixi draw` 改名为 `Pixi render (CPU)`（图例，证据 04）。窄视口不做 CSS 缩放：900 px 视口下画布宽度属性 540 等于 CSS 宽度 540，紫色掉帧柱 20 列仍可见（`narrow-900-check.json`）。 |

## 红用例与修复

红的形式（如实）：

- `ba01c1f64` 的红：`src/perf/frameStatistics.test.mts`、`src/perf/frameStatisticsChart.test.mts` 两个文件因为导入的新符号（`DROP_BREAK_MS`、`COLOR_DROPPED` 等）不存在，整文件失败，没有一个用例跑到断言。这是红，但没有到达断言层（输出 `red-unit-run.txt`）。
- 断言层的补证（临时提交，已删，不入库）：把掉帧判据由 1.5 倍改为 3 倍，两个文件的 27 个用例里 4 个失败（掉帧判定、掉帧占比、掉帧归属、掉帧柱），23 个通过（输出 `red-mutation-drop-3x.txt`）。临时分支已删，工作树没有改动。

修复过的现象：

| 修前的现象 | 原因 | 修后 |
| --- | --- | --- |
| 第一轮截图：图例和读数压在最近的柱上 | 三张画布叠在同一块 800×100 上 | 文字条独立在柱图上方（证据 04） |
| 第一轮读数「60fps (1.68ms)」对不上 | 「平均」用的是帧耗时，官方的是帧间隔 | 平均 = rAF 间隔的均值；抖动 = 总体标准差；单测钉住（均值 8、帧率 125、抖动 2） |
| 第三轮 2 倍放大：柱图每列都是路过它的最高柱（证据 02） | 整张左移用了默认的 source-over | 左移改用 copy 合成；第五轮起逐列吻合 |
| 计时 e2e：红像素 0，注入帧没有红帽 | 刷新周期是每 250 ms 才更新的缓存，周期刚估出来的头 250 ms 里画的柱没有周期分段、没有红帽 | 周期未知时每帧取一次 |
| 红帽被 GC 方块盖住 | GC 方块在红帽之后画 | GC 方块先画，红帽最后画 |
| 计时 e2e 的 20 ms 注入断言掉帧，失败（那次注入的间隔是 16.70 ms） | rAF 时间戳把晚到的帧记在它应有的 vsync 上，约 1.2 个周期的停顿可能看不出来 | 撤掉用例 A 的掉帧断言，只记读数；掉帧的断言改由 2.5 周期的渲染注入（用例 B）承担 |

## 计时 e2e 的判据

`tests/333-frame-statistics-timing.spec.ts`，两个用例：

- 用例 A（脚本注入）：在 `ruleset.advance` 里忙等 20 ms（脚本段）。断言：帧总耗时 ≥ 20 ms；判定推进比注入前常态的中位数高 15 ms 以上（注入帧按注入时刻之前不远的 rAF 时间戳选取）；帧总耗时 > 周期；红像素 > 0；柱图列吻合 ≥ 0.9；叠层成本 < 0.3 ms。注入帧的掉帧间隔只写进读数，不断言。
- 用例 B（渲染注入）：5 次忙等各 41.5 ms（约 2.5 个周期），每次放在单独的 rAF 回调里，按 `frameMs` 与被注入的帧对齐。断言：至少 4 次注入记为掉帧；掉帧计数上升至少 4；注入帧的脚本总耗时低于周期；注入帧的判定推进与基线差 < 5 ms；紫色柱 ≥ 4；叠层成本 < 0.3 ms。脚本超周期的计数只写进读数（描述里），不断言。

读数（远端 `0a0a4af15`，证据 `timing-remote-reading.json`、`render-injection-remote-reading.json`；本机是烟雾读数，证据 `timing-local-smoke-reading.json`、`render-injection-local-smoke-reading.json`，只作参考）：

| | 远端 用例 A | 远端 用例 B | 本机 用例 A（烟雾） | 本机 用例 B（烟雾） |
| --- | --- | --- | --- | --- |
| 周期 | 16.6 ms | 16.6 ms | 16.6 ms | 16.7 ms |
| 注入帧的间隔 | 16.7 ms，未计入 | 33.3–33.4 ms，5/5 计入 | 33.4 ms，计入 | 50–66.7 ms，5/5 计入 |
| 注入帧脚本总耗时 | 22.4 ms | 1.4–2.5 ms | 22.3 ms | 1.6–2.8 ms |
| 判定推进 | 20.3 ms | 0.1–0.2 ms（基线 0.1） | 20.1 ms | 0.1–0.2 ms |
| 红像素 / 紫色柱 | 2 / 0 | 紫 6 | 4 / 0 | 紫 15 |
| 柱图列吻合 | 24/26 | — | 18/19 | — |
| 掉帧计数（前 → 后） | 只记读数 | 1 → 7 | 只记读数 | 7 → 21 |
| 脚本超周期计数（前 → 后） | — | 1 → 1 | — | 0 → 1 |
| 叠层成本 | 0.177 ms | 0.184 ms | 0.191 ms | 0.254 ms |

读本机那一列时注意两点：本机这次运行的基线窗口里掉帧就已经占了一半（7/14），负载高；脚本超周期的那一次（0 → 1）不是注入帧（5 次注入帧的脚本总耗时都在周期之内），是注入之后的另一帧。本机叠层成本 0.254 ms 已接近 0.3 ms 的线，说明这个读数随机器负载上涨，只有远端的数字可以当作证据。

## 掉帧读数的已知限制

- 掉帧读数基于 rAF 时间戳。浏览器把晚到的帧记在它应有的 vsync 上，所以约 1.2 个周期的脚本停顿可能看不出来：同一个 20 ms 注入，远端读出 16.7 ms（未计入），本机另一次读出 33.4 ms（计入）。约 2.5 个周期的停顿，远端 5/5、本机 5/5 计入。1.5–2.5 个周期之间的灵敏度没有测。停顿仍然在红帽和脚本栈里可见。
- 掉帧不只来自脚本。它由 rAF 间隔决定，合成和 GPU 的延迟也会把间隔拉长。本机 2 倍放大截图（证据 08）：掉帧 48.3%，脚本超周期 0.0%。这是本机截图时的读数，不作性能证据；它说明两个比例分开叫是对的。
- 刷新周期 = 窗口内相邻 rAF 间隔的 p10（窗口 120 个间隔，只取 1–250 ms 之间的，至少 8 个样本，`src/perf/frameStatistics.ts` 第 49–56 行）。持续低帧率时，p10 就是那个低帧率的周期：周期线跟着升高，1.5 倍的掉帧门槛跟着松，掉帧占比会读低（同文件第 84 行的说明）。这时看 fps 行做对照：fps = 1000 / 平均间隔。窗口在关闭和重开时清空，周期随之重新估计。
- 1.5 倍（`DROP_FACTOR`）是本段的选择。官方没有掉帧的概念（见「官方对照与偏离」）。

## 官方对照与偏离

参照：游戏 `b11b274`（`pinned-b11b274d`），框架 `ppy.osu.Framework 2026.629.0`（框架仓的 tag `pinned-framework-2026.629.0`）。下面的行号都在这些版本上核过。

- Ctrl+F11 绑定：`osu.Framework/Input/FrameworkActionContainer.cs:18`（`CycleFrameStatistics`），与 brief 一致。
- Minimal 隐藏时间柱：`osu.Framework/Graphics/Performance/FrameStatisticsDisplay.cs:91`（`timeBarsContainer.Hide()`）。偏离：这里按 brief 显示柱和预算线。
- 展开：`osu.Framework/Graphics/Performance/PerformanceOverlay.cs:101`、`:117`（按住左 Ctrl 设 `Expanded`）。偏离：Full 常驻图例，Ctrl 只把不透明度拉到 1（`src/perf/FrameStatisticsCanvas.svelte` 的 `.frame-statistics.expanded`）。
- 键盘的左 Shift：官方有对应的操作。`PerformanceOverlay.cs:105` 按下时设 `Running = false`，`:121` 松开时设回 `true`（对应的 `case Key.ShiftLeft` 在 `:104` 和 `:120`）。这里按住时柱图、文字和网格都停止更新，松开后继续；官方冻结的具体范围没有逐条对照。
- 触摸：Touch1 展开、Touch2 冻结（`PerformanceOverlay.cs:128` 起的 `OnTouchDown`）未实现，双击未实现。
- 位置：`PerformanceOverlay.cs:179` 的 `Anchor.TopRight`。保持右上角（leader 指示）。它盖住右上角的准确率读数（证据 04、05、09、10）；900 px 宽时图例第一行和准确率读数挤在一起（证据 10）。挪不挪是所有者的口味，由所有者定。
- 尖峰：官方 `osu.Game/Graphics/UserInterface/FPSCounter.cs:35` 用 `spike_time_ms = 20` 标尖峰。这里的掉帧门槛是 1.5 倍刷新周期，不用固定的 20 ms。
- fps：官方 `osu.Game/Graphics/UserInterface/FPSCounterTooltip.cs:77–85` 显示的是各线程时钟的帧率（游戏线程）。这里的 fps 取自 rAF 间隔（显示器的刷新节奏），口径不同。
- 菜单：菜单没有插桩的帧循环（`src` 下有 56 个文件用 `requestAnimationFrame`，含本段的画布，没有统一的帧采样点），选歌页的柱图只剩参考线（证据 03）。采样只在游玩屏，与 `FpsMeter` 的 `markRender` 同口径。
- 分段按浏览器主线程划分，不是官方的 Update / Draw / Audio / Input 线程（brief 的已知偏离）。

## GC 近似（只在 Chromium）

- 规则：`performance.memory.usedJSHeapSize` 回落至少 256 KiB 的那一帧标 gc；堆读数至少每 100 ms 才读一次。标记的是读到回落的那一帧，所以实际的 GC 最多晚 100 ms。图例文字 `≈GC (up to 100 ms late)`（英文，避开 CJK 检查）。别的浏览器没有这一项。
- 普通 Chrome（不带精确内存信息）下：读数可能取整，回落难以达到 256 KiB 阈值，标记可能很少，甚至看不到。没有在普通 Chrome 上实测。
- 游玩中的标记：远端 149 帧中 4 帧带 gc（`timing-remote-reading.json`）；本机烟雾 140 帧中 3 帧。
- 探针（第七轮构建，游玩中，截图之后，`gc-probe.json`）：空转 2 秒，121 帧读数有 34 个不同的值，逐帧变化 33 次。分配约 30 万个小对象后读数涨约 15.5 MB；释放引用后读数回落 4 次，其中 3 次不小于 256 KiB，最大一次约 16.7 MB。读数最小的非零跳变约 6 KB，本机上读数没有取整到 100 KB。（MB 以 10⁶ 字节计。）
- 探针每次采样都重新读 `performance.memory`。旧探针把对象存在变量里，读到的是快照，那批结果作废，证据里已删。
- 探针在未入库的临时 spec `tests/333-shots.tmp.spec.ts`（被 git 忽略）里跑。

## 旁支（不挡本票）

- 票 333 的来源行（第 6 行）仍含「7.43% 的帧占两个刷新周期」。leader 已更正它是探针假象。按指示只标记，没有改票；代码、测试、注释和本报告里都没有这个数。
- 327 的 C 用例（稳态游玩时悬停检测不每帧扫描动画）：gate-1 里失败一次，`getAnimations` 在 2 秒内被调 115 次（121 帧，阈值 48）。gate-2 通过。本段之前单独重跑 12 次全部通过；基线 `9b17b2773` 同样跑 12 次全部通过。没有找到根因。唯一调用 `document.getAnimations()` 的是 `src/shell/hoverWatch.ts:328`（`motionActive`），它只在有触发信号时扫，`motionActive` 为真时每帧扫是设计如此。失败那次 115 帧都扫，说明 2 秒里一直有会移动命中区域的动画在跑；是哪个动画没有查。本段没有增加动画，也没有改 hoverWatch。已知 flake，怎么处理由 leader 定，另记，不在本段。
- 游玩起步偶发卡在 loading：本段计时 spec 起步 8 次中 1 次，功能 spec 第一轮也出现过一次。`tests/helpers/gameplayReady.ts:50` 的超时没有给出原因。没有查根因，靠重跑通过。

## 回归清单

远端 `0a0a4af15`，门禁 `c-stats333-gate-2`，两块（56 + 42）。逐 spec 计数见证据 `remote-gate-2-per-spec.txt`。

| spec | 用例（通过 / 总数） |
| --- | --- |
| `333-frame-statistics-timing.spec.ts` | 2 / 2 |
| `333-frame-statistics.spec.ts` | 2 / 2 |
| `38f-global-actions.spec.ts` | 19 / 19 |
| `84-osd-scale.spec.ts` | 1 / 1 |
| `106-hud-keys-overlay.spec.ts` | 3 / 3 |
| `48j-hud-overlay.spec.ts` | 6 / 6 |
| `07b-hud-argon.spec.ts` | 13 / 13 |
| `327-seek-catchup-hud.spec.ts` | 6 / 6 |
| `243-gameplay-start-frames.spec.ts` | 2 / 2 |
| `200-event-frame-phase.spec.ts` | 2 / 2 |
| `36c-gameplay-framebuffer.spec.ts` | 17 / 17 |
| `32e-keybind-override-persist.spec.ts` | 3 / 3 |
| `283-drawer-ghost-keybinds.spec.ts` | 2 / 2 |
| `50d-keybind-display-names.spec.ts` | 8 / 8 |
| `39i-legacy-hud-skin.spec.ts` | 12 / 12 |
| 合计 | 98 / 98 |

受影响的面：

- 游玩屏帧循环：`243`、`200`、`36c`、`327`（`Gameplay.svelte` 的帧循环与起播）。
- HUD：`48j`、`106`、`07b`、`39i`。
- 快捷键：`38f`、`84`、`32e`、`283`、`50d`，外加单测 `src/shell/globalActions.test.mts`、`src/shell/globalHandlers.test.mts`。
- 本段：`333-frame-statistics.spec.ts`、`333-frame-statistics-timing.spec.ts`；单测 `src/perf/frameStatistics.test.mts`（16 个）、`src/perf/frameStatisticsChart.test.mts`（11 个）。
- 改动的文件：`src/App.svelte`（热键与全局挂载）、`src/screens/Gameplay.svelte`（检查点位置）、`src/perf/*`。

## 证据

`c-stats333/` 下（轮次编号是本段内部的。第七轮的截图与探针在合并后的树 `0a0a4af15` 上构建；`git diff e68a109c6 0a0a4af15` 不含 333 的任何文件，所以 333 的代码两者相同）：

- `01-round1-play-full.png`：第一轮游玩 Full，布局问题。
- `02-round3-zoom-residual-bars.png`：第三轮 2 倍放大，残留柱。
- `03-round7-select-minimal.png`：选歌页 Minimal，柱图只剩参考线。
- `04-round7-play-full.png`：游玩 Full，图例与读数。
- `05-round7-play-ctrl-expanded.png`：按住 Ctrl。
- `06-round7-play-shift-frozen.png`：按住 Shift 冻结。
- `07-round5-zoom-dpr2.png`：第五轮 2 倍放大（修前对照）。
- `08-round7-zoom-dpr2.png`：第七轮 2 倍放大（掉帧 48.3%，脚本超周期 0.0%）。
- `09-round7-zoom-dpr2-render-drops.png`：每 12 帧一次的渲染掉帧，紫色掉帧柱露在脚本栈之上。
- `10-round7-narrow-900.png`：900 px 窄视口。
- `gc-probe.json`、`narrow-900-check.json`、`render-drops-local-reading.json`：第七轮的探针与读数（本机）。
- `timing-remote-reading.json`、`render-injection-remote-reading.json`：远端门禁的计时读数。
- `timing-local-smoke-reading.json`、`render-injection-local-smoke-reading.json`：本机烟雾读数，只作参考。
- `red-unit-run.txt`：`ba01c1f64` 的红输出。
- `red-mutation-drop-3x.txt`：掉帧判据改成 3 倍时的断言层输出。
- `remote-gate-2-per-spec.txt`：门禁 gate-2 的逐 spec 计数。

两份红输出里的本机路径前缀已替换为 `<repo>`，只改了路径前缀。

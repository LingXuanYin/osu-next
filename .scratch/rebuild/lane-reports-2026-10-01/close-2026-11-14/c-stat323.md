# c-stat323：结算页统计图高度对齐官方（票 323）

分支 `impl/c-stat323`，基于 `31c98a18a`，之后合并了集成线 `rebuild/lanes-2026-10-01` 的 `acd2daf6b`（只动 `.scratch/rebuild/issues/` 下的文档）。代码的最终提交是 `2561d8e97`；分支尖端是本报告的提交，只加报告与证据，不改代码。提交链：`a15c0134f`（先红：只有新用例）、`484a42ac1`（实现）、`3e0fd4349`（注释）、`81980d11a`（合并）、`2561d8e97`（注释：轴标签的指向）。后三个提交只动注释或文档，没有改行为。证据在同名子目录 `c-stat323/`。

## 票面核对（brief 与代码、官方对照）

| 项 | 官方（pinned-b11b274d） | 本仓（基线） | 结论 |
|---|---|---|---|
| osu Timing Distribution | `OsuRuleset.cs:341-344`，`Height = 250` | `Results.svelte` `.histogram` 80u（`:1145`） | 相符，改为 250u |
| osu Accuracy Heatmap | `OsuRuleset.cs:346-349`，`Height = 250`；图内 `AccuracyHeatmap.cs:70` `FillMode.Fit` | `.heatmap` `max-width` 300u（`:1214`） | 相符，改为 250u，仍是正方形 |
| taiko Timing Distribution | `TaikoRuleset.cs:269-272`，`Height = 250` | 同一个直方图组件 | 相符，改为 250u |
| mania Timing Distribution | `ManiaRuleset.cs:414-417`，`Height = 250` | 同一个直方图组件 | 相符，改为 250u |
| catch | `CatchRuleset.cs:268` 起的统计只有 Performance Breakdown | 「无统计」提示（303 已知偏离） | 不新增图，保持现状 |
| brief 写的「`:1248` 热力图 300u」 | 按钮宽：`ResultsScreen.cs:201`、`:213`，`Width = 300` | `:1248` 实为 `.bottom-button` 的 `flex: 0 1 calc(var(--u) * 300)`（basis 300u，回放 / 重试按钮） | 行号不符，未改，见「范围外」第 3 条 |

其他核对：

- 单位：结算页在屏幕层、工具栏显示（46c 裁定），沿用 `--u`。
- 热力图：官方是 `FillMode.Fit` 的正方形，边长 = min(内容宽, 250u)。本仓 `max-width: 250u` 加 `aspect-ratio: 1`、`box-sizing: border-box` 给出同一边长。统计面板内容宽至少 542u（视口宽 ≥ 1024u，减去 420 与 30 的内距，以及最坏情况下两个 16u 的滚动条），所以边长恒为 250u。
- 直方图：官方的 250 里还含底部一行 13u 的轴标签（`HitEventTimingDistributionGraph.cs:148-161`，`StatisticItem.cs:18` `FONT_SIZE = 13`）。本仓没有轴标签，柱子区占满 250u。这与 brief 的「已知偏离：无」不符，见「范围外」第 1 条。
- `src/screens/resultsHistogram.ts`、`src/screens/resultsHeatmap.ts`：只含比例（最矮 0.02、33×33 网格），没有像素高度，未改。

## 改动

- `src/screens/Results.svelte`：`.histogram` 高 `80u → 250u`；`.heatmap` `max-width` `300u → 250u`；`:880-883` 的说明与两处注释改为官方出处。删掉了「官方没有热力图对象」的旧说法（`AccuracyHeatmap.cs` 存在）。
- `tests/323-results-chart-heights.spec.ts`（新）：
  1. osu：1280×720 与 1920×1080 下直方图高、热力图高等于 250 × `--u`（容差 0.5 px），热力图宽高相等；1280×720 下面板内容超出（先断言超出，滚动才被测到），滚到底后统计表在可视区内；360×640 下页面与面板都不横向溢出，滚到底后表格可见。
  2. taiko：直方图高 = 250u（两个视口）。
  3. mania：直方图高 = 250u（两个视口）。
  谱面是自造的 8 个物件短谱，经选歌页 Ctrl+Enter 的 autoplay 打完，不按键。

## 先红

- 提交 `a15c0134f`（只有新用例）→ 远端 GPU 队列 `c-stat323-red-1`：3 failed，三个用例都在直方图高度断言处失败，实测 `71.09 px`，应为 `222.17 px`（`80u` 对 `250u`，`u = 0.88867`）。证据 `c-stat323/remote-red-1.txt`。
- 红-2（单独观察热力图断言）：`ef78bd7f4`，即 `a15c0134f` 加上 `.histogram` 的 250u 一行，热力图仍是 300u，其余不动。远端 `c-stat323-red-2`：1 failed、2 passed。失败的是 osu 用例的热力图断言：实际 `267.03 px`，应为 `222.17 px`，差 `44.86 px`（容差 ±0.5）；taiko、mania 通过（它们只查直方图）。说明热力图断言确实在量热力图高度。由 `300u` 推得的 `266.6 px` 与实测差 0.4 px，原因：Chrome 把 33 个 `1fr` 格宽按 1/64 px 向上取整再乘 33，上限约 0.5 px。证据 `c-stat323/remote-red-2.txt`。

## 绿

- 提交 `484a42ac1`。`npm run check` 退出 0（工作机，`TEMP` 指向 `.tmp/c-stat323-tmp`）。
- 远端 `c-stat323-green-a`（9 个 spec）：63 passed，2 skipped，0 failed。skipped 是 46e 原有的「视觉取证」用例。新 spec 3/3 通过，303 的 7 条、46e、46g、46h、46a、30、48o、results-screen 全部通过。
- 远端 `c-stat323-green-b`（9 个 spec）：29 passed，0 failed。
- 证据：`c-stat323/remote-green-a.txt`、`c-stat323/remote-green-b.txt`。
- 合并集成线后（提交 `81980d11a`）：远端 `c-stat323-green-c`（同上 9 个 spec）：63 passed，2 skipped，0 failed，与 green-a 一致。`npm run check` 在 `81980d11a` 退出 0。
- 代码最终提交 `2561d8e97`：只把 `Results.svelte` 的一处注释改了（轴标签的指向），没有行为改动。`npm run check` 退出 0：9822 个单元测试，9821 通过，1 skipped，0 失败；tools 测试 9/9。远端 `c-stat323-green-d`（仅 323 spec）：3 passed。
- 证据：`c-stat323/remote-green-c.txt`、`c-stat323/remote-green-d.txt`、`c-stat323/check-final.txt`。

## 受影响的 spec 面

- 直接：`323-results-chart-heights`（新）、`303-results-statistics`、`46e-results-structure`、`46g-results-look`、`46h-results-statistics`、`46a-a11y`（热力图与直方图的无障碍断言）、`30-score-detail`、`48o-score-detail-stored-counts`、`results-screen`。
- 同页面、同 `--u` 的相邻 spec：`local-scores`、`gameplay-rate-wiring`、`99-results-background`、`121-ux-play-around`、`46c-scaling-chain`、`154-results-background-entry`、`48m-results-retry-restart`、`56-score-detail-live-star-rating`、`gameplay-results-delay-focus`。
- 期望值改动：无。既有 spec 里的直方图读数都是相对量（如 `46g` 的 `barHeightPx`），没有写死 80u 或 300u，远端全绿。

## 静态检查与视觉

- impeccable（4.6.0）：`detect --json src/screens/Results.svelte` 在 `484a42ac1` 上返回 `[]`，无发现，没有加忽略项。此后 `Results.svelte` 只改了 4 行注释（非注释行的 diff 为空，已核对），没有重跑。本版没有 `--cdp`，渲染态扫描未跑。
- 视觉：见下方「视觉轮次」。

## 视觉轮次

正式三轮已跑完，都是 `tools/local/shot.mjs 323 42120 .tmp/c-stat323-shot/round.tmp.mjs --gpu` 的运行（端口 42120）。截图脚本在工作机 worktree 的 `.tmp/c-stat323-shot/round.tmp.mjs`（`.tmp/` 被 git 忽略，不入库）。

- 第 1 轮（带构建，截图在 `.tmp/323-shots/20261123-191455/`）：退出 0，PNG 逐张看过。
- 第 2 轮（`--no-build`，`.tmp/323-shots/20261123-191711/`）：退出 0。几何与第 1 轮逐行相同（`c-stat323/round2-geometry.txt`）。osu 1280×720 滚到底、1920×1080 滚到底的两张 PNG 已看，与第 1 轮一致。
- 第 3 轮（`--no-build`，`.tmp/323-shots/20261123-191906/`）：退出 0。几何与第 1 轮逐行相同（`c-stat323/round3-geometry.txt`）。同上两张 PNG 已看，一致。

第 1 轮的 PNG 已复制到 `c-stat323/round1-*.png`；第 2、3 轮的 PNG 留在工作机的 git 忽略目录里。

几何（第 1 轮，单位 px）：

- osu 1280×720（`u = 0.88867`）：直方图 222.16，热力图 222.17（都是 250u）。
- osu 1920×1080（`u = 1.33301`）：直方图 333.25，热力图 333.55（比 250u 多 0.3 px，在 ±0.5 容差内，原因：Chrome 把 33 个 `1fr` 格宽按 1/64 px 向上取整再乘 33，上限约 0.5 px）。
- osu 360×640（`u = 0.35156`）：直方图 87.89，热力图 88.11。
- taiko、mania 1280×720：直方图 222.16，没有热力图。

PNG 看过的结论（第 1 轮，逐张）：

- osu 1280×720 展开（`round1-osu-1280x720.png`；特写 `round1-osu-1280x720-histogram.png`、`round1-osu-1280x720-heatmap.png`）：直方图与热力图都是 250u，热力图是正方形，面板与按钮没有重叠。直方图那根满高的柱子是 8 次打击都落在同一偏差档的结果（自动打），属于样本特征。
- osu 1280×720 滚到底（`round1-osu-1280x720-bottom.png`）：热力图底边在 y=432，统计表底在 y=657，面板底在 y=676，底部按钮从 y=680 开始。热力图和统计表都在按钮栏之上，没有被挡住。
- osu 1920×1080 展开（`round1-osu-1920x1080.png`）：成绩卡在左侧 30u，面板从 420u 起，没有重叠。滚到底（`round1-osu-1920x1080-bottom.png`）：热力图底边 648，统计表底 987，按钮从 1020 开始，同样没有被挡住。
- osu 360×640 顶部（`round1-osu-360x640-top.png`）：没有横向溢出，统计表可见。面板内容比视口矮，所以底部与顶部一样（`round1-osu-360x640-bottom.png`）。字和图整体按 `--u` 缩得很小，见范围外第 6 条。
- taiko、mania 1280×720（`round1-taiko-1280x720.png`、`round1-mania-1280x720.png`）：直方图 250u，没有热力图。官方 `TaikoRuleset.cs`、`ManiaRuleset.cs` 只有 Timing Distribution，没有 `AccuracyHeatmap`（`git grep` 核对过）。

远端复核（补充，不计轮次）：临时探针 `c-stat323-look-3`（提交 `a71ce9d1`，不入分支）在远端 GPU 上滚到底，几何与本地一致（`look3-edges.txt`，截图 `look3-bottom-osu-1280x720.png`、`look3-bottom-osu-1920x1080.png`）。更早的补充取图 `look1-`、`look2-` 也在证据目录：`look1-` 的 1920 张是切视口后的残留（见范围外第 5 条）；`look1-` 里 taiko、mania 两张因为复用了页面，实际是 osu 结果页，已作废，未入证据；`look2-` 为每个视口与模式新开页面，有效。

运行与锁的时间线（本地时间）：

- 本地正式运行原先被浏览器锁挡住。`shot.mjs` 在 02:23、02:28、02:37 各试一次，都是退出码 75，锁由槽位 `c-ruleset301`（PID 30360，自 2026-11-23T17:29:43.877Z）持有。02:40、02:58、03:05 只读了锁文件，没有再跑。
- 03:09:44 之后 `c-ruleset301` 的目录不再变化，PID 30360 已不在进程表里。锁随后记为 `c-start329`（PID 33144，19:10:00Z 起），但该 PID 也查不到进程。
- 03:10 与 03:12 两次 `shot.mjs` 拿到了锁，但失败在截图脚本本身：第一次缺 `baseURL`，第二次首次运行向导挡住主菜单。脚本已修：每个视口和模式新开上下文，设 `baseURL`，并与 `playwright.config.ts` 一样预置 `firstRunDismissedStorage`。03:14 起三轮都成功。03:10 那次运行结束后，03:11 查看时锁文件已消失。
- 本地端口按 leader 的更正用 42120（`tools/local/e2e.mjs` 只接受 42000–42999，改用 42120–42129）。最初工单里的 42323 没有执行。
- 之后的轮次可以加 `--no-build`（源码未变时）。

## 范围外（需要 leader 裁定或开票）

1. 直方图轴标签。官方 250 含一行 13u 的轴标签（`HitEventTimingDistributionGraph.cs:148-161`，`StatisticItem.cs:18`），本仓没有，柱子区是 250u 而不是官方的 237u。要不要补轴标签，需要另开票。本票只改了总高度。
2. 热力图标注。官方热力图有 `Overshoot` / `Undershoot` 文字与 ±45° 辅线（`AccuracyHeatmap.cs:125-165`：文字在 125、136，辅线在 154、165），本仓没有。这属于热力图的内容，不是高度，本票未动。
3. 票面 brief 的行号：`:1248` 标为「热力图 300u」，实际是 `.bottom-button` 的按钮宽（官方 `ResultsScreen.cs:201`、`:213`）。建议修正票面。
4. catch 保留「无统计」提示（303 已知偏离），官方 catch 只有 Performance Breakdown（`CatchRuleset.cs:268`），与本票无关。
5. 303 的成绩卡位移不随视口变化。展开统计时，卡的位移是按打开那一刻的视口算出的像素值（`moveCard` 里的 `translateX`），之后没有重算，基线里也没有 `resize` 处理。打开后把视口从 1280×720 改到 1920×1080，卡会压到统计面板上（证据 `c-stat323/look1-osu-1920x1080-after-resize.png`）。代码在 `src/screens/Results.svelte:230-245`（`moveCard`）与 `:260-276`（`openStatistics`）；基线 `31c98a18a` 上行号相同，不是这次改动引入的。官方对应：没查（这是网页端自己的卡片位移）。要不要修、怎么修，另开票。
6. 360×640 下整个结算页按 `--u` 缩得很小，字和图都小（证据 `c-stat323/round1-osu-360x640-top.png`）。这是 `--u` 的现有行为，本票没改。要不要把这个尺寸列为结算页支持的范围，要 leader 定；我的推荐是先不动，定了再说。

## 审查补充（leader 存入）

- 口径：官方直方图的 250 含底部 13 的轴行，绘图区是 237；本仓没有轴行，绘图区比官方高 13u（约 5.5%）。轴标签补上时这个差异一起消失，见票 336。官方热力图的 250 就是正方形边长，与本仓同口径。
- 单位：官方这条链上没有 `Scale`，250 是屏幕层单位，本仓乘 `--u` 等价。
- 360×640 缩得很小是 46c 起的既有行为（`u = 360/1024`），本票不动。

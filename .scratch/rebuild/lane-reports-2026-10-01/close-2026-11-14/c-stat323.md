# c-stat323：结算页统计图高度对齐官方（票 323）

分支 `impl/c-stat323`，基于 `31c98a18a`，之后合并了集成线 `rebuild/lanes-2026-10-01` 的 `acd2daf6b`（只动 `.scratch/rebuild/issues/` 下的文档）。提交：`a15c0134f`（先红：只有新用例）、`484a42ac1`（实现）、`3e0fd4349`（注释）、`81980d11a`（合并）、`2561d8e97`（注释：轴标签的指向）。最终提交 `2561d8e97`；后三个提交只动注释或文档，没有改行为。证据在同名子目录 `c-stat323/`。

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

- 提交 `a15c0134f`（只有新用例）→ 远端 GPU 队列 `c-stat323-red-1`：3 failed，三个用例都在直方图高度断言处失败，实测 `71.09 px`，应为 `222.17 px`（`80u` 对 `250u`，`u = 0.88867`）。
- 热力图断言排在同一用例的直方图断言之后，因此红没有单独观察到；由 `300u` 推得 `266.6 px`，与 `222.17 px` 不符，但这一条未直接看到红。
- 工作机的浏览器锁被另一个槽位占用，先红改投远端，证据在 `c-stat323/remote-red-1.txt`。

## 绿

- 提交 `484a42ac1`。`npm run check` 退出 0（工作机，`TEMP` 指向 `.tmp/c-stat323-tmp`）。
- 远端 `c-stat323-green-a`（9 个 spec）：63 passed，2 skipped，0 failed。skipped 是 46e 原有的「视觉取证」用例。新 spec 3/3 通过，303 的 7 条、46e、46g、46h、46a、30、48o、results-screen 全部通过。
- 远端 `c-stat323-green-b`（9 个 spec）：29 passed，0 failed。
- 证据：`c-stat323/remote-green-a.txt`、`c-stat323/remote-green-b.txt`。
- 合并集成线后（提交 `81980d11a`）：远端 `c-stat323-green-c`（同上 9 个 spec）：63 passed，2 skipped，0 failed，与 green-a 一致。`npm run check` 在 `81980d11a` 退出 0。
- 最终提交 `2561d8e97`：只把 `Results.svelte` 的一处注释改了（轴标签的指向），没有行为改动。`npm run check` 退出 0：9822 个单元测试，9821 通过，1 skipped，0 失败；tools 测试 9/9。远端 `c-stat323-green-d`（仅 323 spec）：3 passed。
- 证据：`c-stat323/remote-green-c.txt`、`c-stat323/remote-green-d.txt`、`c-stat323/check-final.txt`。

## 受影响的 spec 面

- 直接：`323-results-chart-heights`（新）、`303-results-statistics`、`46e-results-structure`、`46g-results-look`、`46h-results-statistics`、`46a-a11y`（热力图与直方图的无障碍断言）、`30-score-detail`、`48o-score-detail-stored-counts`、`results-screen`。
- 同页面、同 `--u` 的相邻 spec：`local-scores`、`gameplay-rate-wiring`、`99-results-background`、`121-ux-play-around`、`46c-scaling-chain`、`154-results-background-entry`、`48m-results-retry-restart`、`56-score-detail-live-star-rating`、`gameplay-results-delay-focus`。
- 期望值改动：无。既有 spec 里的直方图读数都是相对量（如 `46g` 的 `barHeightPx`），没有写死 80u 或 300u，远端全绿。

## 静态检查与视觉

- impeccable（4.6.0）：`detect --json src/screens/Results.svelte` 在 `484a42ac1` 上返回 `[]`，无发现，没有加忽略项。此后 `Results.svelte` 只改了 4 行注释（非注释行的 diff 为空，已核对），没有重跑。本版没有 `--cdp`，渲染态扫描未跑。
- 视觉循环：见下方「视觉轮次」。

## 视觉轮次

正式三轮还没有跑完。`tools/local/shot.mjs` 需要的浏览器锁被槽位 `c-ruleset301`（PID 30360，自 2026-11-23T17:29:43.877Z）占着。从 02:23 到 02:58（本地时间）每次重试都是退出码 75，没有执行。本地端口按 leader 的更正用 42120（42120–42129 之内）；最初工单里的 42323 不在范围内，那次没有执行。锁释放后要跑的命令：

`ROUND=1 node tools/local/shot.mjs 323 42120 .tmp/c-stat323-shot/round.tmp.mjs --gpu`

源码在上次构建之后改过，不要带 `--no-build`。第 2、3 轮同理（`ROUND=2`、`ROUND=3`）。

代替的是远端 GPU 队列上的补充取图。它不是正式轮次，不计作第 1 轮：
- `c-stat323-look-1`：一个页面里切视口。1280×720 的面板正常；切到 1920×1080 后，成绩卡还停在 1280×720 时算出的位移上，压到统计面板上（见范围外第 5 条）。这次的 taiko、mania 两张复用了同一页面，实际仍是 osu 结果页，已作废，不入证据。
- `c-stat323-look-2`：每个视口、每个模式都新开页面，4 个用例全过。

逐张看过的结果（PNG 在 `c-stat323/`，`look1-`、`look2-` 为前缀）：
- osu 1280×720（`look1-osu-1280x720.png`；局部 `look1-osu-1280x720-histogram.png`、`look1-osu-1280x720-heatmap.png`）：直方图与热力图都是 250u；热力图是正方形；面板内容、文字、按钮没有重叠。直方图那根满高的柱子是 8 次打击都落在同一偏差档的结果（自动打），属于样本特征。
- osu 1920×1080（`look2-osu-1920x1080.png`）：成绩卡在左侧 30u，面板从 420u 起，直方图与热力图随 u 放大，没有重叠。
- osu 360×640（`look2-osu-360x640-top.png`、`look2-osu-360x640-bottom.png`）：没有横向溢出，统计表可见。面板内容比视口矮，所以滚到底与顶部一样。整个界面在这个尺寸下按 `--u` 缩得很小，字也小。这是现有的缩放，本票没有改（`Results.svelte` 对基线的改动只有两处高度与注释）。
- taiko、mania 1280×720（`look2-taiko-1280x720.png`、`look2-mania-1280x720.png`）：直方图 250u，没有热力图。官方 `TaikoRuleset.cs`、`ManiaRuleset.cs` 只有 Timing Distribution，没有 `AccuracyHeatmap`（`git grep` 核对过）。

高度的精确值由 spec 的数值断言（±0.5 px）守住，视觉上没有见到问题。但三轮视觉循环没有做完：正式的三轮截图要等锁释放后再跑（命令见上）。

## 范围外（需要 leader 裁定或开票）

1. 直方图轴标签。官方 250 含一行 13u 的轴标签（`HitEventTimingDistributionGraph.cs:148-161`，`StatisticItem.cs:18`），本仓没有，柱子区是 250u 而不是官方的 237u。要不要补轴标签，需要另开票。本票只改了总高度。
2. 热力图标注。官方热力图有 `Overshoot` / `Undershoot` 文字与 ±45° 辅线（`AccuracyHeatmap.cs:125-165`（文字在 125、136，±45° 辅线在 154、165）），本仓没有。这属于热力图的内容，不是高度，本票未动。
3. 票面 brief 的行号：`:1248` 标为「热力图 300u」，实际是 `.bottom-button` 的按钮宽（官方 `ResultsScreen.cs:201`、`:213`）。建议修正票面。
4. catch 保留「无统计」提示（303 已知偏离），官方 catch 只有 Performance Breakdown（`CatchRuleset.cs:268`），与本票无关。
5. 303 的成绩卡位移不随视口变化。展开统计时，卡的位移是按打开那一刻的视口算出的像素值（`moveCard` 里的 `translateX`），之后没有重算，基线里也没有 `resize` 处理。打开后把视口从 1280×720 改到 1920×1080，卡会压到统计面板上（证据 `c-stat323/look1-osu-1920x1080-after-resize.png`）。代码在 `src/screens/Results.svelte:230-245`（`moveCard`）与 `:260-276`（`openStatistics`）；基线 `31c98a18a` 上行号相同，不是这次改动引入的。官方对应：没查（这是网页端自己的卡片位移）。要不要修、怎么修，另开票。
6. 360×640 下整个结算页按 `--u` 缩得很小，字和图都小（证据 `c-stat323/look2-osu-360x640-top.png`）。这是 `--u` 的现有行为，本票没改。要不要把这个尺寸列为结算页支持的范围，要 leader 定；我的推荐是先不动，定了再说。

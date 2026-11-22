# c-results303：结算页统计区改回官方 StatisticsPanel 的版式

分支 `impl/c-results303`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `164036d58`。证据在同名子目录 `c-results303/`。

提交：

- `d7a093a94` 303 先红：统计面板常量单测与结算页行为的 e2e 用例（未接线，应为红）
- `16eb4dffe` 303 结算页统计区改回官方 StatisticsPanel 的版式（绿）
- `fd357ecaf` 303 修正：入场中途点卡时卡的定位偏差
- 末次：本报告与证据

## 结论

票 303 已做。进入结算页统计不可见；点已展开的成绩卡切换；展开时卡移到左侧 30u；面板内距 420 / 30 / 53 / 15 u；动效时长与缓动按官方（`getAnimations` 采样验证）；返回键（Esc、侧键、底栏「返回」）先收面板，面板没开才退出；成绩卡可用 Enter / Space 切换。

有两件事需要 leader 裁定，都没有在这一段里改掉（详见「需要裁定」）：

1. `tests/46e-results-structure.spec.ts:201-202` 入场即断言两个统计标题可见，与票面第一条冲突；它不在 7 份名单内。
2. 直方图 80u、热力图 300u 与官方的 250 不一致。票面规定「与官方不同的只限票面列出的已知偏离」，所以按票面应当改；但这是版式与作品方向，我没有擅自改。

## 核对（票面说法、代码、官方）

官方一律指 `pinned-b11b274d`。

| 项 | 官方 | 本仓 | 结论 |
| --- | --- | --- | --- |
| 默认隐藏 | `StatisticsPanel.cs:45` `StartHidden` | `results-statistics` 默认 `visibility: hidden` + `inert` | 一致 |
| 内距 | `:69-74` 左 = `EXPANDED_WIDTH + SIDE_PADDING * 2`（360 + 60）、右 30、下 15；上 `EXPANDED_TOP_LAYER_HEIGHT`（票面 53） | `.statistics-panel` 内距 420 / 30 / 53 / 15 u（`Results.svelte` 的 `.statistics-panel`） | 一致 |
| 项目流间距 | `:159` `Spacing = (30, 10)` | `.stat-items` 竖向 gap 10u；项外框 margin 5u，项间 5 + 10 + 5 = 20u | 一致（竖向） |
| 面板动效 | `:315` 淡入 350 ms OutQuint；`:323` 淡出 250 ms OutQuint | 同 | 一致 |
| 内容淡入 | `:212` `d.FadeIn(250, OutQuint)`：异步加载内容后的淡入（换成绩时用） | 内容同步挂载，展开只做面板淡入 | 不照做，理由：展开时内容已经在屏上，这段淡入不是展开的一部分 |
| 滚动容器 | `:145` `OsuScrollContainer(Vertical)` | `.statistics-panel` `overflow-y: auto` | 一致 |
| 项目（osu） | `OsuRuleset.cs:336-356`：Performance Breakdown（本站无 pp，不做）、Timing Distribution（`:341`）、Accuracy Heatmap（`:346`）、Statistics（`:351`，两列 AverageHitError、UnstableRate） | 判定分布、命中位置热力图、统计（两列） | 一致（去掉 pp） |
| 直方图高 | `OsuRuleset.cs:341` 项内 `Height = 250` | 80u（`Results.svelte` 统计图高，`:881` 注释写明是「本仓值」） | 不一致，见裁定 2 |
| 热力图 | `OsuRuleset.cs:346` 项内 `Height = 250` | 最宽 300u（票 43 `.scratch/rebuild/issues/43-wide-layout-parity.md:88` 保留了 300） | 不一致，见裁定 2 |
| 卡展开 | `ResultsScreen.cs:440-492`：卡 400 ms OutElasticQuarter 移到 x = 30；收起 250 ms 回位 | `moveCard`（Web Animations），缓动 `linear()` 采样 OutElasticQuarter | 一致 |
| 背景 | Gray 0.5 → 0.4 | 黑色遮罩 0.2（0.8 倍压暗，等价） | 等价 |
| 返回键 | `ResultsScreen.cs:427-436` 先关面板 | `requestBack()`（`Results.svelte`）；底栏 `results-back` 与 Esc、侧键同走它 | 一致 |
| 点击切换 | `ResultsScreen.cs:136`、`ScorePanel.cs:317-328` | 卡 `onclick={toggleStatistics}`；面板点空白处也收起（官方 `StatisticsPanel.OnClick`） | 一致 |

票面路径有误：票面写 `src/screens/resultsBack.ts`，实际在 `src/screens/results/resultsBack.ts`。我改的是这个文件的注释（说明面板在 `requestBack` 里先收），逻辑未动。

## 改动

- `src/screens/Results.svelte`：成绩卡改成 `role="button"`、`tabindex="0"`、`aria-expanded`，Enter / Space 切换；统计面板 `results-statistics`（默认隐藏）；背景压暗层 `results-background-dim`；`openStatistics` / `closeStatistics` / `requestBack`；面板滚动条与结算页同一套样式。
- `src/screens/results/StatisticItem.svelte`（新）：项的外框、标题、下划线、内容。
- `src/screens/results/statisticsPanel.ts`（新）：数值与缓动常量，每条写了官方出处。
- `src/app.css`、`design/_tokens.css`：新令牌 `--stat-underline`，两处同步（`src/designTokensSync.test.mts` 要求名字一致）。这两个文件不在票面列出的范围里，但改动只有一行令牌，不加就得在组件里写死颜色，所以在这里说明。
- `src/screens/results/resultsBack.ts`、`resultsBack.test.mts`：注释。
- 7 份 spec 与 `tests/303-results-statistics.spec.ts`。

### 修正（`fd357ecaf`）

绿提交之后读代码时发现：结算页入场时 `main` 带 `.enter` 的缩放（`translateY(12px) scale(0.98)`，`Results.svelte` 的 `results-enter`）。展开时如果用 `getBoundingClientRect` 量卡的静止位置，这段缩放会被算进去，卡最终偏约 10 px。改为布局坐标：静止位置用 `offsetLeft`（相对滚动区内边缘，不含变换），目标仍是 30u，两者同一参照。

本地复现：结算页出现后立刻点卡，入场中 `main` 的变换是 `matrix(0.982, 0, 0, 0.982, 0, 10.58)`；修复后卡左缘距滚动区内距 26.69 px，目标 26.66 px（u = 0.889）；入场走完后再点，结果相同（`c-results303/early-click.txt`）。修复前没有实测这一偏差，约 10 px 是按变换推算的。修复前的版本没有做红验证。

## 先红

- `d7a093a94`：`src/screens/results/statisticsPanel.test.mts`（常量与缓动，未接线时红）；`tests/303-results-statistics.spec.ts` 五条：
  1. 进入结算页统计不可见；点卡展开，卡到左侧 30u，面板内距 420 / 30 / 53 / 15 u；收起后卡回到居中
  2. 动画：展开卡 400 ms、面板 350 ms；收起卡 250 ms、面板 250 ms；`t = 200 ms` 的卡位置与 `t = 175 ms` 的面板不透明度对得上官方公式
  3. Esc 先收面板，第二下才退出
  4. 成绩卡 Enter / Space 切换，`aria-expanded` 跟着变
  5. 统计项的几何：外框内距 5、圆角 10；标题左右 10、上 5、下 20；下划线高 2、距文字 4、左右各离外框 15；内容距下划线 20、上内距 45；项间 20
- 更正：红提交里项间距断言写的是 10u。官方结构是 5 + 10 + 5 = 20u，绿提交里把断言改成 20u（`statisticsPanel.test.mts` 与 e2e 第 5 条）。
- 远端红跑：`c-results303-red-2`（对 `d7a093a94`）：排队中，没有结果（见「远端」）。

## 7 份 spec 的改动（原值 → 新值 + 理由）

理由统一为：官方 `StatisticsPanel.StartHidden`（`StatisticsPanel.cs:45`），统计默认隐藏，点已展开的成绩卡才出现。每处的注释里也写着「303：」。共加了 13 处「先点卡」。

| 文件 | 位置 | 原值 → 新值 |
| --- | --- | --- |
| `tests/results-screen.spec.ts` | `:151` | 原：直接断言 `results-histogram` 可见 → 新：先点 `results-card`，断言 `results-statistics` 可见，再断言直方图 |
| `tests/30-score-detail.spec.ts` | `:190` | 原：详情页直接读 UR、平均偏差、直方图、热力图 → 新：先点卡，断言面板可见，再读 |
| 同上 | `:221` | 原：DT 用例直接读 UR → 新：先点卡 |
| 同上 | `:243`、`:248` | 原：回放看完的结算页直接读 UR，返回键直接点 → 新：先点卡读 UR；返回前先点卡收起面板（官方返回键先关面板，`ResultsScreen.cs:427-436`），断言面板隐藏，再点返回 |
| 同上 | `:263` | 原：无回放用例直接断言 `results-stats-unavailable` → 新：先点卡 |
| `tests/46a-a11y.spec.ts` | `:531` | 原：直接读直方图、UR、热力图的 role、标签与颜色 → 新：先点卡，断言面板可见 |
| 同上 | `:582` | 原：入场动画等待只看 `results` 自己的动画 → 新：同时等卡、面板、压暗层的动画（展开动画挂在它们上，不在 `main` 上，原来的等待覆盖不到） |
| `tests/46g-results-look.spec.ts` | `:240`（`playOsuRound` 末尾） | 原：结算页出现即读直方图、统计 → 新：先点卡，断言面板可见；读数是计算样式，展开与否不改值，展开是为了让断言读的是用户看得见的那一页 |
| `tests/48o-score-detail-stored-counts.spec.ts` | `:168` | 原：直接断言 `results-timing-stats` 可见 → 新：先点卡 |
| `tests/gameplay-rate-wiring.spec.ts` | `:156` | 原：直接断言 UR → 新：先点卡 |
| `tests/local-scores.spec.ts` | `:156` | 原：直接读原局的 UR、平均偏差 → 新：先点卡 |
| 同上 | `:171` | 原：直接点 `results-back` → 新：统计还开着，先点卡收起，断言隐藏，再点返回 |
| 同上 | `:198` | 原：详情页直接断言 UR → 新：先点卡 |

## 视觉验证（三轮）

- 第一轮：四个模式（osu、taiko、catch、mania，1280×720）各一对收起与展开的图（`c-results303/4mode-*.png`）；放大看判定分布的标题与下划线、成绩卡左栏、统计两列与中间的分隔线。没有要改的；720p 下 osu 的面板内容超出，需要滚动。官方也是 `OsuScrollContainer`（`StatisticsPanel.cs:145`），这是预期。
- 第二轮：量滚动。1280×720：内容 852 px、视口 638 px，超出 214 px；1920×1080：内容 1278 px、视口 957 px，超出 321 px。两者滚到底分别等于 `maxScroll`（`c-results303/measure-panel.txt`）。截图里看不到滚动条：Playwright 无头模式默认带 `--hide-scrollbars`（`playwright-core` 的 `coreBundle.js:42539`），`gutterPx` 为 0。这是截图环境，不是产品缺陷。下划线在 2u 落到半像素时粗细不一，颜色相同，不改。
- 第三轮：逐帧。卡、面板、压暗层的动画暂停到指定时刻截图：展开 0 / 100 / 200 / 300 / 400 ms，收起 0 / 125 / 250 ms（`c-results303/frames-*.png`）。卡在面板之上，面板随淡入出现，压暗随之变化，动作与叠放正确。这一轮里发现的入场中点卡偏差是读代码时注意到的（见「修正」），先用同样时机复现，再修复、再验证。
- impeccable `detect --json`：`src/screens/Results.svelte`、`src/screens/results/StatisticItem.svelte`、`src/app.css`、`design/_tokens.css` 均无结果（`[]`）。

## 检查

- `npm run check`（`fd357ecaf`）：退出 0。`svelte-check` 0 errors、0 warnings；单测 9603 通过、0 失败；node 测试 9 通过、0 失败。
- `node --test`（`designTokensSync`、`statisticsPanel`、`resultsBack` 三个文件）：10 通过、0 失败。

## 远端（<remote-runner>）

截至 17:25，下面三个远端任务都还在排队，没有拿到结果，所以通过数是空的，需要 leader 收结果后补：

- 红：`c-results303-red-2`，提交 `d7a093a94`。第一次提交 `c-results303-red-1` 在上传 bundle 时卡在 100 KB 不动，被手动结束，它没有跑。
- 绿：`c-results303-green-2`，提交 `fd357ecaf`，303 spec 与 7 份 spec（8 个文件）。
- 范围外：`c-results303-scope-3`，提交 `fd357ecaf`，46e 与 46h。

远端 6 个槽位在本段运行期间一直被占满，其中四个槽位上的任务自 13:53–14:02 起未结束，属于别的段。之前为 `16eb4dffe` 排的两次绿跑因为修复后要换 SHA 已撤掉，没有结果，不作为证据。三个任务的汇总会写到工作机的 `<gate-dir>/<标签>.log`，逐块结果在同目录的 `<标签>-<k>.log`。

## 受影响的面

- 7 份 spec 中 13 处「先点卡」，见上表；这些测试的标题没有改。
- `tests/303-results-statistics.spec.ts` 五条与 `src/screens/results/statisticsPanel.test.mts`。
- `tests/46e-results-structure.spec.ts:201-202`：不在名单内，会红（见裁定 1）。
- `tests/46h-results-statistics.spec.ts`：只在 `:421` 的注释里提到统计区。它的断言读的是卡上的三行数字（`results-stats`，在 `Results.svelte` 的卡内，不在面板里），面板隐藏不影响它。这一条是读代码得出的判断，远端 scope-3 的结果待收确认。
- 样式与令牌：`--stat-underline`（`app.css`、`design/_tokens.css`）；`.card` 与 `.results-scroll` 增加了定位。
- 其余引用统计区文字或 testid 的 spec：对 `Unstable Rate`、`Average Hit Error`、`results-timing`、`results-heatmap`、`results-histogram`、`results-unstable`、`results-average`、`判定分布`、`命中位置热力图`、`results-statistics`、`results-stats-` 做过全仓 `git grep`，只有上面这些文件；另外没有任何 spec 选中被删掉的 `.stats-area` 或结算页的 `.panel`。

## 需要裁定

1. **46e 与票面第一条冲突。** `tests/46e-results-structure.spec.ts:201-202` 在结算页入场后直接断言 `getByText('Unstable Rate')`、`getByText('Average Hit Error')` 可见；默认隐藏后会红。建议把它加入「先点卡」名单：在 `:201` 前加一行 `await page.getByTestId('results-card').click()`，并断言 `results-statistics` 可见。这是 46e 的断言，不在 7 份名单里，我没有改。远端 `c-results303-scope-3` 排队中，结果待收。
2. **直方图与热力图的高度。** 官方两项都是 `Height = 250`（`OsuRuleset.cs:341`、`:346`）。本仓直方图 80u，热力图 300u（`Results.svelte:881` 注释写明是「本仓值」；票 43 `43-wide-layout-parity.md:88` 保留了 300）。按票面「与官方不同的只限已知偏离」应当改成 250，影响是 osu 的面板更长，1280×720 下滚动更多；46g 的直方图断言是相对高度，不受影响，46a 的热力图像素探针要再看。这是版式与作品方向，我没有改，请定。

## 范围外发现

- `tests/46e-results-structure.spec.ts:201-202`（见裁定 1）。
- 票面的 `src/screens/resultsBack.ts` 路径不存在，实际在 `src/screens/results/`（见核对）。
- 直方图 80u、热力图 300u 与官方 250（见裁定 2）。
- 工作机上的浏览器锁（`tools/local/shot.mjs` 使用的 `ow-browser.lock`）被另一段的 node 进程持有，自 06:57 起一直存在，本段的截图因此排队约一小时。请 leader 确认那段是否还在用。

## 旁支

- 官方 `StatisticsPanel.cs:212` 的 250 ms 淡入是异步加载内容后的淡入，本仓不做（见核对）。如果以后有换成绩的入口，这一段才有用。
- 下划线 2u 在非整数 u 的分辨率下粗细不一（亚像素），颜色没问题，不改。

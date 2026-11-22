# c-results303：结算页统计区改回官方 StatisticsPanel 的版式

分支 `impl/c-results303`，基于集成分支 `rebuild/lanes-2026-10-01` 的 `164036d58`；交付前已合并该分支的最新提交 `5dd098724`（合并提交 `7f48c2d4d`，无冲突；此前合并过 `97db8897e`（合并提交 `a44ead072`）、`476755173`（合并提交 `5f7aff227`）与 `<pruned>`（合并提交 `<pruned>`））。这些合并带入的是其他票的改动（最近一次含 305 的 logo 频谱代码与 spec），与本票改动的文件无交集（`git` 核对）。证据在同名子目录 `c-results303/`。

提交：

- `d7a093a94` 303 先红：统计面板常量单测与结算页行为的 e2e 用例（未接线，应为红）
- `16eb4dffe` 303 结算页统计区改回官方 StatisticsPanel 的版式（绿）
- `fd357ecaf` 303 修正：入场中途点卡时卡的定位偏差
- `ce2d7b87d` 303 报告与证据：结算页统计区版式
- `889495899` 303 46e：统计面板默认隐藏，入场后先点卡再断言统计标题
- `<pruned>` 303 合并集成分支 rebuild/lanes-2026-10-01 的最新提交（<pruned>）
- `2c958891e` 303 审查修正：删未用的几何常量，压暗终值断言 0.2，新增入场中点卡与底栏返回两条用例，面板与压暗改 linear() 缓动
- `<pruned>` 303 证据：审查修正后的 npm run check 末尾与 impeccable detect 结果（在 `2c958891e` 上）
- `ffccf6cb0` 303 审查修正：入场中点卡的用例改为先把入场停在开头再点（已被 `c3a343271` 取代，见「先红」）
- `c3a343271` 303 审查修正：入场中点卡的用例改为在页面脚本里停住入场动画
- `5f7aff227` 303 合并集成分支 rebuild/lanes-2026-10-01 的最新提交（476755173）
- `a6043de25` 303 报告与证据：入场用例三版的红验证与终版绿跑（`5f7aff227`）
- `d7648fa88` 303 注释：入场中点卡的偏差按实测写（约 4–5 px）
- `a44ead072` 303 合并集成分支 rebuild/lanes-2026-10-01 的最新提交（`97db8897e`）：之前的测试 SHA
- `2e2c595ed` 303 报告与证据：合并 97db8897e 后的检查与远端绿跑（a44ead072）
- `7f48c2d4d` 303 合并集成分支 rebuild/lanes-2026-10-01 的最新提交（`5dd098724`）：测试的 SHA（检查与远端绿跑都在它上面）
- 之后的提交只改报告与证据

## 结论

票 303 已做。进入结算页统计不可见；点已展开的成绩卡切换；展开时卡移到左侧 30u；面板内距 420 / 30 / 53 / 15 u；动效时长与缓动按官方（`getAnimations` 采样验证）；返回键（Esc、侧键、底栏「返回」）先收面板，面板没开才退出；成绩卡可用 Enter / Space 切换。

leader 对两件事做了裁定（详见「裁定记录」）：

1. `tests/46e-results-structure.spec.ts` 入场即断言两个统计标题可见，与票面第一条冲突。裁定：纳入本票，在歌名几何之后、断言之前先点卡（已改）。
2. 直方图 80u、热力图 300u 与官方的 250 不一致。裁定：这次不动，这两个值是票 43 先定的，另开票处理；本报告只注明。

审查（leader 转述「小改后通过」）要求的六条已改：几何常量删除；压暗断言改为 0.2，并由 e2e 读 `results-background-dim`；入场中点卡的 e2e（红验证见「先红」）；底栏返回收面板的用例；面板与压暗改 `linear()` 缓动；检查与 impeccable 的输出进证据目录。窗口大小改变时卡错位这次不改，见「旁支」。

## 核对（票面说法、代码、官方）

官方一律指 `pinned-b11b274d`。

| 项 | 官方 | 本仓 | 结论 |
| --- | --- | --- | --- |
| 默认隐藏 | `StatisticsPanel.cs:45` `StartHidden` | `results-statistics` 默认 `visibility: hidden` + `inert` | 一致 |
| 内距 | `:69-74` 左 = `EXPANDED_WIDTH + SIDE_PADDING * 2`（360 + 60）、右 30、下 15；上 `EXPANDED_TOP_LAYER_HEIGHT`（票面 53） | `.statistics-panel` 内距 420 / 30 / 53 / 15 u（`Results.svelte` 的 `.statistics-panel`） | 一致 |
| 项目流间距 | `:159` `Spacing = (30, 10)` | `.stat-items` 竖向 gap 10u；项外框 margin 5u，项间 5 + 10 + 5 = 20u | 一致（竖向） |
| 面板动效 | `:315` 淡入 350 ms OutQuint；`:323` 淡出 250 ms OutQuint | 同（缓动 `linear()` 采样 OutQuint，与卡的写法一致） | 一致 |
| 内容淡入 | `:212` `d.FadeIn(250, OutQuint)`：异步加载内容后的淡入（换成绩时用） | 内容同步挂载，展开只做面板淡入 | 不照做，理由：展开时内容已经在屏上，这段淡入不是展开的一部分 |
| 滚动容器 | `:145` `OsuScrollContainer(Vertical)` | `.statistics-panel` `overflow-y: auto` | 一致 |
| 项目（osu） | `OsuRuleset.cs:336-356`：Performance Breakdown（本站无 pp，不做）、Timing Distribution（`:341`）、Accuracy Heatmap（`:346`）、Statistics（`:351`，两列 AverageHitError、UnstableRate） | 判定分布、命中位置热力图、统计（两列） | 一致（去掉 pp） |
| 直方图高 | `OsuRuleset.cs:341` 项内 `Height = 250` | 80u（`Results.svelte` 统计图高，`:881` 注释写明是「本仓值」） | 不一致；leader 裁定本票不动，另开票 |
| 热力图 | `OsuRuleset.cs:346` 项内 `Height = 250` | 最宽 300u（票 43 `.scratch/rebuild/issues/43-wide-layout-parity.md:88` 保留了 300） | 不一致；leader 裁定本票不动，另开票 |
| 卡展开 | `ResultsScreen.cs:440-492`：卡 400 ms OutElasticQuarter 移到 x = 30；收起 250 ms 回位 | `moveCard`（Web Animations），缓动 `linear()` 采样 OutElasticQuarter | 一致 |
| 背景 | Gray 0.5 → 0.4 | 黑色遮罩 0.2（0.8 倍压暗，等价） | 等价 |
| 返回键 | `ResultsScreen.cs:427-436` 先关面板 | `requestBack()`（`Results.svelte`）；底栏 `results-back` 与 Esc、侧键同走它 | 一致 |
| 点击切换 | `ResultsScreen.cs:136`、`ScorePanel.cs:317-328` | 卡 `onclick={toggleStatistics}`；面板点空白处也收起（官方 `StatisticsPanel.OnClick`） | 一致 |

票面路径有误：票面写 `src/screens/resultsBack.ts`，实际在 `src/screens/results/resultsBack.ts`。我改的是这个文件的注释（说明面板在 `requestBack` 里先收），逻辑未动。

## 改动

- `src/screens/Results.svelte`：成绩卡改成 `role="button"`、`tabindex="0"`、`aria-expanded`，Enter / Space 切换；统计面板 `results-statistics`（默认隐藏）；背景压暗层 `results-background-dim`；`openStatistics` / `closeStatistics` / `requestBack`；面板滚动条与结算页同一套样式。
- `src/screens/results/StatisticItem.svelte`（新）：项的外框、标题、下划线、内容。
- `src/screens/results/statisticsPanel.ts`（新）：动效的时长、压暗终值（0.2）与缓动（`linear()` 采样：卡用 OutElasticQuarter，淡入淡出与压暗用 OutQuint），每条写了官方出处。几何不在这里，写在 `Results.svelte` 的 CSS 里，由 e2e 的等值断言守着。被删的几何常量与 `OUT_QUINT_CSS` 在全仓 `git grep` 里没有残留引用；`OUT_QUINT_CSS` 另有同名的本地常量（`src/screens/ResumeGate.svelte`、`tests/46i-dropdown.spec.ts`、`tests/49k-songselect-fold-corner.spec.ts`），不是这次删的那个。
- `src/app.css`、`design/_tokens.css`：新令牌 `--stat-underline`，两处同步（`src/designTokensSync.test.mts` 要求名字一致）。这两个文件不在票面列出的范围里，但改动只有一行令牌，不加就得在组件里写死颜色，所以在这里说明。
- `src/screens/results/resultsBack.ts`、`resultsBack.test.mts`：注释。
- 8 份 spec（票面 7 份加 leader 裁定纳入的 46e）与 `tests/303-results-statistics.spec.ts`（七条：原来的五条，加「底栏返回先收面板」与「入场中点卡」）。

### 修正（`fd357ecaf`）

绿提交之后读代码时发现：结算页入场时 `main` 带 `.enter` 的缩放（`translateY(12px) scale(0.98)`，`Results.svelte` 的 `results-enter`）。展开时如果用 `getBoundingClientRect` 量卡的静止位置，这段缩放会被算进去，卡最终偏约 5 px（实测，见下段）。改为布局坐标：静止位置用 `offsetLeft`（相对滚动区内边缘，不含变换），目标仍是 30u，两者同一参照。

本地复现：结算页出现后立刻点卡，入场中 `main` 的变换是 `matrix(0.982, 0, 0, 0.982, 0, 10.58)`；修复后卡左缘距滚动区内距 26.69 px，目标 26.66 px（u = 0.889）；入场走完后再点，结果相同（`c-results303/early-click.txt`）。修复之前（`16eb4dffe`）的代码上，这条偏差已经测出来了：两次远端红跑里，入场中点卡后卡的左缘分别在 35.58u（31.6 px，`be40888bb`）与 34.63u（30.78 px，`81e068b49`），目标 30u，偏差 5.6u 与 4.6u，约 4–5 px（远端红验证，见「先红」「远端」）。两次都把 `main` 停在缩放 0.98，但偏差的大小还取决于卡的位置，不能只由这一个缩放推出。此前按变换推算的「约 10 px」偏大，以实测为准；`Results.svelte` 里对应的注释也已按实测改为「约 4–5 px」（`d7648fa88`）。现在这一条由 303 spec 的「入场中点卡」守着。

## 先红

- `d7a093a94`：`src/screens/results/statisticsPanel.test.mts`（常量与缓动，未接线时红）；`tests/303-results-statistics.spec.ts` 五条：
  1. 进入结算页统计不可见；点卡展开，卡到左侧 30u，面板内距 420 / 30 / 53 / 15 u；收起后卡回到居中
  2. 动画：展开卡 400 ms、面板 350 ms；收起卡 250 ms、面板 250 ms；`t = 200 ms` 的卡位置与 `t = 175 ms` 的面板不透明度对得上官方公式
  3. Esc 先收面板，第二下才退出
  4. 成绩卡 Enter / Space 切换，`aria-expanded` 跟着变
  5. 统计项的几何：外框内距 5、圆角 10；标题左右 10、上 5、下 20；下划线高 2、距文字 4、左右各离外框 15；内容距下划线 20、上内距 45；项间 20
- 更正：红提交里项间距断言写的是 10u。官方结构是 5 + 10 + 5 = 20u，绿提交里把断言改成 20u（`statisticsPanel.test.mts` 与 e2e 第 5 条）。
- 远端红跑 `c-results303-red-3`（对 `d7a093a94`）：5 失败、0 通过，303 spec 的五条全部按预期红。失败都是统计面板还没接线造成的，不是测试本身的错：(1) 进入结算页时 `results-statistics` 数量为 0；(2) 动画用例对空元素读 `getAnimations`；(3) Esc 用例找不到面板；(4) Enter / Space 用例的成绩卡没有 `role="button"`；(5) 几何用例找不到面板。单测 `statisticsPanel.test.mts` 没有单独跑远端：`d7a093a94` 的树里没有 `statisticsPanel.ts`，导入即失败（读 git 树确认）。
- 审查修正（`2c958891e`）新增两条：「底栏返回先收面板」（面板开着时点 `results-back`，面板收起、结算页还在，再点才退出）；「入场中点卡」（点卡时 `main` 仍在 `.enter` 缩放，卡的左缘在 30u，±1u）。它在修正之前的代码（`16eb4dffe`）上要变红，分三版：
  - 第一版（远端 `c-results303-red-4`，临时提交 `aa38941b1`）：测试等结算页出现后才检查入场还在跑。七条全过，没有测出问题。由通过结果推断（不是实测）：点卡时入场已接近结束，缩放的偏差小于 1u。这一版没有守住修正，已改掉。
  - 第二版（`ffccf6cb0`；远端 `c-results303-red-5`，临时提交 `be40888bb`）：点卡前把 `main` 的入场动画停在开头（缩放 0.98）。在修正之前的代码上，前六条通过，这一条在最后的「卡的左缘应在 30u」断言失败：实测 35.58u（31.6 px），目标 30u（26.7 px），偏差 5.6u，约 5 px，就是要守住的那个偏差。但它仍靠测试等到的时机，入场可能已经走完；red-5 中没有出现，不保证。
  - 第三版（`c3a343271`，合并后为 `5f7aff227`；远端 `c-results303-red-6`，临时提交 `81e068b49`）：入场动画由页面脚本在 `animationstart` 时停在开头，不再靠测试抢时机；测试里仍确认它确实停在开头。这是最终版，红验证结果见「远端」。
  临时提交只在 `16eb4dffe` 上换了 spec；临时分支 `tmp303-entrance-red-5`、`tmp303-entrance-red-6` 已删，不属于本分支。

## 8 份 spec 的改动（票面 7 份加 46e；原值 → 新值 + 理由）

理由统一为：官方 `StatisticsPanel.StartHidden`（`StatisticsPanel.cs:45`），统计默认隐藏，点已展开的成绩卡才出现。每处的注释里也写着「303：」。共加了 14 处「先点卡」，分布在 8 份 spec 里（票面 7 份加 leader 裁定纳入的 46e）。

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
| `tests/46e-results-structure.spec.ts`（leader 裁定纳入） | `:202` 点卡、`:203` 断言面板可见 | 原：入场即断言 `getByText('Unstable Rate')`、`getByText('Average Hit Error')` 可见（统计随结算页出现即可见，无点击）→ 新：歌名几何断言之后先点 `results-card`，断言 `results-statistics` 可见，再做原来的两条断言；理由同上，官方 `StatisticsPanel.StartHidden`（`StatisticsPanel.cs:45`） |

## 视觉验证（三轮）

渲染方式：这一节的截图、逐帧与量滚动都在工作机上跑，脚本只给 `chromium.launch` 加了 `--no-proxy-server`，没有指定独显（没有走 `tools/local/gpu-adapter.mjs` 的 LUID）。本段没有核实它是否为 D3D11 独显渲染。这些结果只用于版式、构图与动效采样，不作为帧率或硬件渲染的证据。

这三轮截图与逐帧是在缓动改为 `linear()`（审查修正，见「改动」）之前拍的：旧写法是 `cubic-bezier(0.23, 1, 0.32, 1)`，新写法是对 OutQuint 采样的 `linear()`，两者近似同一条曲线，没有重拍。

- 第一轮：四个模式（osu、taiko、catch、mania，1280×720）各一对收起与展开的图（`c-results303/4mode-*.png`）；放大看判定分布的标题与下划线、成绩卡左栏、统计两列与中间的分隔线。没有要改的；720p 下 osu 的面板内容超出，需要滚动。官方也是 `OsuScrollContainer`（`StatisticsPanel.cs:145`），这是预期。
- 第二轮：量滚动。1280×720：内容 852 px、视口 638 px，超出 214 px；1920×1080：内容 1278 px、视口 957 px，超出 321 px。两者滚到底分别等于 `maxScroll`（`c-results303/measure-panel.txt`）。截图里看不到滚动条：Playwright 无头模式默认带 `--hide-scrollbars`（`playwright-core` 的 `coreBundle.js:42539`），`gutterPx` 为 0。这是截图环境，不是产品缺陷。下划线在 2u 落到半像素时粗细不一，颜色相同，不改。
- 第三轮：逐帧。卡、面板、压暗层的动画暂停到指定时刻截图：展开 0 / 100 / 200 / 300 / 400 ms，收起 0 / 125 / 250 ms（`c-results303/frames-*.png`）。卡在面板之上，面板随淡入出现，压暗随之变化，动作与叠放正确。这一轮里发现的入场中点卡偏差是读代码时注意到的（见「修正」），先用同样时机复现，再修复、再验证。
- impeccable `detect --json`：`src/screens/Results.svelte`、`src/screens/results/StatisticItem.svelte`、`src/app.css`、`design/_tokens.css` 均无结果（`[]`）。审查修正后重跑，结果存为证据 `c-results303/impeccable-detect.json`。`d7648fa88` 只改了 `Results.svelte` 的一行注释，之后又重跑一次：退出码 0，stderr 为空，结果仍为 `[]`。对不存在的路径，detect 退出码为 1 并警告 `cannot access`，所以这里的 `[]` 表示读到了文件、没有发现问题。

## 检查

- `npm run check`（`7f48c2d4d`，测试的 SHA）：退出 0。`svelte-check` 0 errors、0 warnings；单测 9606 项，9605 通过、1 项跳过（既有，本票没有新增 skip 标记）、0 失败；node 测试 9 通过、0 失败。输出末尾见证据 `c-results303/npm-check-tail.txt`。合并 305 之前（`a44ead072`）的同一套检查为 9602 项、9601 通过，多出的四项来自集成分支带入的 305 测试（`logoVisualiser.test.mts` 新增 4 个 `test(` 调用、无删除，是这段改动里唯一改动的单测文件）；`5f7aff227`、`ffccf6cb0`、`2c958891e` 上的检查也是退出 0。

## 远端（<remote-runner>）

- 红：`c-results303-red-3`，提交 `d7a093a94`（先红提交）。结果：chunk 1 rc=1，5 失败、0 通过，即 303 spec 的五条都按预期失败（见「先红」）。在 GPU 上跑（NVIDIA GeForce RTX 4090 D，WebGL 检查通过）。
- 绿：`c-results303-green-3`，提交 `<pruned>`（合并集成分支 `<pruned>` 后的那次提交；之后已有新提交），303 spec 与 7 份 spec 加 46e，共 9 个文件。结果：rc=0，56 通过、2 跳过、0 失败（13.6 分钟）。两条跳过是 46e 的「视觉取证」用例，按其既有条件只在设了 `OW_46E_SHOTS` 时跑，不是本票新增。在 GPU 上跑（NVIDIA GeForce RTX 4090 D，WebGL 检查通过）。
- 范围：`c-results303-scope-4`，提交 `<pruned>`，46h。结果：rc=0，9 通过、0 失败（4.1 分钟）。22:44 投递，远端槽位排了约 44 分钟，23:28 起跑；没有撤到工作机。在 GPU 上跑（同上）。
- 终版的证据（测试 SHA `7f48c2d4d`；之后的提交只改报告与证据）：
  - 红：`c-results303-red-6`，提交 `81e068b49`（`16eb4dffe` 加终版 303 spec 的临时提交，分支已删；它的 303 spec 与 `7f48c2d4d` 上的相同）。rc=1，6 通过、1 失败：失败的是「入场中点卡」，最后的断言「卡的左缘应在 30u」，实测 34.63u（30.78 px），目标 30u（±1u）；此前的入场前置断言都通过。其余六条在修正之前的代码上也通过，与预期相符。GPU 检查同上。
  - 绿：`c-results303-green-9`，提交 `7f48c2d4d`（同一 SHA，新标签重投）。rc=0，58 通过、2 跳过、0 失败（14.1 分钟）。303 的七条与 46a 的 lang 用例都通过。在 GPU 上跑（NVIDIA GeForce RTX 4090 D，WebGL 检查通过）。
  - 绿：`c-results303-green-8`，提交 `7f48c2d4d`（合并集成分支 `5dd098724` 后的第一次绿跑）。rc=1，57 通过、1 失败、2 跳过（15.8 分钟）。失败的是 46a 的「index.html 的 lang 是 zh-CN」，不在 303 的清单里：它的 `page.goto('/')` 在 30 秒内没等到 `load` 事件，断言没有执行。303 的七条都通过。判定：一次超时，同一 SHA 的 green-9 未复现，根因未查明。这条用例在 green-9 里用时 858 ms，在 `a44ead072`（合并 305 之前的 green-7）里用时 917 ms，所以从这两个数看不出 305 让首次加载变慢；green-8 的 35.0 s 是孤立的。推测是远端 CPU 满载时的首次加载，这是推测，没有实测。`BootPrecompile.svelte` 在 305 里的改动只是把画布常量换成 `LOGO_CANVAS_EXTENT`，没有增加启动时的工作。见「范围外发现」。
- 中间结果（已被后续提交取代，不作为最终证据）：
  - 绿：`c-results303-green-7`，提交 `a44ead072`（合并 `97db8897e` 后、合并 305 之前的测试 SHA）。rc=0，58 通过、2 跳过、0 失败（14.1 分钟）。303 的七条全部通过（逐条核对）。
  - 绿：`c-results303-green-6`，提交 `5f7aff227`（9 个文件：303 spec、local-scores、7 份 spec 加 46e）。rc=0，58 通过、2 跳过、0 失败（14.2 分钟）。303 的七条全部通过（逐条核对了日志）；46e 的 2 条跳过是「视觉取证」用例，同上。
  - 红：`c-results303-red-5`，提交 `be40888bb`（第二版入场用例，同样的临时提交做法）。rc=1，6 通过、1 失败，同一条断言，实测 35.58u（31.6 px）。
  - 红：`c-results303-red-4`，提交 `aa38941b1`（第一版入场用例）。7 通过、0 失败。这一版没有守住修正，不作为红验证。
  - 绿：`c-results303-green-4`，提交 `2c958891e`，rc=0，58 通过、2 跳过（13.9 分钟）；`c-results303-green-5`，提交 `ffccf6cb0`，rc=0，58 通过、2 跳过（13.9 分钟）。两者之后都有新提交（第二版入场用例、合并），所以只作为中间结果。

本段的 e2e 结果全部来自远端 GPU runner（上面写明的显卡）；工作机上没有跑过 e2e。截图、逐帧与量滚动在工作机上跑，渲染方式写在「视觉验证」一节。

以下几次没有结果，不作为证据：`c-results303-red-1` 在上传 bundle 时卡住，被手动结束；`c-results303-red-2` 在检出并准备依赖后以退出码 2 结束，没有进入测试，按 leader 的传输修复说明改用新标签 red-3 重投；`c-results303-green-1`、`scope-2`（`16eb4dffe`）与 `green-2`、`scope-3`（`fd357ecaf`）在修复后要换 SHA，已撤掉；`green-3` 与 `scope-4` 在 `889495899` 上的首次投递，合并集成分支后换成 `<pruned>` 重投。三个任务的汇总会写到工作机的 `<gate-dir>/<标签>.log`，逐块结果在同目录的 `<标签>-<k>.log`。

## 受影响的面

- 7 份 spec 与 46e 中共 14 处「先点卡」，见上表；这些测试的标题没有改。
- `tests/303-results-statistics.spec.ts` 七条（五条原有，加「底栏返回先收面板」与「入场中点卡」）与 `src/screens/results/statisticsPanel.test.mts`（三条：时长、压暗终值 0.2、缓动采样；几何由 303 spec 的等值断言守着，单测不再拿常量对自己的字面量）。
- `tests/46e-results-structure.spec.ts`：纳入本票（leader 裁定），已改，见上表。改动前（未点卡）的两条统计标题断言在默认隐藏的面板上会失败，这是读代码的判断，没有单独跑过远端红验证；改动后的结果在远端 `c-results303-green-3` 与 `c-results303-green-6` 里：46e 的 5 条通过，2 条视觉取证按 `OW_46E_SHOTS` 跳过。
- `tests/46h-results-statistics.spec.ts`：只在 `:421` 的注释里提到统计区。它的断言读的是卡上的三行数字（`results-stats`，在 `Results.svelte` 的卡内，不在面板里），面板隐藏不影响它。这一条原先是读代码的判断；远端 `c-results303-scope-4`（`<pruned>`）：9 通过、0 失败，已确认。
- 样式与令牌：`--stat-underline`（`app.css`、`design/_tokens.css`）；`.card` 与 `.results-scroll` 增加了定位。
- 其余引用统计区文字或 testid 的 spec：对 `Unstable Rate`、`Average Hit Error`、`results-timing`、`results-heatmap`、`results-histogram`、`results-unstable`、`results-average`、`判定分布`、`命中位置热力图`、`results-statistics`、`results-stats-` 做过全仓 `git grep`，只有上面这些文件；另外没有任何 spec 选中被删掉的 `.stats-area` 或结算页的 `.panel`。
- 集成分支自 `<pruned>` 之后带入的 40 个提交：`<pruned>` 到 `476755173` 之间 15 个（含 307 的 F6 代码、选歌页与 i18n 的改动）；`476755173` 到 `97db8897e` 之间 9 个（多为 270、288 的诊断与 `.scratch` 票面，另有 `tools/local/README.md` 一处文档）；`97db8897e` 到 `5dd098724` 之间 16 个（含 305 的 logo 频谱代码与 spec、`BootPrecompile.svelte` 的一处改动）。它们与本段改动的文件无交集，合并无冲突；它们自己的 spec 不在本段的远端清单内，本段没有跑。本段对测试 SHA `7f48c2d4d` 跑了 `npm run check` 与 9 文件远端绿跑（绿跑两次，第一次的一个 46a 超时同 SHA 重跑通过，见「远端」）。

## 裁定记录（leader）

1. **46e 纳入本票。** 原来的问题：`tests/46e-results-structure.spec.ts` 入场即断言 `getByText('Unstable Rate')`、`getByText('Average Hit Error')` 可见，与票面第一条冲突。裁定：纳入本票，在 `:202` 先点 `results-card`，`:203` 断言 `results-statistics` 可见，并把 46e 加进远端清单。已改，原值与新值见「7 份 spec 的改动」表。
2. **直方图与热力图的高度不动。** 官方两项都是 `Height = 250`（`OsuRuleset.cs:341`、`:346`）；本仓直方图 80u、热力图 300u，这两个值是票 43 先定的（`Results.svelte:881` 注释写明是「本仓值」；`43-wide-layout-parity.md:88` 保留了 300）。裁定：本票不改，另开票处理，本报告只注明。按这个裁定，这两项在本票里仍与官方不同，是留待另一张票处理的差异，后果是 osu 的面板比官方更长，1280×720 下滚动更多。

## 范围外发现

- 直方图 80u、热力图 300u 与官方 250：leader 裁定另开票处理（见「裁定记录」）。集成分支上已有票 323 接手（`.scratch/rebuild/issues/323-results-chart-heights-official.md`，状态 needs-triage）。
- 票面的 `src/screens/resultsBack.ts` 路径不存在，实际在 `src/screens/results/`（见核对）。
- 工作机上的浏览器锁（`tools/local/shot.mjs` 使用的 `ow-browser.lock`）被另一段的 node 进程持有，自 06:57 起一直存在，本段的截图因此排队约一小时。请 leader 确认那段是否还在用。
- 46a 的「index.html 的 lang 是 zh-CN」在远端 `c-results303-green-8`（`7f48c2d4d`）里一次超时：`page.goto('/')` 在 30 秒内没等到 `load`，断言没有执行。同一 SHA 的 `green-9` 通过（该用例在 green-9 里用时 858 ms，合并 305 之前的 green-7 里为 917 ms）。原因未查明，推测是远端 CPU 满载时的首次加载，不是本票的改动。请 leader 判断是否开票。

## 旁支

- 官方 `StatisticsPanel.cs:212` 的 250 ms 淡入是异步加载内容后的淡入，本仓不做（见核对）。如果以后有换成绩的入口，这一段才有用。
- 下划线 2u 在非整数 u 的分辨率下粗细不一（亚像素），颜色没问题，不改。
- 改窗口大小时卡会错位（审查第 6 条）：展开后改窗口尺寸，卡的位置不随之重算。这次不改，记在这里。

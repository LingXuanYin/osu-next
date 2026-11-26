# c-perf3（140）实现报告

分支 `impl/c-perf3`，起点集成分支 `02de35d3`，交付前并入 `2e9eadbc`（含 136）。远端读数全部是 4090（Linux + NVIDIA，60 Hz），改前改后同一时段成对投；本机读数是 RDP 会话下的 4060（D3D11 硬件，rAF 约 32 Hz）。
证据在同名目录 `c-perf3/`：`remote/<标签>/`（先红与改后的采样 JSON、用例汇总）、`measure/`（成对量帧 spec、汇总、二分）、`trace/`（远端冷浏览器 trace 的长帧摘要与分析脚本）、`shots/`（改前改后截图与逐像素差）、`local/`（本机 `--gpu` 读数）、`unit/`、`impeccable.txt`、`check-tail20.txt`。

新 spec：`tests/140-perf-round3.spec.ts`（A、A2、B、C 四条）。先红在临时分支 `tmp/c-perf3-red`（基点 + 只加 spec，最终版 `c9828817`），不并入。量帧与诊断用的 spec 只在临时分支上（`tmp/c-perf3-m-*`、`tmp/c-perf3-bis-*`、`tmp/c-perf3-diag`），内容抄在 `measure/`、`trace/`。

## 结论一览

| 条目 | 处置 | 先红用例 | 改前 → 改后 |
|---|---|---|---|
| 1. C-06 剩余（过渡屏两列滑入） | 做了 | A | 主线程忙等 600 ms 期间：截屏流里提示卡**一直停在屏外**（36 帧全认不出卡片）→ 卡片照常滑入（右缘 63→130 px 逐帧单调右移，远端与本机都是） |
| 2. 设置页预挂载的长任务 | 做了 | B | 主菜单出现后最长任务 155–267 ms → 69–94 ms（远端 ×3） |
| 3. 片头开场着色器预热 | 做了 | C | 片头 el 250–400 段的大帧 80–120 ms → ≤ 45 ms（远端冷浏览器 ×3 各两轮） |
| 4. 成对重测 | 测了，没改产品 | — | 见下「第 4 项」。确有回归的三处（主菜单展开、有内容时进选歌页、确认框）都落在 GPU 光栅上，主线程空闲，已二分到并入点，交回 leader |

远端改后 `c-perf3-green3`（`fd3dbbdc`，×3）12/12；先红 `c-perf3-red4`（`c9828817`，×3）9 红 3 绿，绿的 3 条是 A2（守护曲线，旧代码本来就对，不算先红）。本机 `--gpu` 4/4。

## 1. C-06 剩余：两列改成合成器动画

核对：成立。124 交回的两段主线程任务（过渡屏帧回调里挂 `Gameplay` 282 ms、Pixi 初始化 188 ms）正落在左列提示卡与右栏 750 ms 起的滑入前后；两列原先每帧由主线程写 `--loader-card-offset` 等变量驱动，主线程一卡就停住。官方 `PlayerLoader.cs:549-564` 在后台线程 `LoadComponentAsync`，过渡屏动画不受影响。

做法：
- 新 `src/screens/loader/loaderSideTracks.ts`：把 `loaderVisualAt`（唯一一份曲线，`PlayerLoader.cs:375-376,622-629,663-666`）按 10 ms 采成关键帧，起两条只动 `transform` / `opacity` 的 Web Animation（`fill: both`、关键帧间线性）。一段对应时间轴上的一段：入场（0 → 1250 ms，重开 0 → 500 ms，快速重开是常量），或放行 / Esc 之后的退场（放行时刻起 600 ms，从那一刻的当前值起退）。窄视口左列在纵向流里不横移，只淡入。
- 时钟：测试注入了过渡屏时钟（手动 / 快进）时动画暂停、每帧定位到时钟给的时刻（快进与定格照旧，存量 16b/16d/16e 不受影响）；真实时钟下动画在文档时间线上自己走，偏差超过 50 ms 才重新定位。判定在 `sideTrackSync`（纯函数）。
- `PlayerLoader.svelte`：挂载时建、`beginExit` 时换成退场段、每帧 `sync`、窄宽切换时重建、卸载时取消；CSS 变量照写（存量 spec 读它们）。`injectableClock.ts` 加 `injectableClockInjected`，`loaderClock.ts` 加 `loaderClockInjected`。
- 单测 `loaderSideTracks.test.mts` 9 条，期望值是官方曲线的手算值（如 1000 ms 时横移 −0.5^5 = −0.03125、透明度 0.75；OutQuint 起步最陡处线性插值误差 < 0.003）。先红：模块不存在（`unit/red-unit-sideTracks.txt`），改后 9/9。

判据（A）：卡片涂成品红，过渡屏时钟到 600 ms 时在 rAF 回调里忙等 600 ms（盖住滑入的前一大半，模拟挂游玩屏 + Pixi 初始化），CDP 截屏流逐帧量卡片右缘。旧代码 36 帧全是 `null`（卡片在屏外、透明度 0），新代码长任务后半段 63→130 px 逐帧右移。
A2：手动时钟定格在 700 / 760 / 800 / 900 / 1000 / 1300 ms 读计算样式，横移与透明度对官方手算值误差 < 0.006（列宽取整到像素约 0.002）。
本机 `--gpu`：截屏流 30 ms 一帧，长任务期间右缘 73→91→105→…→130（`local/art/A-compositor-slide.json`）。

截图三轮（亲眼看过）：
1. 手动时钟定格 800 / 1300 ms，宽屏（DPR 2 整屏）与窄屏 360×640：卡片、右栏位置与透明度与改前一致。
2. 元件级（`.loader-cards`，DPR 2）700 / 800 / 1300 ms 与改前逐像素相同（diff 0），900 / 1000 ms 有 120–420 个像素差（关键帧插值与逐帧写变量在亚像素上的差），肉眼分不出（`shots/before|after-wide-t900-cards.png`、`before-after-pixel-diff.txt`）。
3. 远端截屏流长任务正中那一帧：改前（`before-remote-screencast-stall-mid.png`，350 ms 卡顿那一版）卡片停在半路、半透明；改后卡片已到位。

窄屏截图里右栏（视觉设置组）与Source / Mapper行重叠，改前改后一样，是 49z 的窄视口版式，不是本段引入的，记在范围外。

## 2. 设置页预挂载分片

核对：成立。远端改前主菜单出现后有一段 155–267 ms 的长任务（`remote/c-perf3-red4/B-menu-longtasks.json`：八个分区在同一刻 3770 ms 挂上）。

做法：`SettingsScreen.svelte` 先挂外壳（侧栏、页头、搜索条），八个分区按官方顺序各用一个 `requestIdleCallback`（超时 200 ms：选歌页一直有动画，浏览器很少报空闲，靠超时推进，八个分区最迟约 1.6 s 挂齐，与改前整份挂载的 2 s 超时相当）挂一个；抽屉一展开就把没挂的分区一次挂齐。官方 `SettingsPanel.cs:181-185` 分区本来就是推迟 200 ms 后 `LoadComponentsAsync`。`App.svelte` 的预挂载段没有改（它仍在片头之后空闲时挂外壳）。
读数：改后分区在 3851–4260 ms 之间逐个挂上，主菜单出现后最长任务 69 ms（×3：69–94 ms）。抽屉第一次打开的长任务由 123 / 124 的存量 spec 覆盖（见回归）。

## 3. 片头开场着色器预热

核对：成立。126 之后片头里的预热环自己在 el 283–400 编译（远端 80–120 ms 一帧，「wel」出现之后）。远端冷启动 trace（`trace/intro-longframes.txt`）同时显示：片头挂载之前那段（脚本加载完到片头第一帧）主线程本来就有 200–270 ms 黑屏，GPU 进程里还有 `FillRRectOp` 等别的首编。

做法：`index.html` 在应用脚本加载之前画一个同结构的环（同样的 `stroke-dasharray` 与描边，240 px，描边色 = 页面底色，`z-index: -1`），`main.ts` 挂上应用、再画两帧后摘掉。片头里原来的预热环保留（兜底）。
读数（远端冷浏览器，C 用例每次两轮，×3）：开场段（片头时钟起步到 600 ms）的大帧改前 80.5 / 119.6 / 83.7 ms，改后 29–45 ms。片头时钟起步之前的那一个 170–270 ms 间隔改前改后都在（屏幕是黑底，还没有任何内容），没有消掉，见范围外。

## 4. 成对重测与诊断

方法：同一份量帧 spec（`measure/140-measure.spec.ts.txt`）配三份产品代码，同一时段远端各 ×3：`16497609`（117–124 的共同起点）、`02de35d3`（本段起点）、本段改后。记 rAF 帧间隔、LoAF（脚本归因、渲染起点）、longtask。逐次读数 `measure/m1-summary.txt`。变差的几项再二分到各票并入点（`measure/bisect-summary.txt`），并录冷浏览器 trace（`trace/*-longframes.txt`）。

| 项 | 起点 → 本段起点 → 改后（max，×3） | 结论 |
|---|---|---|
| 121 发现 5：恢复倒数门起步 | 50 / 50 / 66.7 → 66.7 ×3 → 66.6–66.7 | 起步那一帧多一帧（50 → 67 ms），LoAF 66–79 ms、无脚本、渲染起点在 60–71 ms：等合成 / 光栅。trace 里是两次 14–18 ms 的首编。差一帧，没有可改的主线程成本；本段没改 |
| 118：通知 × 甩出 | 0 个长帧 → 每次一帧 50 ms → 同 | 确有，三次都是一帧 50 ms（点击后约 55 ms），LoAF 无 ≥ 5 ms 的脚本。trace 里有一次 18 ms 首编。量级一帧，没改 |
| 118：Shift+Delete 确认框 | 66–100 → 83–117 → 83–117 | 二分到 118 并入（`0bbbc732`）多 ~20 ms，渲染起点晚、脚本 9 ms：确认框弹入动画的光栅。票面说的 156 ms 没复现 |
| 118 / 117：主菜单展开、点 logo 后 | 133–250 → 317–417 → 183–400 | **确有回归**，二分到 117 并入（`6ee20dbb`）从 150–267 跳到 283–341 ms。LoAF 脚本 0、渲染起点在帧末：主线程空闲，在等 GPU。trace：GPU 主线程 `DoEndRasterCHROMIUM::Flush` 117 ms 一段、70 ms 一段，夹着 20–40 ms 的首编（`trace/menu-expand-longframes.txt`） |
| 117：A-02 悬停 logo | 100–117 ×3 → 100 ×3 → 100 ×3 | 起点就有，不是回归。指针进入后约 350–440 ms 一帧 100–120 ms，LoAF blocking 60–67 ms 但没有可归因脚本 |
| 120：B-02 换集合 | 33–83 → 17–117 → 17–133 | 波动大，三组区间重叠，测不出差别 |
| 120：B-04 按开始 | 383–450 → 217–250 → 250–267 | 124 已改善（F-01），本段持平 |
| 120 / 118 / F-04：有内容时主菜单 → 选歌页 | 67–83 → 250–300 → 250–300 | **确有回归**，二分到 120 并入（`78957397`）从 67–117 跳到 250 ms。渲染起点在帧末、脚本 9 ms；trace：GPU 主线程 197 ms 的光栅任务。就是 120 报告里查到的「左侧楔形区第一次当独立合成层光栅」（关掉 `.ss-col-left` 的滑入就没有） |
| F-04 真实谱面库（本机 `test_map` 三份） | — | 本机 32 Hz：改前 / 改后 max 62 / 62 ms、LoAF 脚本 39–63 ms，测不出差别（`measure/local-F04-F06-summary.txt`） |
| F-06 DPR 1.5 滚轮 | 远端 50–117 → 67–100 → 67–83 | 远端用审计条件没复现 240 ms 的起手冻结。本机真实谱面库两轮：改前一次 62 ms、**一次 2063 ms**，改后 93 / 32 ms；只出现一次，不能下结论 |

三处确有回归的都是 GPU 光栅成本（主线程空闲），来自 117 / 118 / 120 新增的动画与合成层。要压掉得逐层关掉对照（120 报告的做法）定位到具体元素，再决定预光栅、缩小合成层或改动画属性。本段没有改，交回 leader 定是否开票。

## 受影响面

改到的模块：`PlayerLoader.svelte`（所有进游玩、重开、看回放的过渡屏）、`LoaderSettingsColumn.svelte`（注释）、`SettingsScreen.svelte`（分区挂载时机）、`index.html` 与 `main.ts`（启动）、`injectableClock.ts` / `loaderClock.ts`。

远端回归（`fd3dbbdc`）：
- A 组 `c-perf3-reg-a1`：16b-loader-flow、16b-loader-audio、16d-restart-loader、16e-loader-settings、37b-background-video、46c-scaling-chain、49z-loader-right-column-scale、124-ux-perf、121-ux-play-around、48m-results-retry-restart、43q-songselect-background、120-songselect-ux、46a-a11y、119-intro-rhythm、125-intro-logo-flash、126-intro-cold-frames、05e-shared-logo-handoff、05b-main-menu-routing。结果见下「回归结果」。
- B 组 `c-perf3-reg-b1`：123-settings-drawer、32c、32d、32f、32b、49y、50d、50e、46i、39l、09b、33a、41-first-run、44e、05b-main-menu-overlay-gating、117、118、17e、46f、10b、32e、48v、50f。
- 设置抽屉相关 spec 有 68 份（`git grep settings-screen|settings-section-`），B 组是其中直接读分区 / 抽屉内容的；全仓回归请 leader 跑。

### 回归结果

- A 组：183 过、1 跳过、0 红。
- B 组：259 过、3 红：
  - `46i-dropdown:162`、`:721`（设置抽屉里下拉菜单的翻转与左缘）：**起点 `02de35d3` 上同样红**。成对复跑 ×3：起点 5 / 6 红、本段 6 / 6 红，断言相同（`前提：菜单在触发器下方`、`菜单左缘在视口内 −44 px`）。不是本段引入的，见范围外。
  - `41-first-run:239`：`page.getByText('Prefer metadata in original language')` 全页找，撞上预挂载抽屉里的同名项（严格模式）。成对 ×5：起点 5 / 5、本段改前 5 / 5、改后 5 / 5 都绿，是间歇的；用例本身找得太宽，改成限定在向导当前步骤里找（`<pruned>`），产品不改。
- 并入 `2e9eadbc`、分区超时改为 200 ms 之后（`<pruned>`）：140、123、124、32c ×3，`c-perf3-final1` **144 / 144**。这一轮 B 的分区在主菜单出现后 117–323 ms 内逐个挂齐，最长任务 68 ms。

## 范围外发现

1. **主菜单展开 / 点 logo 后的长帧（117 引入）**：远端 max 150–267 → 283–341 ms，二分到 `6ee20dbb`。主线程空闲，GPU 主线程光栅 70–117 ms 一段（`trace/menu-expand-longframes.txt`）。官方没有对应（自绘 GL）。建议开票逐层关掉对照定位。
2. **有内容时进选歌页的长帧（120 引入）**：67–117 → 250–300 ms，二分到 `78957397`，GPU 主线程 197 ms 光栅（`trace/menu-to-select-longframes.txt`）；120 报告已定位到 `.ss-col-left` 滑入的首次合成层光栅，那张票只记了「首次开销」，没有开票处理。
3. **确认框弹入多 ~20 ms（118 引入）**：66–100 → 83–117 ms，同样是光栅。量级小，可并入 1。
4. **`46i-dropdown:162`、`:721` 在集成分支 `02de35d3` 上就红**（远端 ×3 起点 5 / 6 红）：设置抽屉里 HUD 可见性下拉在 `scrollIntoView({ block: 'start' })` 之后菜单翻到了上方、`:721` 菜单左缘 −44 px。很可能与 F-02 推屏只平移（124，抽屉推屏改成 transform）有关，本段没查。
5. **过渡屏窄视口（360 × 640）右栏与Source / Mapper行重叠**：改前改后一样（`shots/before|after-narrow-t900-full.png`），49z 的纵向版式在内容区高度不够时互相压住。
6. **片头挂载之前的 170–270 ms 黑屏间隔**：远端冷浏览器每次都有，trace 里是 `PendingScriptFinished` 454 ms 一段（脚本求值 + 首次布局），夹着一次 `FillRRectOp` 首编约 108 ms（`trace/intro-longframes.txt`）。屏幕上是黑底，没有动画可卡，但启动到片头第一帧被推迟；要压得拆启动脚本或把那次首编也挪进 `index.html`。

## impeccable

`PlayerLoader.svelte`、`LoaderSettingsColumn.svelte`、`index.html`：`[]`。`SettingsScreen.svelte`：两条 `bounce-easing`（`:1996` 侧栏选中条、`:2371` 开关 nub），都是存量代码、本段没碰；照官方保留：`SidebarIconButton.cs:125` `OutElasticHalf`、`Nub.cs:170-171` `OutElasticHalf`。

## check

并入 `2e9eadbc` 之后 `npm run check` 退出 0，单测 9552 / 9552（`check-tail20.txt`）。

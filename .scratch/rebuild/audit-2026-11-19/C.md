# 模块 C 复查（游玩前后：过渡屏、跳过按钮、暂停 / 失败、恢复确认门、结算页）

- 复查对象：集成分支 `rebuild/lanes-2026-10-01` 的 `2c308a56`。
- 方法：沿用 2026-11-16 审计的一次性 spec（取自 `af4f4368`），换了新的选择器，补了几样采样：倒数门三模式、点击门光标缩放与变色、结算底栏的按下与拖出、截屏流、Esc 退场逐帧。spec 存档在 `<repo>/.tmp/recheck-2026-11-19/C/method/`。
- 跑在哪里：
  - 远端 RTX 4090 D 跑了 4 批，标签 `recheck-C-1..4`，产物拷到 `<repo>/.tmp/recheck-2026-11-19/C/remote-1..4/`。
  - 本机 `--gpu`（RDP，rAF 约 32 Hz）跑了过渡屏的 L1 / L4，产物在 `.../C/local/`。
  - 另在本机同一时段做了一组成对冷跑：原审计时的树 `af4f4368` 与 `2c308a56` 各 ×3，产物在 `.../C/local-base/` 与 `.../C/local-pair/`，日志在 `method/pair-*.out`。
- 截图：DPR 2，每张都亲眼看过。
- 收尾：临时分支 `tmp/recheck-C` 与临时 worktree 已删。

结论：11 条中 **10 条已修**，**1 条部分**（C-06，剩余部分归 247，该票未关），未修 0 条，裁定保留 0 条。新发现 2 条：中 1、低 1，两条都是过渡屏主线程阻塞的表现，建议并入 247。

## 1. 复核表

| 编号 | 标题 | 状态 | 证据 | 说明 |
|---|---|---|---|---|
| C-01 | 结算页 Esc / 侧键无反应 | 已修 | `<repo>/.tmp/recheck-2026-11-19/C/remote-3/R1-results-back-keys.json`；`<repo>/.tmp/recheck-2026-11-19/C/remote-3/R1b-results-mouse-back.json` | Esc 后结算页以 `results-leaving` 线性淡出（0.833 / 0.666 / 0.5 / 0.333 / 0.167 / 0，约 90 ms），回到选歌页。在成绩卡上派发 button 3，同样回到选歌页。另有一处：选歌页在 Esc 后约 200 ms 才开始淡入，官方是同帧 300 ms OutQuint（`SongSelect.cs:671-675`）。这是 129 的淡入延后，204 关票时 leader 写明保留（原因是冷档着色器首编，见 142），不另报 |
| C-02 | 总分 / 准确率数字挤成一团 | 已修 | `<repo>/.tmp/recheck-2026-11-19/C/remote-3/R2-1920x1080-card.png`；`.../remote-3/R2-1280x720-full.png`；`.../remote-3/R2-1024x768-full.png` | 三档视口下「203,354」的每个字形都分开，逗号不再钻进相邻数字；「62.50%」的小数点两侧有空白，读作 62.50% |
| C-03 | 倒数门只有小黄字 | 已修 | `.../remote-2/P2-{mania,taiko,catch}-countdown-{60,300,1000,1700}.png`；`.../remote-2/P2-*-countdown-rows.json`；`.../remote-2/P2b-countdown-changes.json` | 三个模式都有外圆、内盘、进度环与居中的数字，内盘有弹出动画，每档有缩放与脉冲。mania 在点击后 226 / 909 / 1576 ms 换档，2271 ms 放行，官方是 200 / 867 / 1533 / 2200，差约一到两帧（远端并行负载）。整门透明度 1 → 0.733 → 0.467，与 0.2 + 0.8·n/3 一致。门的中心与尺寸：taiko 在游玩带中心（y 296，直径 187.5 = 带高）；catch 0.975 单位 × 200 = 195，中心 y 396；都与 `resumeCountdownLayout` 的推导一致 |
| C-04 | osu! 门里按 Z 不放行 | 已修 | `.../remote-4/P1-pause-rows.json`（`afterZ: "playing"`） | 指针停在光标上按 Z 即放行，光标放大到 2，门以 500 ms OutQuint 淡出。第二轮用鼠标点击光标也放行（`afterClick2: "playing"`） |
| C-05 | 悬停与键盘选中同时亮；移出后仍选中 | 已修 | `.../remote-2/P1-pause-button-states.json`；`.../remote-2/P1-pause-buttons-hover-retry.png` | 悬停「重试」再按 ↓：只有「退出」亮（glow 1、色块 1152 px），「重试」仍在 :hover，但 glow 0、色块 1024 px。鼠标移出菜单后三项都不选中，也没有焦点环 |
| C-06 | 过渡屏约 0.65 s 卡住，卡片一下跳到半路 | 部分 | `.../local/L1-screencast.json` 与 `.../local/L1-sc-0{29..34}-*.jpg`；`.../remote-1/L1-loader-summary.json`；`.../remote-1/L1-sc-0{11..18}-*.jpg`；`.../local-base/` 与 `.../local-pair/` | 卡片与右栏的滑入已改为合成器动画（`getAnimations` 读到两条 1250 ms 的 WAAPI 动画，140）。截屏流里，主线程长任务期间卡片仍逐帧移动，不再从屏外跳到半路。没修完的是主线程驱动的部分，即元数据淡入、加载圈、logo：本机成对冷跑最长帧 137–169 ms（基线 163–233 ms），远端最长 566 ms，这期间这几样照样停住。247（「过渡屏期间有 300–617 ms 的长帧」，ready-for-agent）就是这一截。见新发现 N1、N2 |
| C-07 | 点击门提示字小且靠上；门与光标硬切 | 已修 | `.../remote-4/P1-pause-rows.json`；`.../remote-2/P1-resume-gate-full.png`；`.../remote-2/P1-resume-gate-early.png`；`.../remote-4/P1-resume-after-click-120.png` | 提示字：字号 45 px、字距 7.5 px、top 302.4 px，即游玩区单位 1.5 × 30 / 5，位置在游玩区 0.4 处，与 `ResumeOverlay.cs:56-68` 一致。门 0 → 1 逐帧落在 500 ms OutQuint 上。光标 4 → 1 缩回，约 1 s 走完；悬停时 #ffa500 → 白（400 ms）；放行时放大到 2，同时门 500 ms 淡出。门期间菜单光标收起（html cursor: none），游玩光标显示（128） |
| C-08 | 结算底栏无悬停 / 按下反馈 | 已修 | `.../remote-3/R2-bottom-bar-{rest,hover-retry,pressed-retry}.png`；`.../remote-3/R2-bottom-face-states.json` | 静息时回放 / 重试为暗绿底，返回为 Gray4 底，圆角可见。悬停「重试」时加亮层 opacity 1，截图里明显变亮。按住 500 ms 时内容缩到 0.78（目标 0.75）。拖出后松开会回弹，不触发重试 |
| C-09 | 「加载已暂停」层一帧消失 | 已修 | `.../remote-1/L4-blocked-summary.json`；`.../local/L4-blocked-summary.json` | 撤层后透明度连续衰减到 0：远端 0.68 → 0 约 420 ms，本机 0.556 → 0 约 400 ms，形状符合 500 ms OutQuint 的尾段 |
| C-10 | 过渡屏标题粗体 700 | 已修 | `.../remote-1/L2-{1280x720,1920x1080,1024x768}-fontweights.json`；`.../remote-1/L2-1280x720-metadata.png` | 三档视口下 `.loader-title` 都是 400，与艺术家一行同为常规体 |
| C-11 | 失败层 Tab 跑出对话框 | 已修 | `.../remote-2/P3-fail-rows.json` | 连按 Tab ×5：fail-retry → fail-quit → fail-save-button → fail-retry → fail-quit。再按 Shift+Tab ×2：fail-retry → fail-save-button。焦点始终在对话框内循环 |

（表中 `...` = `<repo>/.tmp/recheck-2026-11-19/C`）

## 2. 新发现

### N1（中 · animation-smoothness · 已证实）过渡屏主线程卡住时，卡片和右栏已经滑到位，中间的标题 / 艺术家 / 难度块还没出现，随后一帧跳出：与官方「元数据先出、卡片后到」的层次相反

- **位置**：
  - 过渡屏 `src/screens/loader/PlayerLoader.svelte` 与 `loaderTimeline.ts:131`：元数据 alpha（500 → 1000 ms OutQuint）每帧在主线程 rAF 里算，写成样式。
  - `loaderSideTracks.ts`：140 之后卡片和右栏是合成器动画（750 → 1250 ms）。两者不在同一条时钟上。
- **官方**：
  - `PlayerLoader.cs:380-383`：`MetadataInfo.Delay(500).FadeIn(500, OutQuint)` 先出；卡片与侧栏在 `metadata_delay + 250 = 750` 之后滑入（`:622-629`）。
  - 两者都由同一个 UI 线程的变换推进。Player 用 `LoadComponentAsync` 在后台线程装配（`:549-564`），UI 线程不卡，所以官方不会出现两者错位。
- **实测**（远端，并行负载，冷启动）：
  - 点击后 991 ms 起有一个 290 ms 长任务，1378 ms 起又有一个 533 ms 长任务。
  - 截屏流 t = 1329 / 1338 ms 两帧：左卡片与右栏正滑到半路，中间只有 logo，没有标题、艺术家、难度、统计。
  - 到 t = 1481 ms 的帧，元数据整块一次出现。
  - rAF 采样显示元数据 alpha 从 0（过渡屏 t = 381）直接到 0.86（t = 663），中间没有画面。
  - 本机一次（截屏流开着，长任务较短）没有错位，这个现象依赖长任务落在 500–1000 ms 窗口里。
- **复现**：1280×720，远端冷启动。选歌页开始游玩，鼠标停在页脚空白处，用 CDP `Page.startScreencast` 逐个合成帧存图，看 0.9–1.6 s 的帧。
- **证据**：
  - `<repo>/.tmp/recheck-2026-11-19/C/remote-1/L1-sc-013-t1329.jpg`
  - `<repo>/.tmp/recheck-2026-11-19/C/remote-1/L1-sc-014-t1338.jpg`
  - `<repo>/.tmp/recheck-2026-11-19/C/remote-1/L1-sc-015-t1481.jpg`
  - `<repo>/.tmp/recheck-2026-11-19/C/remote-1/L1-loader-summary.json`
  - `<repo>/.tmp/recheck-2026-11-19/C/remote-1/L1-loader-rows.json`
- **已有票**：247 的现象描述里有「元数据面板动画会停住」，但没写这种层次倒置。倒置是 140 只把卡片挪上合成器之后才出现的。修法有两条，任选其一：元数据淡入同样挪上合成器（同 `loaderSideTracks.ts` 的做法），或由 247 把长任务挪出主线程。

### N2（低 · animation-smoothness · 已证实）过渡屏装配期主线程长任务的总时长和 > 50 ms 的帧数，比原审计时的树约多一倍；最长帧略短，放行时刻不变

- **位置**：过渡屏 → 装配游玩屏，即开始游玩后 0.8–1.6 s。变化来自 `af4f4368..2c308a56` 之间哪一处，没有二分。
- **官方**：`PlayerLoader.cs:549-564`，装配在后台线程，UI 线程的帧不受影响。
- **实测**：本机 `--gpu`，同一时段成对冷跑各 ×3，同一 L1 用例，没开截屏流。

  | 树 | 装配完成（过渡屏 t） | 长任务数 / 总时长 | 最长单任务 | > 50 ms 帧数 | 进场段最长帧 | 放行（过渡屏 t） |
  |---|---|---|---|---|---|---|
  | `af4f4368`（原审计） | 973–1135 ms | 1–2 个 / 212–251 ms | 140–224 ms | 4–6 | 163–233 ms | 2826–2851 ms |
  | `2c308a56` | 1398–1527 ms | 5–8 个 / 391–517 ms | 83–92 ms | 9–14 | 137–169 ms | 2809–2848 ms |

  - 原来一整块的装配，现在拆成多段约 50–90 ms 的任务，分散在 0.8–1.6 s，装配完成晚约 400 ms，主线程占用的总时长约翻倍。
  - 卡片在合成器上，不受影响；元数据、加载圈和 logo 的停顿次数变多，单次变短。
  - 玩家能看到的放行时刻不变，因为它由最短停留时间决定。
- **复现**：本机 `node tools/local/e2e.mjs <槽位> <端口> --gpu tests/audit-C-loader.tmp.spec.ts --grep "L1" --repeat-each 3`。基线 worktree 检出 `af4f4368`，与 `2c308a56` 在同一时段各跑一次。spec 在 `method/`。
- **证据**：
  - `<repo>/.tmp/recheck-2026-11-19/C/local-base/r{0,1,2}-L1-loader-summary.json`
  - `<repo>/.tmp/recheck-2026-11-19/C/local-pair/{,r1-,r2-}L1n-loader-summary.json`
  - `<repo>/.tmp/recheck-2026-11-19/C/method/pair-base.out`
  - `<repo>/.tmp/recheck-2026-11-19/C/method/pair-cur.out`
- **已有票**：247 的验收以「最长帧」为判据。建议 leader 把这组成对读数追加进 247，并把「> 50 ms 帧数」也列为判据，免得把一个长任务切成多段就算达标。

## 3. 覆盖面与没查的部分

**覆盖**

- 过渡屏：
  - 进场缩放与 alpha 对官方曲线：误差 ≤ 0.0006（本机）/ 0.0001（远端）。
  - 卡片 / 右栏的动画类型。
  - 截屏流看长任务期间的画面。
  - 三档视口 DPR 2 的模块截图，以及字重读数。
  - 「加载已暂停」层的出现与撤层淡出。
  - 进场中 Esc 退回，Esc 后立即再开始：没卡死，最终进入 playing。
  - 本机成对冷跑 ×3。
- 跳过按钮：
  - 静置 1 s 后 OutExpo 淡出，1.5 s 处 0.03。
  - 悬停：chevron 间距约 4.7 px，底色 0.4。
  - 按下缩到 0.79（目标 0.75，2000 OutQuint 走到一半），拖出后松开不触发跳过，Space 跳过。
  - 三种状态都截了图。和原审计一致，未见回退。
- 暂停层：
  - 三档视口截图。
  - 按钮的静息、悬停、键鼠混用、移出四种状态的计算样式。
  - 暂停「重试」经过过渡屏重开；按住 ` 快速重开，黑幕 1 → 0 逐帧连续。
- 恢复确认门：
  - osu! 点击门逐帧读门透明度、光标缩放、光标颜色、悬停，Z 键与鼠标点击各放行一次。
  - 倒数门在 mania / taiko / catch 三个模式下各截 4 个时刻，并逐帧读数。
- 失败层：整层、面板、保存横栏（含悬停）截图；Tab / Shift+Tab 循环；「退出」回到选歌页，不进结算。
- 结算页：
  - 入场时间线与音效时刻。
  - 三档视口的成绩卡 / 圈 / 统计 / 底栏截图。
  - 底栏的静息、悬停、按下、拖出、Tab 焦点。
  - Esc 与侧键退出，以及退场逐帧。

**没查的部分**

- 结算页入场的帧间隔只在远端冷启动跑了一次（最长 188 ms、> 25 ms 的 12 帧），没做成对。冷档里大半可能是着色器首编（142），不能下结论。
- 远端 L3「过渡屏进场中按 Esc」：从按键到过渡屏消失 1057 ms，期间有一个 244 ms 长任务；原审计是本机 827 ms、无长任务。两次的机器与负载都不同，没有成对复测，不下结论。
- 回放观看的过渡屏、回放后的结算没测（同原审计）。
- 结算统计区只截了 osu! 一种模式；StatisticsPanel 改为同页往下滚的结构差异，没查到裁定（同原审计）。
- 真实社区谱面（带背景、长标题）下的过渡屏与结算页外观没看。
- 高刷新率实体显示器上的观感没看：本机是 RDP 会话，约 32 Hz。
- 音效只核了触发时刻，没有听。
- 快速重开黑幕（HotkeyRetryOverlay）只看了连续性，没有逐帧对官方曲线。
- 触屏操作没测。

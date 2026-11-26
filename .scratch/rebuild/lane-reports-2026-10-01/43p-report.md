# 43p 报告：排行榜成绩列表照官方斜切列表与成绩卡

**状态**：✅ 2026-10-15 关闭（`D80` 核销）。实现 sonnet xhigh，起点 `d7c8d70`。分三段：首轮交付、补做轮（只改代码与单测）、浏览器阶段。
**证据**：[`43p-evidence/`](43p-evidence/)（203 个文件）。
- `official-rules.md`：规则表，A–G 节，逐条带 `file:line`；
- `visual/`：首轮三轮看图；
- `visual-r2/`：补做后三轮看图；
- `runs/`：端到端、变异、回归、check。

**裁定**：在票面「裁定（2026-10-14，leader，审首轮交付后）」，本报告不重述。浏览器阶段前 leader 又定了两条：
- 标签头控件照官方排成「范围 / 排序 / Selected Mods」（`BeatmapDetailsArea.Header.cs:64-102`）；
- mania 满连击按判定数比较是官方做法，不算偏离（`ScoreInfoExtensions.cs:69`、`HitResult.cs:183-203`）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/scores/LeaderboardPanel.svelte`（重写） | 斜切滚动列表 + 成绩卡；空状态与读取中状态；离场浮层副本（N1）；底部渐隐（N2）；卡缝命中区外扩（N7）；名次字号分档 |
| `src/scores/leaderboardCardLayout.ts`（新） | 版式常量与四档响应规则，每个数字带官方出处；底距按斜切位移反算；渐隐与离场参数 |
| `src/scores/scoreTimeLabel.ts`（新） | 官方 `ToShortRelativeTime` 的移植；绝对日期进 `title` |
| `src/scores/scoreMaxCombo.ts`（新） | 满连击判据（N5）。osu! / taiko / catch 用难度属性 `maxCombo`，并用真实 ruleset 的满分模拟核过两者相等；mania 按判定数（长条头尾各一） |
| `src/scoring/formatUtils.ts`（新） | `formatAccuracy`（N6：先向下取整到 4 位小数，再按 `0.00%` 输出）；`formatRank`（N4：逐位复现 Humanizer `ToMetric`） |
| `src/screens/SongSelect.svelte` | 成绩读取状态接线；排行标签下的详情块吃满左列剩余高度（官方 `SongSelect.cs:407`）；标签头控件顺序；排序下拉不再被挤 |
| `src/screens/Results.svelte`、`src/screens/Gameplay.svelte` | 准确率改走 `formatAccuracy`。官方结算页（`AccuracyStatistic.cs:50`）与三种皮肤的 HUD 计数器（都继承 `PercentageCounter`）走的是同一个函数 |

## 验收

| 条件 | 结果 |
| --- | --- |
| 规则表逐条带出处 | `official-rules.md` A–G 节。个人最佳栏的复核结论（B 节）：官方在本地范围里恒不产生它（`LeaderboardManager.cs:198`），所以「不做」照官方 |
| 视觉循环 | 首轮 3 轮；补做后 3 轮 × 三档视口（1024×768、1280×720、1920×1080）。每轮预测都先落盘。离场动画、滚动中段的底部渐隐、满连击点亮各至少出现在一轮里 |
| 端到端 | `tests/43p-songselect-leaderboard-look.spec.ts`：原有 12 条，补做后新增 16 条，共 28 条，28/28（5.3 min，D3D11 硬件）。原有用例里改了断言的 3 条（第 2 条、空状态、读取中），「原值 → 新值 + 理由」写在 spec 注释与规则表 G3 节 |
| 拔线 | 首轮 26 组（`runs/mutation-matrix.md`）。补做后另做 33 组：M00 对照 0/28 红；M01–M32 各自打红针对的用例，16 条新用例每条至少红一次。单测变异 U01–U14 全红。变异只在副本里做 |
| 回归 | 基线 = HEAD `8f1e3ab` 加上改动前的 4 个文件，副本差异逐文件核过（`runs/baseline-diff-r2.txt`）。15 份 spec、100 条，基线与终稿逐文件一致，各 100/100 |
| `npm run check` | 退出 0（实现方 `runs/check-r2b.log.txt`；leader 在终稿工作树上重跑：svelte-check 1099 文件 0 错 0 警，单测 2434/2434） |

## 浏览器阶段查出并修掉的

1. **名次文字溢出**：`#1.2k` 实测 49.6u，放在 40u 的列里，`#` 和 `k` 都被裁掉。
   - 官方也是在 40u 列里居中放 18u 文字，不截断、不缩放（`BeatmapLeaderboardScore.cs:711-731`）；官方的 Torus 字形窄，放得下。
   - 本站的回退字体更宽，所以按字符数分档缩字号：4 字符 15u、5 字符 13.5u、6 字符以上 10u。
2. **读取指示的圆角**：盒子边长改成按公式算之后，圆角还固定在 10u。改为边长 ÷ 4。
3. **离场副本错位**：`offsetTop` 取整让浮层副本对不上旧卡，改用 `getBoundingClientRect`。

## 左列溢出与排序宽度（补做轮定位，浏览器实测）

- **左列溢出**：来自列表 400u 的高度上限。同一难度有 8 条以上成绩时溢出 20–38 px，标题楔形和标签头不是原因。
  - 改成和官方一样填满剩余高度（`SongSelect.cs:407`；`BeatmapLeaderboardWedge.cs:105,114` 的 `RelativeSizeAxes.Both`）。
  - 底距改按斜切位移反算：`max(150, 视口 − (80 + 边距) / 0.2)`。
  - 实测 4 档视口 × 3、8、20 条成绩，共 12 种组合，溢出都是 0 px。
- **排序下拉宽度**：
  - 1024×768 下整组从 56.1u 增到 106.1u，下拉本身从 22.1u 增到 72.0u（首轮截图里只剩一个字）；
  - 1280×720 与 1920×1080 下从 136.1u 增到 170.0u。
  - 新值都等于官方 0.4 基准。差额由不可交互的「本地」标签吸收。

## 交给别的票的

- 榜单进场的 swish 音效 → **44**（D164）；
- 右键菜单 → **43r**（D163）；
- 悬停详情面板 → **30**（D165）。

## 未验证与遗留

- **N6 只在 osu! 的 HUD 上验过**；三处显示共用同一个函数。
- **离场动画没有实时录到**。截图是按动画时间钉住后渲染的；时序由端到端断言。
- **首轮用例 C1、C3、C4、C5、C8–C12 在补做后没有重做变异**，首轮矩阵仍然有效。
- **名次字号档位**是本站回退字体上的实测值，换字体后要重测。端到端里「文字宽 ≤ 列宽」这一条会先红。
- **`tests/gameplay-osu-tracer.spec.ts:217` 的期望值还在用四舍五入公式**。它只断言满分局，两种写法都是 `100.00%`，现在不红；期望式改成官方取整归 **43t**（D167）。
- **看图张数不全**：补做后三轮共 52 张 PNG，实现方打开了 23 张（7/15、7/15、9/22），其余靠同次运行的读数 JSON 对照。leader 另外打开 5 张，其中包括实现方没开的 1024×768 滚动中段；见下节。

## leader 复核

- **回源头核过**：
  - 斜切方向：framework `DrawInfo.cs:46-49` 把 `-shear` 交给 `ShearFromLeft`，得 `x' = x − 0.2y`；
  - 斜切 0.2、卡高 50、圆角 10 三个常量；
  - 标签头控件顺序（`Header.cs:64-102`）；
  - 满连击判据（`ScoreInfoExtensions.cs:69`、`HitResult.cs:183-203`、`ManiaDifficultyCalculator.cs:52,58-63`）；
  - `formatAccuracy` 与官方 `FormatUtils.cs:16-34` 逐行一致；
  - 名次标签（`BeatmapLeaderboardScore.cs:711-731`）。
- **亲自看的 PNG**（`visual-r2/png/`）。

  | 文件 | 看到的 |
  | --- | --- |
  | `r1-1024x768-04-mid.png`（滚动中段） | 越往下越靠左；顶部那张在渐隐；控件顺序正确 |
  | `ctrl-1024x768-AFTER.png` | 「分数」完整显示 |
  | `r2-1280x720-02-exit-t60.png`（离场第 60 ms） | 旧卡按 20 ms 错开淡出，#1 最淡，#4 起还没开始；新卡要到 200 ms 才进场 |
  | `r3-1280x720-03-mania.png` | 只有 7x 点亮，6x、19x 不亮 |
  | `r3-1024x768-01-rank-1000.png` | `#999` 之后显示 `#1k`，没有被裁 |
- **自己复跑的端到端**：在终稿工作树上新构建（D3D11 硬件），本票 spec 加上实现方回归面没覆盖的 10 份选歌页同区域 spec，共 89 条，88 过、1 红（12.0 min）。
  - 本票 28/28；`35c`、`43c-layout-seams`、`43c-songselect-columns`、`43f`、`43g`、`43h`、`library-management`、`song-select-lastplayed-search` 全过。
  - 红的是 `song-select-difficulty-worker.spec.ts:196`：显示 `2.85★`、期望 `2.86★`。两次副本对照确认与本票无关：不含本票改动的基线副本同样红；只把星级格式换回四舍五入的副本转绿。原因是 43i 照官方改成了向下取整，这份 spec 的期望值仍是四舍五入，而它不在 43i 的回归面里。登记 **D167**，开 **43t**。

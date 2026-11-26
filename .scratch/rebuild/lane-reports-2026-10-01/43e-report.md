<!-- 2026-10-05 leader 归档：43e 实现方（opus）最终回复原文，未改动；harness 拒绝子 agent 写 .md 报告，故由 leader 代存。 -->

## 43e 报告

43e 已完成，没有 commit。三条判定全部达标：拔线轮在 2 档视口下 8 条断言全红，14 份回归 115 passed，`npm run check` 两次 EXIT=0。槽位已释放（<chat> msg 54），交还 19e。

### 改了什么（只改两处背景和它们的注释）
- `src/screens/SongSelect.svelte:2066-2068` `.ss-row.active`：`var(--accent-subtle, rgba(140,120,255,0.16))` 改为 `color-mix(in srgb, var(--accent) 16%, transparent)`。这是原回退值 16% 淡染的意图，按 `SettingsScreen.svelte:528` 的先例写。
- `:2345-2347` `.ss-tab.is-active`：起点从 `--accent-subtle` 改为 `--accent-strong`，即 `linear-gradient(165deg, var(--accent-strong), var(--accent))`。
- 注释在 `:2059-2065` 和 `:2337-2344`。`--accent-subtle` 本身没动。
- 全仓复核：`src/` 里把 `--accent-subtle` 当背景用的只有这两处。`MenuTipDisplay:92`、`JukeboxPopover:218/264` 是把它当文字色用。`--hud-accent-subtle` 在 `src/` 里没有任何消费方。
- 新增两个文件：
  - `tests/43e-songselect-active-contrast.spec.ts`
  - `tests/helpers/textContrast.mjs`：按 computed style 算对比度的工具，spec 和截图脚本共用这一份源。
- 没有改动任何既有断言。

### 对比度（computed style，1920×1080 与 1280×720 读数相同）
| 目标 | 改前（拔线轮实测） | 改后 | 算式 |
|---|---|---|---|
| 选中行标题 | 1.284 | **14.816** | (0.89274+0.05)/(0.01363+0.05) |
| 选中行副行 | 2.330 | **4.955** | (0.26528+0.05)/(0.01363+0.05) |
| 「详情」激活 | 1.794 | **4.809** | (0.89274+0.05)/(0.14603+0.05)，最差点 t=0.6454 |
| 「排行榜」激活 | 1.746 | **4.731** | (0.89274+0.05)/(0.14925+0.05)，最差点 t=0.6708 |

**你提的两个条件：**
1. 标签的读数取的是文字自身矩形（文本节点 Range 的外接框，实测 28×16 / 42×16）覆盖的那段渐变里的最差点，两个标签、两档视口都测了，不是按钮中心点。这个框比字形墨迹略大，所以结果偏保守。
2. 两项主动披露：
   - 渐变终点 `--accent` 单独只有 3.82:1，在右下角无字区。
   - 原回退渐变 `#6b6099→#8c78ff` 在文字下的最差点约 3.55–3.60，同样不达标。

另外算了一下余量：字号和高度不变时，「排行榜」标签的 border box 要从现在的 151px 缩到约 64px 才会跌破 4.5，所以 43c 改列宽不太可能踩到它。

### 预测与实测
- 预测先于代码落盘：`predictions-r1.md`，冻结于 21:57:40，sha `3608743a…`。
- 行的两项逐数命中。computed 背景是 `color(srgb 0.602267 0.354 0.886 / 0.16)`，与预测的主形式一致。
- 标签预测 4.726 / 4.650，实测 4.809 / 4.731。偏差 0.083 / 0.081，**超出我自己写的 ±0.08 容差**。做了单变量定位：渐变盒 149×34、渐变线长 L=71.406、两个色标都逐数命中，唯一不同的输入是文字矩形（实际高 16 且不居中，预测假设高 18、居中）。偏向更安全的一侧。
- 预测文件里还有三处小错，都不影响结果：
  - r2 写的「alpha ≈22% 跌破」应为 24%。
  - r2 的条件预测「标题 ≈13.6」应为 14.08，这个分支没有用到。
  - r3 说行注释不动，实际改了：把 4.96 订正为 4.95，并加了悬停说明。
- 像素交叉核对（把 PNG 解码后独立比对）：所有采样点 |Δ|≤1.1，容差 ±3。未选中行背景等于 body 的 (14,14,17)，作为校准点。仪器还事先用 43b 的改前截图校准过。

### 视觉三轮（每轮的 PNG 都用 Read 亲眼看过）
- **r1（改代码）**：四项都清楚可读。选中态偏弱，这在预测里已经标为风险。
- **r2（不改代码，加拍悬停状态）**：选中行（淡紫）和悬停行（6% 白，约 28,28,31）两者亮度比只有 1.025，靠色相差能一眼分辨。按预先写下的规则，淡染不加深。
  - 不在本票范围、未处理：设计稿的选中态用的是描边加外发光（`design/screen-song-select.html:845-848`），属于 43c/43d 的范围。
- **r3（只改注释，最终字节）**：40 条读数与 r2 逐行相同。
- 如实说明：r1 之后没再发现缺陷，所以 r2、r3 没有改动渲染结果。
- 每轮渲染器都是 ANGLE NVIDIA RTX 5090。

### 拔线、回归、check
- **拔线**：在槽位副本里恢复两处原值，并 grep 确认补丁落地。spec 2 failed，8 条 soft 断言逐项红，读数为上表「改前」一栏，`Received:` 都打印出来了。
- **对比度 spec**（最终字节）：2 passed。
- **回归**：在最终字节上（sha `120a9e32…`，跑前跑后都与本机字节核对过）串行跑 14 份，**115 passed / 0 failed**，`browserType.launch` 0 次。每份的通过数与 43b 在 `498d4a8` 上那轮相同。
- 被测字节：pinned HEAD `d044501`，它相对 <pruned> 只改了 `.scratch/`；加上 overlay `SongSelect.svelte`，`OW_E2E_GPU=1`，没有走 `<remote-runner>`。

### 偏离
- 实现方以 opus 运行（sonnet / haiku 别名返回 422）。

### 证据
- `<shared-evidence>`，各目录内 `sha256sum -c` 结果：21 / 33 / 33 / 12 / 16 / 106，全部 OK。
- 本机还留着 `.tmp/43e-verify/`（预测、冻结记录、驱动脚本、分析脚本）和 `.tmp/cloud-43e/`，都是我建的，可以删。

### 可粘贴文本

**DEBTS D63「现状」栏：**
> ✅ **2026-10-05 核销（43e，提交待落）**：`src/screens/SongSelect.svelte:2066-2068` `.ss-row.active` → `color-mix(in srgb, var(--accent) 16%, transparent)`（回退值 16% 淡染的意图，令牌化；先例 `SettingsScreen.svelte:528`）；`:2345-2347` `.ss-tab.is-active` → `linear-gradient(165deg, var(--accent-strong), var(--accent))`（「深→主色」结构，起点换同族深档）；`--accent-subtle` 本身不动。全仓复核：`src/` 里当背景的只有这两处，`--hud-accent-subtle` 在 `src/` 零消费方。云 GPU 实测（槽位 43e:42067，`OW_E2E_GPU=1`，RTX 5090，pinned `d044501` + overlay；1920×1080 与 1280×720 相同）：标题 1.284→**14.816**、副行 2.330→**4.955**、「详情」1.794→**4.809**、「排行榜」1.746→**4.731**（口径：文字自身 Range 矩形覆盖的那段渐变的最差点；终点 `--accent` 单独 3.82，位于右下无字区；原回退渐变 `#6b6099→#8c78ff` 文字下最差 ≈3.55–3.60，同样不达标）。新 spec `tests/43e-songselect-active-contrast.spec.ts`（仪器 `tests/helpers/textContrast.mjs`）2 passed；拔线（槽位副本恢复两处原值）2 failed、8 条断言逐项红；回归 14 份 115 passed；`npm run check` EXIT=0；视觉 3 轮。证据 `<shared-evidence>`（目录内 `sha256sum -c` 全 OK）。核销前记录——原「现状」栏：🔴 未到期（承接票 43e 未开工，阻塞于 43b）

**README 43e 行，在第四栏「。排在 43c 之前。」之后，用下面这段替换「未开工」：**
> ✅ **2026-10-05 关闭**（只改两处背景 + 注释：选中行 `color-mix(in srgb, var(--accent) 16%, transparent)`、激活标签 `--accent-strong → --accent`）：实测 标题 14.82（改前 1.284）/ 副行 4.95 / 「详情」4.81 / 「排行榜」4.73（文字矩形口径，两档视口相同；渐变终点单独 3.82 在无字区、原回退渐变 ≈3.55 亦不达标，均已披露）；新 spec `43e-songselect-active-contrast` 2 passed、拔线 2 failed（8 条断言逐项红）；回归 14 份 115 passed；`npm run check` EXIT=0；视觉 3 轮（r1 改、r2 加拍悬停对照未改、r3 只改注释）。⚠️ 偏离：实现方以 opus 运行（sonnet / haiku 别名 422）。DEBTS D63 核销。证据 `<shared-evidence>`

需要提交的三个文件（请逐文件 `git add`）：
- `src/screens/SongSelect.svelte`
- `tests/43e-songselect-active-contrast.spec.ts`
- `tests/helpers/textContrast.mjs`

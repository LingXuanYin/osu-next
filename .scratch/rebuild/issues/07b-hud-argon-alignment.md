# 07b：产品 HUD 对齐官方 Argon 布局（含数字字形与误差条）（追加票）

**Status:** done

**阻塞于**：**40**（实时排行榜 HUD 也占 HUD 区；同一文件串行）、**16b**、**37b**、**05c**（都持有 `src/screens/Gameplay.svelte`）。
**性质**：观感 parity + 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 474 从未开票，故事 473、496 部分交付。

## 现象

- **产品 HUD 是朴素 DOM**：`src/screens/Gameplay.svelte:1524-1535` 只有六件——血条（一个百分比宽度的 div）、分数、准确率、连击、「已判 / 总数」文字进度、`KeyCounter`。都是普通文本，没有数字字形。
- **缺判定误差条**（故事 496 点名）：产品里没有误差条。官方是 `BarHitErrorMeter`。
- **进度条不是 Argon 形态**：现在是 `judgedCount / totalCount` 两段文字。
- **数字字形没有落到产品**（故事 474）：`design/_hud.css` 与 `design/_hud.js` 里有七段数码管字形的设计稿，`src/screens/Gameplay.svelte:1529` 一带仍是普通字体。
- **07 号票只是静态稿**：设计稿在设计系统项目里（`design/screen-gameplay-hud-{osu,taiko,catch,mania}.html` 四份），没有任何票把它们对齐到产品。
- 只有 32b 修了分数几何。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Skinning/ArgonSkin.cs` 的 HUD 清单：已核实 `:164` 一带列出 `ArgonScoreCounter` / `ArgonAccuracyCounter` / `ArgonPerformancePointsCounter` / `ArgonSongProgress` / `ArgonKeyCounterDisplay`，`:278` 一带的 `mainHUDComponents` 里是 `BarHitErrorMeter`（两份）、`ArgonSongProgress`、`ArgonKeyCounterDisplay`。**逐项核实清单的完整成员与顺序**（pp 不做，那一项要标注为不实现）。
   - `osu.Game/Screens/Play/HUD/ArgonScoreCounter.cs`、`ArgonComboCounter.cs`、`ArgonAccuracyCounter.cs`、`ArgonHealthDisplay.cs`、`ArgonSongProgress.cs`、`ArgonKeyCounterDisplay.cs`、`ArgonCounterTextComponent.cs`：每个组件的**位置、尺寸、锚点、字号、颜色角色**，逐项带 `file:line`。
   - `osu.Game/Screens/Play/HUD/HitErrorMeters/BarHitErrorMeter.cs`：误差条的宽度、刻度、颜色分区、显示的历史样本数。
   - **`ArgonSkin.cs` 里那些 `const float` 的位置常量**（`:169` 一带的 `components_x_offset = 50` 等）——在 `.cs` 里字面出现的数值**可抄**（`CLAUDE.md` 的版权判据）。
2. **数字字形自绘**（故事 474）：官方的 Argon 数字字形是**位图**（不在 `osy.Game.cs` 里可抄），必须独立设计。设计稿 `design/_hud.css` / `_hud.js` 是起点，但**要核对它是不是与官方信息密度相符**（故事 474 的原文要求「复现同等信息密度」）。
3. **实现**：`Gameplay.svelte` 的 HUD 区按上面的规则表重排；新增误差条；进度条改成 Argon 形态。
   - 数字字形：**自绘**（七段数码管一类），不得用官方位图。
4. **与 05c 的喷泉、40 的实时排行榜协调**：三者同占 `Gameplay.svelte`，开工前按串行链确认。

## 验收条件

1. 规则表逐条带出处，含每个 HUD 组件的位置/尺寸常量与它们的官方行号。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：在固定视口下读每个 HUD 组件的**实际屏幕矩形**，等于从官方常量 + 本仓坐标系换算后独立手算的期望值；误差条在打出若干命中后显示对应刻度。每处各自拔线必须红。
3. 数字字形：分数/连击/准确率用自绘字形渲染（读 DOM 或像素，断言不是普通字体）。
4. 回归：`tests/gameplay-four-modes.spec.ts`、`tests/32b-settings-reach-game.spec.ts`（`hudVisibilityMode` 的显隐面不能坏）、`tests/43c-layout-seams.spec.ts`（若有 HUD 相关）；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：四模式各一张 HUD（taiko/catch/mania 的 HUD 与 osu! 有差异的话要逐模式核），三档视口下的比例。

## 红线 / 约束

- port 块：**42480**。
- **素材边界**：数字字形**自绘**，不得使用官方位图。位置常量可从 `.cs` 抄；贴图/字体族名不可抄。
- `src/screens/Gameplay.svelte` 排在 16b / 37b / 40 / 05c 之后串行。
- 设计稿 `design/screen-gameplay-hud-*.html` 是**起点不是终稿**：Q24 说游玩 + HUD 对齐 Argon，遇到稿子与官方冲突时以官方为准，并在票面写明冲突点。

## 范围追加（2026-10-28，leader 审 21e 第一阶段时）：D318

- 血量低时的红边照官方 `FailingLayer`（`osu.Game/Screens/Play/HUD/FailingLayer.cs`，由 `HUDOverlay.cs:124` 挂进 HUD）：
  - 血量低于 0.2 时，左右两侧红色渐变（渐变宽 0.2）淡入，透明度上限 0.4，按 `Interpolation.Lerp` 每帧跟随（`:34-41`、`:97-107`）；
  - 只在掉血式的血量处理（`DrainingHealthProcessor`）下出现。
- 它由设置 `FadePlayfieldWhenHealthLow` 控制，官方默认开（`OsuConfigManager.cs:151`）。本仓没有这个设置，产品照默认行为做；要不要加这个设置不在本票。
- 验收：端到端把血量压到 0.2 以下，读红边的透明度随血量变化；拔线必须红。

## 与 27-3 的进度条（2026-10-30，leader，审 27-3 第一阶段时）

27-3b 会做 Argon 形态的进度条组件，带 `interactive`，只在观看时挂载。实况的 `hud-progress` 文字它不动。

07b 开工时，如果 27-3b 已并入，复用这个组件，实况传 `interactive = false`（官方 `SongProgress.cs:84-89`：实况 `HasReplayLoaded` 为假），不另写一份。如果 07b 先开，先和 leader 对齐谁来写。

## 实现侧记录（07b 实现方，2026-11-11）

- 规则表：`.scratch/rebuild/lane-reports-2026-10-01/07b-evidence/rules-table.md`（逐行 `file:line`，含 §4 的已知偏离与 §5 的范围外发现）。
- 设计稿与官方的冲突点（以官方为准，详见规则表 §3）：① 设计稿说误差条「catch 不含」，官方清单对所有玩法一视同仁（catch 物件无判定窗，所以不出线，部件仍在）；② 底板 220 × 46 / `skewX(−24deg)` ↔ 官方 380 × 72 / `Shear 0.8`；③ 误差条 30 × 200、标签 ∓18 ↔ 官方 26 × 204、标签 ∓10；④ 32b 的「分数右边缘 ≈ 24.4% 屏宽」把参考画布当成 4:3 盒子，官方是 250 × u 像素。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `e8d7a82a`。impl/07b 46879ac9；leader 在合并树上 npm run check 8268/8268。实现方：07b spec 13/13（--gpu，三视口像素矩形断言，常数照官方）；视觉四轮（第 3 轮兔子图标耳朵与身体分离 → 修 → 第 4 轮核对）；impeccable detect --json []。先红：hudGlyphs、hitErrorMeterModel、counterRolling、keyCounterStore、graphObjectsOf、healthDisplayModel 失误判定修正在单测接缝取得；ArgonHud 挂载、hitEvents 喂入、FailingLayer 挂载、按键 release 接线、设置订阅只由端到端覆盖；hudLayout、songProgressModel 先写实现后补单测。证据与规则表（12 条已知偏离）在 .scratch/rebuild/lane-reports-2026-10-01/07b-evidence/。范围外：taiko 排行榜官方 BottomLeft (36,-140)（TaikoArgonSkinTransformer.cs:40-42），40 号落在左上，列入待开 needs-triage。D141（HUD 位图皮肤）解锁。

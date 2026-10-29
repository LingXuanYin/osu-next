# 17c：osu 光标层：光标 / 拖尾 / 涟漪 / playfield 边框（追加票）

**阻塞于**：无未关的阻塞票（24b 已关，AP 已有光标位置源；21 已关，恢复门已读光标位置）。
**性质**：功能 parity（观感层）。**起因**：45 号对账（2026-10-14）查出 spec 故事 23、24、25、26、311、501、502、503 从未开票。

## 现象

- **游玩里没有光标精灵**：`src/modes/osu/OsuPlayfieldRenderer.ts` 零处 cursor；`src/skin/svg/cursorTextures.ts:11`（cursor）与 `:27`（cursorTrail）生成了纹理，`src/skin/svg/catalogue.ts:60-61` 注册了它们（注释「光标（osu! / catch 共用）」），但**没有任何消费方**。`src/screens/Gameplay.svelte` 只有输入坐标的采集。
- **没有 `cursor: none`**：系统箭头在游玩画面上仍然可见。
- **涟漪与边框都没有**：既无渲染，`src/settings/schema.ts` 里也没有对应键（已核 `schema.ts` 的键清单，无 ripple、无 playfield border）。
- 故事 311 因此无从谈起：默认光标与拖尾要锚在 lazer 现代默认（`UI/Cursor/*`）那一支（Q38），而不是为兼容旧位图皮肤而存在的 legacy 缩放/叠加实现。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Osu/UI/Cursor/OsuCursor.cs`、`OsuCursorContainer.cs`、`SkinnableCursor.cs`、`CursorTrail.cs`：现代默认光标的尺寸、瞄准点、缩放/旋转行为、拖尾的参数（间隔、份数、衰减、混合）。
   - `osu.Game.Rulesets.Osu/UI/Cursor/CursorRippleVisualiser.cs`：涟漪的默认开关——**已核实：官方默认开**（`:22` `new Bindable<bool>(true)`，由 `OsuRulesetConfigManager` 的对应键绑定；`ripplePool` 容量 20）。**故事 25 写的「设置里可开，默认关闭」的前提与官方相反**：照官方实现默认开，spec 的那半句由票 45 的裁定另记。再核扩散半径、时长与节流规则（本票未读，开工时亲读）。
   - `osu.Game/Rulesets/UI/PlayfieldBorder.cs` + `PlayfieldBorderStyle.cs`：三档（无 / 四角 / 完整）。已核实 `corner_length = 0.05f`（`:26`）、`corner_thickness = 2`（`:27`）；`TweenLength(corner_length)`（`:105`）、`Size = new Vector2(0, corner_thickness)`（`:133`）/ `(corner_thickness, 0)`（`:138`）。三值设置的默认档开工时核实（plan.tsv 说默认 None，Q20 裁定做）。
   - `osu.Game.Rulesets.Osu/Skinning/Argon/ArgonCursor.cs`、`ArgonCursorTrail.cs`：Argon 分支（Q38 的对照）。
2. **渲染**：`OsuPlayfieldRenderer.ts` 新增光标层（光标 + 拖尾 + 涟漪 + 边框四块）。位置源与 AP（24b）和恢复门（21）读的是同一份输入位置。
3. **设置键**：`cursorRippleEnabled`（默认关）与 `playfieldBorderStyle`（三档，默认按官方）进 `schema.ts`。
   - ⚠️ **设置页的 UI 入口排在 32c 之后**（32c 明说不重排分区、只改容器/导航/搜索；同改 `SettingsScreen.svelte`，必须串行）。渲染部分可以先做、先读默认值。
4. **Q38**：默认皮肤的光标走 Argon 那一支，不是 Legacy。
5. **池化不变量**：新层不得破坏 `OsuPlayfieldRenderer.ts` 的零分配稳态。

## 验收条件

1. 规则表逐条带出处，含 PlayfieldBorder 的三个常量与涟漪的默认值。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：
   - 游玩画面里有一个光标精灵跟随鼠标，且系统箭头不可见（读 `cursor` 计算样式）；
   - 快速移动时拖尾出现（读屏幕上的像素或元素数）；
   - 打开涟漪设置后点击出现扩散圈（读元素的存在与扩散过程中的尺寸采样）；
   - 边框三档各一档，四角与整圈的几何位置等于从官方公式独立手算的常数。
   - 四处各自拔线必须红。
3. 回归：`tests/gameplay-osu-tracer.spec.ts`、`tests/gameplay-osu-pooling.spec.ts`、`tests/39b-imported-skin-gameplay.spec.ts`、`tests/32b-settings-reach-game.spec.ts`；`npm run check` 退出 0。
4. 视觉循环 **≥3 轮**，亲眼看 PNG：光标 + 拖尾、涟漪中间态、边框三档、有无光标的对照。对照官方 Argon 观感（照结构不照像素）。

## 红线 / 约束

- port 块：**42400**。
- **素材边界**：`cursor` / `cursortrail` 用本仓已自绘的 SVG（`src/skin/svg/cursorTextures.ts`）；边框与涟漪自绘。不得引用官方贴图名。
- `OsuPlayfieldRenderer.ts` 与 17b / 39f / 39g **同一文件**，必须串行（17b 先，39f 其次，本票与 39g 协调）。
- `src/settings/SettingsScreen.svelte` 归 32c 串行链；`schema.ts` 与 32d / 37b 可能重叠。

## 范围追加（2026-10-29，leader，DEBTS D133 的光标部分）

- spec 故事 287、290 的光标那一半原先记在 17b 名下（DEBTS D133），17b 票面不含光标，转到本票：光标层里照官方做。故事 287、290 的皮肤消费那一半仍归 39g。见 `rebuild/issues/17b-osu-play-feedback-visual.md`「第一阶段审查」裁定 4。
- 17b 新加的层（跟随点、kiai、判定文字）都在光标层之下。

## 第一阶段派发（2026-10-30，leader）

- 只读、只写笔记，haiku max，借 leader 工作树只读。[brief](../lane-reports-2026-10-01/17c-evidence/seg1-brief.md)。
- 要交的：
  - 官方规则表：光标、拖尾、涟漪、边框、系统指针的隐藏，以及默认皮肤取 Argon 哪一支；
  - 本仓现状：纹理与位置源、渲染器的层次与池化、设置键、既有 spec；
  - 与在制分支的文件重叠；
  - 设计与分段。
- 「要建什么」第 3 条写涟漪默认关，第 1 条写官方默认开，两处不一致。第一阶段按官方源码定，审查时裁定。

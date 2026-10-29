# 20b：mania 滚动设置、长条高光与时值染色开关（追加票）

**阻塞于**：**32c**（设置项的 UI 入口）。
**性质**：parity 修复（观感层）+ 功能补漏。**起因**：45 号对账（2026-10-14）查出 spec 故事 114、115、131、506 从未开票，故事 133、314（mania 部分）部分交付。

## 现象

- **下落速度写死**：`src/modes/mania/scrollAlgorithm.ts:31` 的 `DEFAULT_TIME_RANGE_MS = 1500`，注释自陈是「没有设置面板前的固定默认滚动速度」。设置面板落地之后无人接。故事 114 要求 1.0–40.0 可调并持久化。
- **滚动方向固定**：`ManiaPlayfieldRenderer.ts` 固定下落，没有上行选项（故事 115）。故事 115 要求方向联动**判定线、爆点方向、贴图翻转**三处。
- **长条无呼吸高光**（故事 131、506）：`ManiaPlayfieldRenderer.ts` 无对应代码。官方是 80ms 一段、160ms 周期。
- **时值染色恒开**（故事 133）：`src/modes/mania/beatSnapColour.ts` 已实现，`ManiaPlayfieldRenderer.ts:317` 已消费，但没有任何开关。故事写的是「可选设置」。**真实缺陷是「恒开」——官方默认关**。
- **帧率上限没有设置键**（故事 314 的 mania 部分）：`schema.ts` 里没有；本票只负责 mania 侧的两项（滚动速度/方向），帧率上限归 **32d**。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game.Rulesets.Mania/Configuration/ManiaRulesetConfigManager.cs`：已核实 `:24-25` 一带定义了设置键。逐项抄下 `ScrollSpeed` 的域与精度、方向（`ScrollingDirection`？）、`TimingBasedNoteColouring` 的**默认值（plan.tsv 说官方默认 false，开工时逐行核实）**。
   - `osu.Game.Rulesets.Mania/UI/DrawableManiaRuleset.cs`：滚动速度到 `time_span` 的换算、方向怎么施加（判定线、爆点、贴图翻转三处各自在哪）。
   - 故事 114 的「1.0–40.0」与 `ScrollSpeed` 的域是不是同一件事——**核实**，别把两个数混起来。
   - `osu.Game.Rulesets.Mania/Skinning/Default/` 的长条 body 高光与 `Skinning/Argon/ArgonHoldNoteHittingLayer.cs`：80ms 栅格 / 160ms 周期、颜色循环（`AccentColour.Lighten(0.2f).Opacity(0.3f)` 与更暗之间）、Additive 叠加。**Q19 裁定照官方做**，归档的连续正弦呼吸（`R-MANIA-002`）常量与同步点都不同，**需按官方形状重做，不是原样保留**。
2. **实现**：
   - `scrollAlgorithm.ts` 的默认时间跨度改为从设置读；`DEFAULT_TIME_RANGE_MS` 降级成兜底值。
   - 方向：判定线、爆点方向、贴图翻转三处都联动（故事 115 原文）。
   - 长条呼吸高光：按官方 80/160ms 栅格与颜色。
   - 时值染色开关：默认关（照官方）。
3. **设置键与 UI**：进 `schema.ts`；UI 入口在 32c 之后（32c 明说不重排分区）。
4. **持久化**：设置值跨会话保留（既有设置持久化路径）。

## 验收条件

1. 规则表逐条带出处，含官方默认值（尤其时值染色的默认）。
2. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩 mania）：
   - 把滚动速度改到两个不同值，读游玩中音符的下落时间跨度（`time_span` 换算后的实际值，不是只读设置）；拔线必须红。
   - 切方向，读判定线位置、爆点方向、贴图朝向三处都变（三处各自断言）；拔线必须红。
   - 长条按住时读高光按 160ms 周期循环（采样多个时刻的亮度）；拔线必须红。
   - 时值染色默认关；打开后音符按节拍分数着色；拔线必须红。
3. 持久化：改完刷新页面，值还在。
4. 回归：`tests/39c-mania-skin.spec.ts`、`tests/39d-mania-legacy-texture-sizes.spec.ts`、`tests/gameplay-four-modes.spec.ts`、`tests/32b-settings-reach-game.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：两个滚动速度、两个方向、长条高光的两个相位。

## 红线 / 约束

- port 块：**42420**。
- `src/settings/schema.ts` 与 `SettingsScreen.svelte` 归 32c / 32d 串行链。
- **素材边界**：长条高光的颜色值若在 `.cs` 里字面出现则可抄；贴图名不可抄。
- `ManiaPlayfieldRenderer.ts` 与 39c / 39d / 39h 可能重叠，开工前确认。

## 范围追加（2026-10-18，leader 验收 22h-2 时）

- **D220**：`renderBarLines`（`src/modes/mania/ManiaPlayfieldRenderer.ts:356-393`）每帧新建 `stillVisible` 数组，可见小节线的视觉每帧重新借还，再用 `includes` 判断哪些要归还。
  - 改成复用的成员数组，按小节线的身份保留视觉，只归还真正离屏的。
  - 稳态每帧零新分配（16、20 号票的验收条件）。
  - 用 `gameplay-osu-pooling` 同类的池化 spec 回归 mania。
  - 这是本票改 mania 渲染器时顺带的范围；D208 只改了 `new Set`。

## 设置条目的位置（2026-10-29，leader，32d 第一阶段审查第 2 条）

- 设置抽屉的分区与小节由 32d 照官方重排（D345）。本票的 mania 三项（滚动速度、滚动方向、时值染色）放进「规则集 → osu!mania」，与官方 `osu.Game.Rulesets.Mania/ManiaSettingsSubsection.cs:34-53` 一致；官方分区顺序见 `osu.Game/Overlays/SettingsOverlay.cs:37-47`。
- 开工时先看 32d 是否已并进集成分支，分区的写法照它的。

## 第一阶段派发（2026-10-29，leader）

- 32c 已关票，设置的分区结构由 32d 照官方重排（D345）。第一阶段做只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/20b-evidence/seg1-brief.md)。
- D 盘紧，这一段不新开工作树，借 leader 工作树只读，笔记写在它的 `.tmp/20b/`（第一阶段审查时入库）。
- 范围：三个设置项、游玩中改滚动速度的热键、方向的三处联动、长条高光、时值染色默认关、D220；与开着的 mania 分支（39h、21e 1b-B2）怎么排。

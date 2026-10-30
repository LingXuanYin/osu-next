# 20j：mania 内置外观照 Argon（追加票）

**阻塞**：**39h**（同改 `src/modes/mania/ManiaPlayfieldRenderer.ts`，排在它并进集成分支之后）；与 **20b** B 段、**20h**（判定字）、**39k** 同改这个文件，开工前查谁还开着。
**性质**：观感 parity。**起因**：DEBTS **D348**（2026-10-29 leader 审 20b 第一阶段时查出）。

## 现象

- spec 故事 309、473（Q8/Q24 裁定）：没导入皮肤时，内置外观对齐官方现行默认皮肤 Argon。
- 本仓 mania 的内置外观是 39d 自定的几何：判定线 150、舞台顶上留 60、音符与长条按 0.9/0.8 的系数画（`ManiaPlayfieldRenderer.ts:120-122`、`:424-433`、`:487-489`、`:535-540`，行号以 20b 第一阶段笔记为准）。
- 没有 Argon 的键区、判定条、打击爆点、长条身与按住高光、舞台背景、列背景。

## 官方

`osu.Game.Rulesets.Mania/Skinning/Argon/`（`pinned-b11b274d`）：
- `ManiaArgonSkinTransformer.cs`：各部件的查找（`:84-112`）；舞台上下各留 30（`:146-148`）；列宽与列背景色（`:150-160`、`:169-` 按列数配色）；不定判定线位置，回落到 `Stage.HIT_TARGET_POSITION = 110`（`osu.Game.Rulesets.Mania/UI/Stage.cs:38`）。
- 部件：`ArgonStageBackground`、`ArgonColumnBackground`、`ArgonKeyArea`、`ArgonHitTarget`、`ArgonNotePiece`、`ArgonHoldNoteHeadPiece`、`ArgonHoldBodyPiece`（含 `ArgonHoldNoteHittingLayer`）、`ArgonHoldNoteTailPiece`、`ArgonHitExplosion`。
- 判定字 `ArgonJudgementPiece` 归 **20h**；连击计数 `ArgonManiaComboCounter` 开工时查归属。

## 要建什么

1. 第一阶段只读：逐个部件的规则表（几何、颜色、动效、上行与下行的处理，各带 file:line），本仓现状，设计与分段。
2. 照 Argon 做内置路径的部件与几何。导入皮肤的路径（旧版贴图）不动。
3. 方向与按住高光照 20b 的写法接（20b 第一阶段审查裁定 1、4、5）：Argon 的键区、判定条、爆点在上行时怎么翻，照官方。
4. 滚动时间跨度不用改公式：20b 的公式按实际滚动长度算（裁定 2），几何改了跟着走。

## 验收

- 端到端：内置外观下读判定线位置、舞台边距、列宽，与官方数值一致；按键时键区与判定条的反馈、打击爆点、按住长条的高光按官方时序。
- 上行与下行各一遍。
- 视觉循环 ≥ 3 轮，亲眼看 PNG。
- 回归：39c、39d、39h、20b 的 spec，`gameplay-four-modes`；`npm run check` 退出 0。

## 20d 转来（2026-10-30，leader 关 20d 时，DEBTS D357）

- 本仓 mania 的物件在相对位置到 1 时才画（`ManiaPlayfieldRenderer.ts` 的 `appearAt = 1`，长条同理），也就是在滚动长度的顶端（舞台顶上留 60 的那条边）整块出现。
- 官方按保守包围盒外扩 100 算出场时刻（`osu.Game/Rulesets/UI/Scrolling/ScrollingHitObjectContainer.cs:208-235`，mania 没有覆写），物件是从上方滑进来的。
- 重做舞台几何时一起改；开工时回源核官方 `Stage`、`Column` 有没有遮罩，确定滑进来的那一段从哪里开始可见。
- 20d 的视觉循环第 2 轮见到过一例：顶边行的相对位置按浮点算是 1.0000000000000009，没画出来（`20d-evidence/seg2/visual/round-2/edge-check.txt`）。

## 补充（2026-10-30，leader，25e 第一阶段审查）

- Argon 键区的按下反馈读 25e 给出的「这一列的动作按下」（D380），不再读长条是否按住。官方每次按下都亮（`ArgonKeyArea.cs:184-230`），回放时照样亮。

## 第一阶段派发（2026-10-30，leader）

- 只读：Argon 各部件的规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/20j/`。[brief](../lane-reports-2026-10-01/20j-evidence/seg1-brief.md)。
- 接线仍排在 39h 之后（同改 `ManiaPlayfieldRenderer.ts`）。纯函数放新文件的那一段，审过第一阶段后可以先做。

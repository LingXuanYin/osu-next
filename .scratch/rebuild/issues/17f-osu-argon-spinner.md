# 17f：osu 内置转盘照 Argon（盘、环弧、进度弧、刻度与完成态）（追加票）

**阻塞于**：17b（同一个文件 `src/modes/osu/OsuPlayfieldRenderer.ts`）。与 39f（旧版皮肤转盘）同一个渲染函数，串行。**性质**：观感 parity（内置外观）。**起因**：DEBTS **D406**（2026-10-30 leader 写 17b S2 brief 时查出）。

## 现象

- spec 故事 309、473 定了没导入皮肤时的外观对齐 Argon。本仓内置转盘只有三张自绘图：glow、ring、disc（`OsuPlayfieldRenderer.ts` 的 `acquireSpinner`，`src/skin/svg/osuTextures.ts` 的 `spinnerDisc`、`spinnerRing`、`spinnerGlow`），盘按累积角度转。
- 官方 Argon 转盘（`osu.Game.Rulesets.Osu/Skinning/Argon/OsuArgonSkinTransformer.cs:69` 起）由这几块组成：`ArgonSpinner.cs`、`ArgonSpinnerDisc.cs`、`ArgonSpinnerRingArc.cs`、`ArgonSpinnerProgressArc.cs`、`ArgonSpinnerTicks.cs`。
- 完成态（17b 第一阶段审查裁定 3）是这些结构的变化，本仓的三张图上没有对应物：
  - 环弧 0.31 → 0.50，内径 0.02 → 0.044（`ArgonSpinnerRingArc.cs:17-20`、`:47-48`）；
  - 进度弧的背景隐藏（`ArgonSpinnerProgressArc.cs:71-74`）；
  - 圆盘的完成判断与追踪插值（`ArgonSpinnerDisc.cs:192`、`:207-215`）。
  - 目标值都由 `DampContinuously(…, 40)` 逐帧逼近。
- 17b 只做 Argon 的 RPM 读数（`ArgonSpinner.cs:51-75`），完成态与转盘结构归本票。17b 第一阶段规则表 `17b-evidence/seg1/notes-05-rules-spinner.txt` 的 R4、R7c–R7f 已经读过这几块，开工时逐行重核。
- 17b 的纯函数 `argonSpinnerGeometry`（`src/modes/osu/osuFeedbackCurves.ts`）已给出完成态的目标值，本票接它。

## 要建什么

开工时先只读出规则表（每块的几何、颜色、混合、随进度与追踪的变化、淡入淡出），并核其余 Argon osu 部件（滑条体、滑条球、折返箭头、`sliderscorepoint`，`OsuArgonSkinTransformer.cs:54-72`）与本仓内置外观的差别：不一致的逐条登记，归本票还是另开票由 leader 定。再定分段。

## 验收（草案，第一阶段后定稿）

- 端到端从真实入口：转到一个转盘，读完成前后环弧与进度弧的参数；拔线必须红。
- 视觉循环 ≥ 3 轮，对照官方结构。
- 回归：`tests/gameplay-osu-slider-spinner-pooling.spec.ts`、17b 的转盘读数用例、39f 的旧版转盘 spec。

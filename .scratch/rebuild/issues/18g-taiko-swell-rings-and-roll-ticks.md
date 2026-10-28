# 18g：taiko 摇铃的目标环与扩张环、鼓卷上的 tick（追加票）

**阻塞**：18e（同一个文件 `src/modes/taiko/TaikoPlayfieldRenderer.ts`，串行）。与 18b（D240 鼓卷颜色）同改这个文件，谁先开工另一张等它入库。**性质**：功能与观感 parity。**起因**：18e 第一段实现方「没做的」第 4 条，leader 2026-10-19 回源核实，DEBTS **D245**、**D246**。

## 现象与官方（leader 已核，`pinned-b11b274d`）

- **摇铃**（D245，spec 故事 505）：本仓是一个自绘的进度环加图标，18e 起本体缩到 `DEFAULT_SIZE`。官方 Argon 摇铃 `ArgonSwell : DefaultSwell` 有三层：
  - 本体（与打击音符同尺寸）；
  - 目标环：到达判定位置后 `Delay(100).ScaleTo(5, 400, Easing.OutQuint)`（`DefaultSwell.cs:25`、`:164-166`），粗细两层边框 1.4 / 1（`:23-24`），边框色 `YellowDark.Opacity(0.25)`（`:119`）；
  - 扩张环：颜色 `YellowLight`（`:118`）；每次命中 alpha 增加 `clamp(completion / 16, 0.1, 0.6)`（`:136`），每帧尺度按 `DampContinuously` 趋向 `1 + min(4, 4 · completion · 1.3)`（半衰期 35，`:147-148`），alpha 趋向 `completion / 16`（半衰期 250，`:149`）；`completion = numHits / RequiredHits`；
  - 判定后本体 `FadeOut(300, OutQuad)`、`ScaleTo(1.4, 300)`，中心圆同时淡出（`:169-175`）。
- **鼓卷 tick**（D246，spec 故事 62 的 HD 后半句）：本仓不画。官方每个 tick 是 `DrawableDrumRollTick`，尺寸 `DEFAULT_SIZE`（强鼓卷 `DEFAULT_STRONG_SIZE`，`DrawableDrumRollTick.cs:51`），Argon 外观 `ArgonTickPiece`（`tick_size = ICON_SIZE / DEFAULT_SIZE`，`ArgonTickPiece.cs:23-30`，`ICON_SIZE = 20 / 70`，`ArgonCirclePiece.cs:20`）；命中时 `ScaleTo(1.4, 200, OutQuint)` 并 `FadeOut(200, OutQuint)`（`DrawableDrumRollTick.cs:77-83`）。HD 下 tick 与 don/kat 一样淡出（22h 的 taiko HD 规则）。

## 要做的

1. 开工时把 `DefaultSwell`、`ArgonSwell`、`ArgonTickPiece`、`DrawableDrumRollTick`、`DrawableSwell` 读全（层序、颜色、阻尼函数的定义 `Interpolation.DampContinuously`），写成规则表，每行带 `file:line`。
2. 摇铃三层照表实现；阻尼按游玩时间的帧间增量算（与 22h-4 的光斑跟随同一做法，暂停时不走）。
3. 鼓卷 tick 照表实现：池化，与鼓卷同生命周期；命中变换读判定结果；HD 下的淡出接 22h 的现有规则。
4. 钩子 `window.__owVisibility()` 补摇铃两环的尺度 / alpha 与 tick 的位置 / alpha（只增不改既有字段）。

## 验收

1. 端到端：摇铃到达判定位置 100 ms 后目标环开始放大，500 ms 时尺度为 5；连打过程中扩张环尺度随完成度单调增、不超过 5；判定后本体 300 ms 内淡出。鼓卷 tick 的间距与 ruleset 的 tick 时刻一致，命中的 tick 200 ms 内放大到 1.4 并淡出；HD 下 tick 照 22h 的规则淡出。每条一根拔线，必须红。
2. 视觉循环三轮（摇铃连打中、完成瞬间；长鼓卷带 tick；HD 下的鼓卷）。
3. 回归：`18c`、`18d`、`18e`、两个 39d、`22h2`、22h-4 的 taiko HD 用例、`gameplay-four-modes`，逐文件记通过数；`npm run check` 退出 0。

档位 sonnet xhigh；开浏览器，排进浏览器通道。关票时核销 D245、D246。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/18g`（分支 `lane/18g`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/18g-evidence/seg1-brief.md)。第二阶段开浏览器：跑新 spec、端到端拔线、视觉循环、回归。
- 档位 haiku max，不照上面写的 sonnet xhigh：所有者 2026-10-19 要求派出去的活先用最便宜的档，审查不过再升档。17d、20f 也是这样派的。
- 与 17d 修复轮、21b-1 b1 段同时进行，文件不重叠：本票改 `TaikoPlayfieldRenderer.ts` 与 `visibilityHook.ts`；17d 改 `OsuRuleset.ts`；21b-1 改 `GameplayMenu.svelte`、`Gameplay.svelte`。
- 阻尼直接用 `src/engine/clockInterpolation.ts` 的 `dampContinuously`（已逐字对应官方 `Interpolation.DampContinuously`），不另写一份。
- 同改 `TaikoPlayfieldRenderer.ts` 的 39j、25e、18b 排在本票入库之后。

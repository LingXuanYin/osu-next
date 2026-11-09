# 16f：暂停菜单照官方：键盘语义与按钮外观（追加票）

**Status:** done

**阻塞**：16c S4b（`Gameplay.svelte` 的 `onGlobalKeydown` 在它的所有权里；S4b 只实测暂停时的焦点，不改 `PauseMenu.svelte`）。**性质**：功能 parity。**起因**：46 号票的代码级审计（P3），DEBTS **D234**；按钮外观由 B 段渲染态扫描追加，DEBTS **D239**。

## 现象

- **本仓**：`Gameplay.svelte` 的 `onGlobalKeydown`（`:744-748`）对 Escape 无条件 `requestPause`；暂停中再按 Escape 不恢复。`PauseMenu.svelte` 的按钮是普通 `<button>`，没有按钮间移动与键盘激活的语义，没有 `role="dialog"`，打开时不移动焦点。
- **官方**（leader 回源核过，`pinned-b11b274d`）：
  - `GameplayMenuOverlay.OnPressed`（`GameplayMenuOverlay.cs:209-231`）：`SelectPrevious` / `SelectNext` 在 `InternalButtons` 里移动，`Back` 触发 `BackAction`，`Select` 触发 `SelectAction`（激活当前选中项）。
  - `PauseOverlay.BackAction`（`PauseOverlay.cs:17-22`）：有按钮就触发第一个（继续），否则 `OnResume`。
  - `PauseOverlay.OnPressed`（`:24-31`）：`PauseGameplay`（Escape 的玩法动作）直接触发第一个按钮。
  - 暂停菜单是焦点容器（`OsuFocusedOverlayContainer` 语义）。

## 要做的

1. **设计**（只读，先交 leader 审）：本仓把 Escape 分给 `Back` 还是 `PauseGameplay`——两者在官方都指向「继续」，选一条并写明依据；上下键的移动用哪套（本仓 `GlobalAction` 的 `SelectPrevious/SelectNext` 已存在）；焦点是照官方「无初始焦点、上下键移动选中项」还是用 DOM 焦点（两者不能混）。
2. **实现**：`PauseMenu.svelte` 与 `Gameplay.svelte` 的键盘入口；`Gameplay.svelte` 的改动与 16c S4b 合流后再动手。
3. **端到端**：暂停中按 Escape 恢复；上下键改变选中项、Enter 触发（恢复 / 重开 / 退出各一条）；暂停打开时焦点位置符合选定方案。

## 验收

1. 规则表逐条带官方 `file:line`。
2. 新用例每条一根拔线，必须红。
3. 回归：`gameplay-pause-fail`、`16c-skip-intro`（S4b 的）、`gameplay-four-modes` 逐文件记通过数；`npm run check` 退出 0。

## 范围追加（2026-10-19，leader 分拣 46 号票 B 段时，DEBTS D239）：按钮外观照官方 `DialogButton`

- **本仓**：`PauseMenu.svelte:22-24` 是三个同款灰底按钮，「退出」只把文字和描边染成 `--danger`（`:75-78`）。B 段渲染态量得「退出」3.8:1（[报告](../lane-reports-2026-10-01/46-impeccable/B-seg2-report.md)）。
- **官方**（leader 回源核过）：
  - 三个按钮按角色着色：继续 `colours.Green`、重开 `colours.YellowDark`、退出 `Color4(170, 27, 39)`（`GameplayMenuOverlay.cs:144-150`）；
  - `DialogButton` 的结构：整行灰底（`backgroundColour = OsuColour.Gray(34)`，`DialogButton.cs:191`）、中间一块斜切色块（`Colour = ButtonColour`、`Shear = OsuGame.SHEAR`、黑色 0.2 半径 5 的阴影，`:120-131`）、白色粗体字（`:163-169`），悬停时两侧渐变光（`:297-299`）。
  - 文字是白字压在色块上，不是彩色字。B 段报告里「官方退出约 2.5:1」是按红字算的，前提不成立；照官方结构改完，对比度跟着解决，用渲染像素复量。
- **色值**：三色进令牌；`Green`、`YellowDark` 的 hex 在 `OsuColour.cs`，开工时读出来写进注释。
- 键盘语义与外观同改 `PauseMenu.svelte`，一起做，验收各自成条。与 46c 同改 `PauseMenu.svelte`（缩放），本票在前。
- 验收追加：三个按钮的色块颜色与官方角色一致；文字对比度用渲染像素量，≥ 4.5:1；视觉循环最少三轮（暂停菜单静止、悬停「退出」、键盘选中「重开」）。关票时核销 D239。

## 并进 21b-1 第二阶段（2026-10-27，leader）

21b-1 把暂停层与失败层做成了共用的 `GameplayMenu.svelte`。本票要改的正是这一组按钮与按键（21b 票面「21b-1 第一阶段审查」）。
- **键盘语义（D234）**：21b-1 第一阶段已经实现。上下键循环选择，Enter、Space 确认，悬停即选中；暂停层上按返回键点「继续」（`PauseOverlay.cs:17-23`）；键位读 `src/settings/keybinds.ts` 的槽。焦点方案见 21b-1 的裁定 g：菜单按钮可以用 Tab 聚焦，方向键的选中与 Tab 的焦点不能各指一个按钮。
- **按钮外观（D239）**：并进 21b-1 第二阶段的视觉，照上面「范围追加」做。失败层的两个按钮用同一套。
- 本票的验收 1–3 与「范围追加」的验收，并进 21b-1 第二阶段。21b-1 第二阶段过了，本票随之关票，核销 D234、D239。

## 关票（2026-10-28，leader）

随 21b-1 关票，核销 D234、D239。验收 1–3 与「范围追加」的验收在 21b-1 第二阶段做完：键盘语义的端到端与拔线在 b1 段，按钮外观、渲染像素对比度（≥ 3:1，按钮字是大字，a 段订正）与视觉循环在 b2 段。见 [21b 票面](21b-save-failed-score.md)「21b-1 b1 段审查」「21b-1 b2 段审查与关票」。

- 订正上面「官方」一节的「暂停菜单是焦点容器」：`GameplayMenuOverlay` 继承 `OverlayContainer`（`GameplayMenuOverlay.cs:35`），不请求焦点（framework `OverlayContainer.cs:13-30`）。本仓打开时不移焦点、无初始选中，与官方一致。
- `role="dialog"` 拆出 D317 → [46c](46c-scaling-chain.md)。

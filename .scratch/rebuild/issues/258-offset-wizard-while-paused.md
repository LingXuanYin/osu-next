# 258：暂停中设置里的「偏移向导」按钮静默无反应

**Status:** ready-for-agent

**类别**：bug（交互 parity，待核对） · **区域**：设置抽屉 / 偏移向导
**来源**：257（c-pauseov，2026-11-19）旁支，见 `close-2026-11-14/c-pauseov.md`。

## 现象

257 照官方放行了暂停与休息时的设置抽屉。但偏移向导的入口 `src/App.svelte:323` 的 `openOffsetWizard` 仍按游玩相位拦，所以暂停中点设置里的「偏移向导」按钮没有任何反应，也没有提示。向导会占用音轨和时钟，与暂停中的游玩冲突。

## 待定

先核对官方：游玩期间（暂停中）能不能打开对应的偏移校准界面。若官方不可开，就照官方把按钮置灰，或不显示。若官方可开，就照官方的处理顺序实现。不论哪种，按钮都不能是「点了没反应」。

## Comments

- 2026-11-19 leader 分诊：转为 ready-for-agent。以下为合同。

## Agent Brief

**Category:** bug
**Summary:**
1. 先核对官方：游玩暂停时，设置里的偏移校准入口能不能用。看 `osu.Game/Overlays/Settings/Sections/Audio/OffsetSettings.cs`（或钉住树里的对应文件）、`BeatmapOffsetControl`、`Player` 暂停态，把 `file:line` 写进报告。
2. 按核对结果二选一：
   - 官方不可用：照官方的禁用方式，把按钮置灰或隐藏，并附官方的提示文字。
   - 官方可用：照官方的处理顺序实现。
3. 不能出现点了没反应的情况。

先红：暂停中打开设置，偏移向导入口的状态与官方一致。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3）。
- [ ] 257、123、gameplay-pause-fail 远端全绿；`npm run check` 退出 0。

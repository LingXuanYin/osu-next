# 146：恢复门在光标隐藏或不在游玩区时应直接放行；键盘继续时门里看不到光标

**Status:** needs-triage

**类别建议**：bug（交互 parity） · **区域**：游玩 / 暂停恢复
**来源**：128（c-cursor，2026-11-17）实现方旁支，见 `close-2026-11-14/c-cursor.md`。

## 现象

1. **官方** `OsuResumeOverlay.cs:69-73`：`PopIn` 时如果光标隐藏或不在游玩区内，直接 `Resume()`，不出门。**本仓** `Gameplay.svelte:924-927` 的 `showResumeGate` 不做这个判断，门照样出现，要点击橙色光标才能继续。
2. 最近一次输入不是鼠标时（例如用 Esc 暂停、Enter 继续），菜单光标是收起的（`setHideOnNonMouseInput(true)`），门里的游玩光标又只在指针悬停在门上时显示，所以门里看不到任何光标，要动一下鼠标才出现。官方游玩光标的行为还没核对。

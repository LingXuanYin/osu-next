# 131：Ctrl+T 收起工具栏后，设置抽屉上方留出空隙

**Status:** needs-triage

**类别建议**：bug（观感 parity） · **区域**：外壳 / 设置抽屉
**来源**：118（c-ux-shell，2026-11-16）实现方报告的范围外发现，见 `close-2026-11-14/c-ux-shell.md`。

## 现象

- **本仓**：设置抽屉固定在 `top: var(--toolbar-height)`（`src/App.svelte:1793`）。Ctrl+T 把工具栏收起后，抽屉不跟着上移，上方空出一条。
- **官方**：overlay 的位置跟着工具栏的实时偏移走，见 pinned-b11b274d `OsuGame.cs:1720-1723`。

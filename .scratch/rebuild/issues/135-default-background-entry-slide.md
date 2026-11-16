# 135：默认背景缺入场位移 MoveToX(−50→0)

**Status:** needs-triage

**类别建议**：bug（观感 parity） · **区域**：背景
**来源**：117（c-ux-menu，2026-11-16）实现方报告的范围外发现，见 `close-2026-11-14/c-ux-menu.md`。

## 现象

- **官方**：背景屏入场时从 x = −50 移到 0，见 `BackgroundScreen.cs:83-87`。
- **本仓**：没有这段位移。

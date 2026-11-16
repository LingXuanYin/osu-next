# 134：主菜单 logo 基准直径与命中区要照官方核一遍

**Status:** needs-triage

**类别建议**：bug（观感 / 交互 parity） · **区域**：主菜单 / 共享 logo
**来源**：117（c-ux-menu，2026-11-16）实现方报告的范围外发现，见 `close-2026-11-14/c-ux-menu.md`。

## 现象

- **基准直径**：
  - 本仓：200，见 `src/screens/menu/menuLogoLayout.ts:14`。
  - 官方：约 432 本地单位，见 `OsuLogo.cs:42`、`IntroSequence.cs:21`。
  - 117 只把长度改成乘 u，没有核整条缩放链。
- **命中区**：
  - 官方：随 logo 一起缩放，见 `OsuLogo.cs:89`。
  - 本仓：按钮是固定大小的圆，logo 悬停放大到 1.1 后，多出来的外圈不响应悬停。

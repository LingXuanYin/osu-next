# 99：结算页没有谱面背景

**Status:** needs-triage

**类别建议**：bug（功能 / 观感 parity） · **区域**：结算页
**来源**：收尾批次段 c-menu2（2026-11-16，50h）实现方回报

## 现象

`src/screens/Results.svelte` 没有背景层。官方结算页继承 `ScreenWithBeatmapBackground`（pinned-b11b274d `osu.Game/Screens/Ranking/ResultsScreen.cs:40`），`:399-403` 把谱面背景模糊并压到 0.5 灰。50h 要求结算页也挂视差，因此做不到。

补背景层时挂上 `backgroundParallax` 就有视差（结算页的每屏系数已经是缺省 1）。

## 证据

- c-menu2 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-menu2.md`「旁支」1。

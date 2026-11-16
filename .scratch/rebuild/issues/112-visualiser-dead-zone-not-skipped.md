# 112：主菜单频谱环没有跳过死区内的条

**Status:** needs-triage

**类别建议**：bug（观感 parity，影响很小） · **区域**：主菜单 logo 频谱
**来源**：收尾批次段 c-perf（46b，2026-11-16）实现方回报

## 现象

官方会跳过振幅低于死区的条：pinned-b11b274d `LogoVisualisation.cs:211`，`if (audioData[i] < amplitude_dead_zone) continue;`。

本仓的 `src/screens/menu/logoVisualiser.ts:70` 导出了 `AMPLITUDE_DEAD_ZONE`，但 `createVisualiserRoundPath`（`:280-283`）每根条都画。46b 之前的 rect 版本也是这样。影响是在 D=200 时多出一些不超过 0.46 px 的细条。

## 建议做法

在拼 path 的循环里照官方跳过死区内的条，单测补一条「低于死区的条不进 path」。

## 证据

- c-perf 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-perf.md`「范围外发现」1。

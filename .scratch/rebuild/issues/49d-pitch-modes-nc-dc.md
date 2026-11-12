# 49d：NC / DC 非默认速度时 tempo 与 frequency 没分开调；WU / WD / AS 保持音高路径未做

**Status:** needs-triage

**类别建议**：enhancement · **区域**：mods
**来源**：（23c）NC / DC 非默认速度时官方 tempo 与 frequency 分开调（ModNightcore.cs:41-58）；WU / WD / AS 的保持音高路径未做；收尾批量开票 2026-11-13，leader roster

## 现象

23c 关票（4a474e04）后的余项：官方 NC / DC 的 `Frequency` 钉在默认速率（1.5 / 0.75），`Tempo` = 速率 ÷ 默认速率；本仓 NC / DC 一律把全部速率放在 Frequency 上。WU / WD / AS 关掉 `AdjustPitch` 的时间伸缩路径没有做。

## 证据

- src/mods/modSettingsConsumers.ts:166-186 `trackTempoOf`：只循环 `['DT', 'HT']`，其余一律返回 1；注释写明 NC / DC 固定走 Frequency、WU / WD / AS 按默认走 Frequency。
- src/mods/pitchPreservation.ts:11 规则表行（NC / DC：Frequency 钉默认，Tempo = 速率 ÷ 默认）；文末「仍是退化实现的地方」写明 WU / WD / AS 未做。
- 官方：ModNightcore.cs:41-58、ModDaycore.cs:31-48（pinned-b11b274d）。

## 核实（2026-11-13，集成分支当前提交）

present：`trackTempoOf` 对 NC / DC / WU / WD / AS 恒返回 1，仍未分开调。

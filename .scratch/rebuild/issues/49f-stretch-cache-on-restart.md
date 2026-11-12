# 49f：重开不缓存时间伸缩结果

**Status:** needs-triage

**类别建议**：enhancement · **区域**：游玩
**来源**：（23c）重开不缓存伸缩结果（收尾批量开票 2026-11-13，leader roster）

## 现象

条目只有这一句。

## 证据

- src/screens/Gameplay.svelte:2589：每次起局 `trackTempo !== 1` 都调 `stretchTrack(audioManager.context, runClock.decodedTrack!, trackTempo)`。
- src/audio/stretchTrack.ts:17：每次新起一个 worker 算一份新 AudioBuffer，算完即停；src 内没有按 (音轨, tempo) 缓存的结构（git grep stretchCache 无结果）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：重开会重新算一遍。

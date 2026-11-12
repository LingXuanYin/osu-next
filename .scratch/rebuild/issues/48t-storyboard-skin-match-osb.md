# 48t：故事板皮肤层按小写 basename 匹配，且取归档第一个 .osb

**Status:** needs-triage

**类别建议**：bug · **区域**：皮肤
**来源**：（37c）故事板皮肤层按小写 basename 匹配（官方完整相对路径）；取归档第一个 .osb（官方按主故事板文件名）；收尾批量开票 2026-11-13，leader roster

## 现象

谱面自带素材层按小写 basename 索引（忽略目录），官方用完整相对路径匹配；故事板加载取归档里遍历到的第一个 `.osb`，官方按主故事板文件名选。

## 证据

- src/skin/import/LegacySkinLayer.ts:124-131：`#byBasename`，键为 basename 小写，重名时先到先得（`if (!has) set`）。
- src/skin/import/beatmapSkinLayer.ts:58 `buildBeatmapSkinLayer(archive, beatmap)` 经此层给故事板皮肤层取图（src/screens/Gameplay.svelte:2496）。
- src/screens/Gameplay.svelte:368-374：遍历 `archive.files`，第一个以 `.osb` 结尾的文件即取用并 `break`。

## 核实（2026-11-13，集成分支当前提交）

present：两处仍是上述行为。

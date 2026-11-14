# 71：回放面板里「播放」「分析设置」两组的底色与视觉、音频两组不同

**Status:** needs-triage

**类别建议**：bug · **区域**：观看回放
**来源**：62 号票分诊（2026-11-14）的附带发现

## 现象

同一个回放面板里有两种组底色：「播放」「分析设置」两组是 WatchControls 手写的，黑底、透明度 0.1 到 1；「视觉」「音频」两组复用过渡屏右栏的组件，底色是 `--surface-2`。官方四组都是 PlayerSettingsGroup，同一个底色。

## 证据

- 本仓 `src/replay/WatchControls.svelte:413-425`（<pruned> 上的行号）；`src/screens/loader/LoaderSettingsGroup.svelte:98-103`。
- 官方 pinned-b11b274d `osu.Game/Overlays/SettingsToolboxGroup.cs:89-94`：底色取 `colourProvider.Background4`；`osu.Game/Screens/Play/Player.cs:125-128` 缓存 Purple 色板，所以四组同色。
- 色值按 SPEC §0 由本仓自选，只要求四组一致、层次照官方。

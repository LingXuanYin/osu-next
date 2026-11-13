# 58：谱面皮肤层的配置文件应是 .osu 本身，不读归档里的 skin.ini

**Status:** needs-triage

**类别建议**：bug · **区域**：皮肤
**来源**：48t 分诊（2026-11-14）的附带发现

## 现象

谱面自带素材层构造时读归档里任意以 `skin.ini` 结尾的文件当配置。官方的谱面皮肤以 `.osu` 文件本身作配置来源（颜色、连击色等来自 `.osu` 的 `[Colours]` 段），不读 `skin.ini`。

## 证据

- src/skin/import/beatmapSkinLayer.ts 的 `buildBeatmapSkinLayer` 在归档里找以 `skin.ini` 结尾的文件。
- 官方 pinned-b11b274d `osu.Game/Skinning/LegacyBeatmapSkin.cs:36`：构造 `LegacySkin` 时传 `beatmapInfo.Path`（`.osu` 文件）作为配置文件名。

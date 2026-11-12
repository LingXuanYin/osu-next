# 48u：游玩屏挂着时改谱面皮肤 / 谱面颜色挂起到下一局，官方即时生效

**Status:** needs-triage

**类别建议**：enhancement · **区域**：皮肤
**来源**：（16e）游玩屏挂着时改谱面皮肤 / 谱面颜色挂起到下一局（currentSkin pendingSwitches），官方 BeatmapSkinProvidingContainer.cs:44-46 即时 TriggerSourceChanged——要即时生效需纹理桥支持游玩中换层预载；…；收尾批量开票 2026-11-13，leader roster

## 现象

16e 关票时 leader 裁定为已知偏离；即时生效需纹理桥支持游玩中换层预载。游玩屏挂着时改谱面皮肤 / 谱面颜色，本仓挂起到下一局才应用。

## 证据

- src/skin/currentSkin.ts:450-451（写入 pendingSwitches 并持久化）、:466（读取优先 pendingSwitches）、:494（pendingSwitches 声明）、:508-510（恢复时才 setSwitches）、:548、:594（注释：开关此前完全不看 applyDeferred）
- 官方：pinned-b11b274d osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:44-46（即时 TriggerSourceChanged）

## 核实（2026-11-13，集成分支当前提交）

仍存在：游玩期间的皮肤切换仍走 pendingSwitches 延迟应用。

# 322：mod 卡补官方的描述行，互斥时卡片变灰

**Status:** needs-triage

**类别**：enhancement（复刻缺口） · **区域**：mod 面板
**来源**：2026-11-22，分诊 308 时发现。

## 现象

- 官方 mod 卡自带一行 Description（`osu.Game/Overlays/Mods/ModPanel.cs:33`、`ModSelectPanel.cs:137-143`）。
- 已选的 mod 与某张卡互斥时，那张卡变灰（`IncompatibilityDisplayingModPanel.cs:50-56`）。
- 本仓两样都没有，43j 票面也没有裁定。

## 待定

1. 描述表与 308 共用（308 先做）。
2. 卡片多一行字以后，面板列宽与滚动要重看。

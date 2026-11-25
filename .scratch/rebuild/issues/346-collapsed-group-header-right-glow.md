# 346：收起的难度分组标题右侧横向渐亮，官方收起且未选中时没有这一层

**Status:** needs-triage

**类别**：观感 parity · **区域**：选歌页轮播
**来源**：2026-11-25，340 段第 5 项的截图（`impl/c-ssdetail340` 报告目录 `c-ssdetail340/item5-r3-9plus-collapsed.png`、`item5-r3-6star-collapsed.png`；第一轮的 `item5-difficulty-header-9plus-unhovered.png` 已经有）。

## 现象（实测，截图读数）

- 按难度分组、收起的组标题，右半边横向渐亮：9 星以上绿通道 41 → 58，6 星 103 → 120，三轮截图数值相同。
- 第一轮把鼠标移到 (0,0)、等 30 帧后再拍，右半边仍渐亮；`::after` 悬停层不透明度 0，`keyboardSelected` 为 null（`item5-header-layers-9plus.json`）。拍收起图时指针位置后来没再记录。

## 线索（读代码，没有验证）

- 官方组标题（`osu.Game/Screens/Select/PanelGroupStarDifficulty.cs:63-125`）在收起时能横向变亮的只有两层：三角纹理（`TrianglesV2`，本仓没实现）和发光（只在展开时 0.4，左亮右透明，`:184`）。
- 官方面板的选中层（`osu.Game/Screens/Select/Panel.cs:277-284`）是左 0、右 0.5 的强调色渐变，只在 `Expanded || Selected` 时淡入（`:290` 起）。本仓对应 `src/screens/PanelLayers.svelte:173-191`（`.pl-selection` / `.pl-pulse`）。340 起组标题的 `--pl-accent` 是组色，所以这层亮的时候是彩色的。
- 待查：收起、未选中的组标题上 `.pl-selection` 是不是 `is-lit`，或者别的层在画这道渐变。

## Comments

- 2026-11-25 leader：340 增量审查顺带发现，无色带的普通组标题（官方 `osu.Game/Screens/Select/PanelGroup.cs:94`）在本仓也多一个 `padding-left: 10` 的偏移，折角离左缘 10 单位（官方 `Panel.cs:113` 的 `X = CORNER_RADIUS` 是面板位置偏移，不是内容边距）。分诊时一起看。

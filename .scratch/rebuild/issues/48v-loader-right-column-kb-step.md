# 48v：过渡屏右栏键盘 5% 步进未做

**Status:** needs-triage

**类别建议**：enhancement · **区域**：过渡屏
**来源**：（16e）右栏键盘 5% 步进未做（设置页也是 1%）。（收尾批量开票 2026-11-13，leader roster）

## 现象

过渡屏右栏滑条键盘步进是 1%，设置页同样是 1%。

## 证据

- src/screens/loader/LoaderSettingsGroups.svelte:104-108：`<input type="range" min="0" max="100" step="1">`，方向键步进 1%。
- src/settings/SettingsScreen.svelte:936、:1172：`step="0.01"`，同为 1%。
- 官方：osu-framework pinned-framework-2026.629.0 osu.Framework/Graphics/UserInterface/SliderBar.cs:193：`KeyboardStep != 0 ? KeyboardStep : (Max − Min) / 20`，即未设 KeyboardStep 的滑条一步 5%；pinned-b11b274d osu.Game/Overlays/Settings/Sections/Audio/VolumeSettings.cs:27 等处显式设了 0.01f。过渡屏右栏对应的官方各条滑条是否设了 KeyboardStep 没有逐条核。

## 核实（2026-11-13，集成分支当前提交）

仍存在：步进是 1%。

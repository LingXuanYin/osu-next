# 59：选歌页脚按钮各自的强调色，以及 Mods 浮层打开时按钮的配色反转

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：49l 分诊（2026-11-14）Out of scope 里的两项

## 现象

1. 本仓三个页脚按钮（Mods / Random / Options）共用一个 `--accent`；官方各有自己的强调色。
2. Mods 浮层打开时，官方 Mods 按钮配色反转（底色 = 强调色，文字 / 图标 / 底条 = 最深背景色）；本仓没有。

## 证据

- 官方 pinned-b11b274d：`FooterButtonMods.cs:97` Lime1、`FooterButtonRandom.cs:35` Blue1、`FooterButtonOptions.cs:41` Purple1；`ScreenFooterButton.cs:48-56` AccentColour，`:237-239` 打开态配色。
- 本仓 src/screens/SongSelect.svelte 页脚按钮发光与底色都取同一个 `--accent`（49l 核实：:6097、:6184-6191）。
- 色值规则：`docs/SPEC.md` §0「具体色值原创选取、不精确复制官方任何已知蓝色系 hex」。

# 60：22i「定制区下拉」偶发红：下拉点开后很快自己收回

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌 / 共享控件
**来源**：收尾批次段 c-ss1（2026-11-14）实现方回报

## 现象

`tests/22i-mod-settings.spec.ts:224`（mod 定制区里的下拉）本机偶发红：c-ss1 分支重复跑 4 次 3 红，集成分支 `<pruned>` 基线同样 4 次 3 红。失败时下拉点开后很快又收回。

## 证据

- `src/shell/Dropdown.svelte:303-314`：在 scroll / blur / resize 时收起下拉。定制区展开时有动画与滚动，可能在点开之后触发了收起。
- 44 段 C 的记录里也见过这条偶发。
- 报告：c-ss1 分支 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss1.md`。

## 要查清的

收起是谁触发的（哪个 scroll / blur / resize 事件、来自哪个元素），以及官方 `OsuDropdown` 在同样情形下会不会收起。是产品行为就照官方修，是用例时序就改用例。

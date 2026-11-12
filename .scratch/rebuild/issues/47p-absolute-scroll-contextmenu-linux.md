# 47p：选歌页右键拖动绝对滚动：Linux 上按下即发 contextmenu，手势后补发菜单多一次

**Status:** needs-triage

**类别建议**：bug · **区域**：选歌
**来源**：（43m 诊断）Linux Chrome 在按下时发 contextmenu、Windows 在松开后：songSelectScrollInput.ts createAbsoluteScrollSession 在手势后补发菜单，Linux 上会多一次（远端 43m TR19a 红即此）；（43v 门禁）Linux 上 Chromium 在右键按下时就发 contextmenu，按下那一刻的 contextmenu 是否被吞、原生菜单会不会盖住拖动，未在 Linux 上验证；43m TR19a（Linux contextmenu 时机，产品问题已记 needs-triage）；收尾批量开票 2026-11-13，leader roster

## 现象

Linux Chromium 右键顺序是 `pointerdown → contextmenu → pointerup`，Windows 是 `pointerdown → pointerup → auxclick → contextmenu`。选歌页空白处右键拖动做绝对滚动时，会话在右键松开后一律记「欠一次 contextmenu」；Linux 上手势期间的 contextmenu 已经来过，欠的那一次落空，之后到来的第一个 contextmenu 会被多吞一次（或标记活到下一次 pointerdown）。按下那一刻的 contextmenu 是否被吞、原生菜单是否盖住拖动，未在 Linux 上验证。43d :516 另有门禁修 fix/gate-43v（f0513142，本机 9/9），不并入本票。

## 证据

- src/screens/songSelectScrollInput.ts:240-262 `createAbsoluteScrollSession`：`end('right-release')` 在进行中被结束时一律 `owed = true`，不看手势期间 `contextMenu()` 是否已被调用过；`contextMenu()` 进行中返回 true，欠一次时返回 true 并清标记。
- src/screens/songSelectScrollInput.ts:225-227 注释自己写明 Linux 顺序下「标记设上却没等到配对的 contextmenu」，靠下一次 pointerdown 清。
- src/screens/SongSelect.svelte:1306-1325（按下 / 松开处理）、:1392-1394（`handleAbsoluteScrollContextMenu`）、:3089（窗口捕获监听）。
- tests/43m-songselect-keyboard-traversal.spec.ts:1051 TR19a 断言「松开后欠的那次 contextmenu 被吞、恰好一次」。
- 官方：Carousel.ScrollContainer.cs:193-231（pinned-b11b274d）右键按下 / 松开结束绝对滚动。

## 核实（2026-11-13，集成分支当前提交）

present：「松开时一律记欠一次」的逻辑仍在，Linux 事件顺序下会多吞一次。原生菜单是否盖住拖动、按下时 contextmenu 的实际表现只读代码判断不了，需要在 Linux Chromium 上复现。

# 47r：退出游玩的离场窗口里 ArgonHud 的 ResizeObserver 取不到 beatmap，抛 pageerror

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：（34c 段 C 报）ArgonHud.svelte measurePlayfield 的 ResizeObserver 在退出游玩的离场窗口里读 mode，screen 已切走取不到 beatmap → pageerror「Cannot read properties of undefined (reading 'general')」。产品缺陷。（收尾批量开票 2026-11-13，leader roster）

## 现象

离场窗口里 screen 已切走，ResizeObserver 回调读 mode 时取不到 beatmap，抛 pageerror。

## 证据

- src/screens/hud/ArgonHud.svelte:161-176：measurePlayfield 里 `untrack(() => mode) === 'osu'` 读 mode 属性；:186-188 ResizeObserver 以它为回调，直到 onMount 的清理函数才断开。
- src/screens/Gameplay.svelte:3006：`<ArgonHud mode={beatmap.general.mode} ...>`，Svelte 5 的属性是惰性取值，子组件每次读 mode 都会重新求 `beatmap.general.mode`；`beatmap` 是 Gameplay 的 prop（:201）。

## 核实（2026-11-13，集成分支当前提交）

仍存在：回调读 mode 会重新求 `beatmap.general.mode`，没有对 beatmap 已被拆走的保护。beatmap 具体何时变 undefined 没有运行验证（只读代码）。

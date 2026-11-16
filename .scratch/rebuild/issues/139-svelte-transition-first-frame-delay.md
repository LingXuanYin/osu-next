# 139：Svelte 过渡的第一帧晚 33–84 ms（全站所有进出动画）

**Status:** needs-triage

**类别建议**：bug（观感 / 时序 parity，系统性） · **区域**：全站动效基建
**来源**：120（c-ux-select，2026-11-16）实现方报告，见 `close-2026-11-14/c-ux-select.md`。

## 现象

- Svelte 5 的过渡会先放一个占位动画，下一帧才建真正的动画，见 `node_modules/svelte/src/internal/client/dom/elements/transitions.js` 的 `animate`。
- 结果是所有用 Svelte `transition:` / `in:` / `out:` 的进出动画，第一帧都比状态切换晚 33–84 ms（120 在远端 60 Hz 下测得）。
- 官方的 transform 是在状态切换的同一帧开始的。

## 分诊时要定

- 是否绕开 Svelte 过渡、改用 WAAPI（`element.animate`）。可以考虑做一个共用的 action 或 helper，各处逐步迁移。
- 先量一遍：119–123 新加的动效里，有多少是走 Svelte 过渡的。

# 190：设置 / 校准向导 / 首次运行打开关闭时给 .screen-stage 切 inert，整树样式重算

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：外壳 App.svelte
**来源**：186（c-inert，2026-11-18）的范围外发现，见 `close-2026-11-14/c-inert.md`。

## 现象

`src/App.svelte:1722` 的 `.screen-stage inert={settingsOpen || offsetWizardOpen || firstRunState.open}`：切换时对舞台子树整树样式重算（实测 84 个元素时 3.0 ms，最大 5.2；舞台上是选歌页时元素数可达数百，见 177 的 480–550）。与 177（`SongSelect.svelte` 的 `inert={receding}`）、139（Results 根节点 inert）同一类。

## Agent Brief

**Category:** bug
**Summary:** 在舞台上分别是主菜单、选歌页、游玩时，远端 trace 量打开 / 关闭设置面板那一帧的样式重算。超过 4 ms 的，照 139 / 186 的做法换掉 `inert`（焦点移出 + 拦截 Tab 的 focusin 守卫 + `aria-hidden`，指针由面板自身遮罩挡），面板滑入动画的起步帧不再被整树重算拖住。官方没有对应物，这是网页层的可访问性约束，`aria-hidden` 与焦点隔离必须保留等价语义。
**Acceptance criteria:**
- [ ] 报告给出三种舞台下的读数（改前 / 改后）。
- [ ] 先红：舞台根节点不被设 inert，且设置打开期间 Tab 不进入舞台、读屏看不到舞台（沿用 139 第 4 条 / 186 的判法）。
- [ ] 设置面板相关 spec（38 系列、46 系列等）远端全绿；截图三轮、impeccable；`npm run check` 退出 0。

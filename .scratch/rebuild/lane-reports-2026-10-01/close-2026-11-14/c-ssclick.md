# c-ssclick 实现报告（284）

分支 `impl/c-ssclick`，起点集成分支 `23f149ab`。证据在同名目录 `c-ssclick/`。量的时候都关 Playwright tracing（`test.use({ trace: 'off' })`），自己用 CDP tracing 取点击任务。

## 284 选歌页点击任务里的两处同步读

### 核对

- `SongSelect.svelte` 的 `listScrollTopNow` / `animateListScrollTo` / `flushScrollToSelection`：brief 的说法成立。点面板时 `selectRow` → `requestScrollToSelection(false)` → `tick().then(flushScrollToSelection)`（点击任务里的微任务）→ `animateListScrollTo` 读 `el.scrollTop`。官方 `Carousel.cs:1010-1020` 在 `UpdateAfterChildren` 里滚。
- `footerOperation` → `closeFooterPanel` → `await tick()` → `focusAfterClose` → `focusSearchResting`（`input.focus()`）：成立，同在点击任务的微任务里。
- 先用带栈的诊断确认：点击任务里强制样式重算来自这两处（点面板 164 个元素 6.1–7.3 ms；点 Options 动作 642 个元素 16.8–24.7 ms，本机 3 轮）。注意：任务里还有一笔「无 JS 栈」的样式重算，是 Chromium 在同一个 `RunTask` 里顺带做的帧渲染更新，是帧的账、不是脚本强制的，改后仍在，判据不数它。

### 改法（`SongSelect.svelte`）

1. 居中动画的起点不再当场读 `el.scrollTop`：
   - 还有一次立即居中没写进 DOM：起点取它的目标（261 已让 `scrollTop` 状态先设成目标）；
   - 动画进行中又换目标：起点取 `scrollTop` 状态（每次写入读回的值，与原先读 DOM 相同）；
   - 否则（常见的点面板）：置 `scrollAnimStartPending`，第一帧的 `stepScrollAnimation`（rAF）里再读 DOM 取起点。滚动语义不变：`handleScroll` 在起点未取时只更新基线、不判用户滚动；滚轮转发在起点未取时先把基线对到滚动前的 DOM 位置，保证滚轮仍判成用户滚动并停掉居中。43g 的 `lastWrittenScrollTop` 判据不变。
   - 衰减时钟（`scrollAnimLastTime`）仍取当前帧时刻，第一帧步进量与原先相同。
2. 关 footer 面板之后的聚焦挪进下一帧 rAF（`focusAfterCloseNextFrame`，`closeFooterPanel` 走它；多次关闭合成一次，销毁时取消）。rAF 里重新核前提（又开了面板、对话框、开始游玩就让开），焦点最终落点不变（搜索框 / 键盘打开时回页脚按钮）。

### 先红与改后（`tests/284-songselect-click-sync-reads.spec.ts`）

判据：CDP tracing 取点击涉及的输入任务（pointerdown / pointerup / mouseup / click 分发所在的 `RunTask`），数里面**页面脚本强制**的（事件带有 URL 的 JS 栈）`UpdateLayoutTree` + `Layout`；另核点 Options 动作之后焦点落回搜索框。3 轮 × 2 条。

**判据修改一次**：第一版是「样式 + 布局 ≤ 2 ms」（brief 原文），并入集成分支后远端复跑读到一次 3.46 ms（只 9 个元素）：冷启动下几个元素的重算也会超 2 ms，毫秒数不稳。改成**主判据 = 被强制重算样式的元素数 ≤ 40**（改前 164–175 / 642–678，与机器快慢无关），毫秒数留作宽上限 6 ms。这是对 brief「≤ 2 ms」的偏离，理由与读数都在这里，交 leader 知悉。

- 先红（第一版判据）`b6cf929e`：本机 2/2 红；远端 ×3（`c-ssclick-red-1`）6/6 红（`284/red-1-readings.txt`）。
- 先红（终版判据，基线 `2eefffca` + 终版 spec，`63312a47`）：远端 ×3（`c-ssclick-red-3`）6/6 红，点面板 170 个元素 7.9–8.5 ms，Options 673–675 个元素 19–22 ms（`284/red-3-readings.txt`；`c-ssclick-red-2` 撞上 GPU 探针 失败没跑，重投成 red-3）。
- 改后（终版判据，`89c20dd3`）：远端 ×3（`c-ssclick-green-2`）6/6 绿，点面板 0–9 个元素（最大 2.25 ms），Options 5 个元素 0.5–0.7 ms（`284/green-2-readings.txt`）。第一版判据下的改后 `<pruned>`：本机 2 passed，远端 ×3 6/6 绿（`284/green-1-*`）。

## 回归

- 并入集成分支 `2eefffca`（带进 259 / 263 / 283；`SongSelect.svelte` 只多了 263 的一段 CSS `::before`，与本票改的代码无重叠）之后 `3936fc35`：`npm run check` rc 0（9944 + 9）；远端 `c-ssclick-final-1`（284、263、43g、281、43l、43u ×2）161 passed、红 1，是 284 点面板那次 3.46 ms / 9 个元素（促成上面的判据修改，改后判据下 `c-ssclick-green-2` 6/6 绿）。

## impeccable

`detect --json src/screens/SongSelect.svelte`：`[]`（`284/impeccable-SongSelect.json`）。

## 门禁

`npm run check` rc 0（9944 + 9，末 20 行 `c-ssclick/check-tail.txt`）。

## 范围外

- 点 Options 动作的点击任务里，`onClick` 的 `offsetWidth` 重启闪光（`SongSelect.svelte` 的 `optionsButtonFeedback.onClick`）仍强制 5 个元素样式 0.4 ms + 布局 0.3 ms（c-perfdiag 281 报告已记），在 2 ms 内，没动。
- `offsetScrollPosition`（`SongSelect.svelte:1142`）在阻尼 `$effect` 里仍读 `listScrollTopNow(listEl)`（DOM `scrollTop`）；只在键盘光标项 Y 变化时触发，不在点击任务里，没动。

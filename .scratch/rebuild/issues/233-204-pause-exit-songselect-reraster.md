# 233：暂停「退出」回选歌页的窗口里，选歌页各层随舞台缩放每帧重光栅（204 暂停用例仍 test.fixme）

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：选歌页 / 舞台缩放
**来源**：224（c-gmexit，2026-11-18）范围外发现，见 `close-2026-11-14/c-gmexit.md`（224 合并后）与 `.scratch/rebuild/issues/204-songselect-reveal-raster-stall.md`。

## 现象

暂停菜单点「退出」回选歌页时，工具栏滑入的 500 ms 里 `App.svelte` 的 `applyToolbarOffset` 每帧写 `.screen-fit` 的 `width/height/translate/scale`（131 的做法，212 已按 parity 否决改成纯 transform 近似）。选歌页的层在这个窗口里重新光栅约 80–100 ms：`[622x638]` 约 32 ms、`[690x157]` 约 23–25 ms、`[1280x88]` 约 8 ms；游玩屏另有一块 1280×720 整屏层重光栅约 13–20 ms。`tests/204-songselect-reveal-frames.spec.ts` 的暂停用例去掉 `test.fixme` 后远端 ×10 是 10/10 红（帧间隔 16–133 ms）。224 对暂停菜单自身的做法（冻排版盒 + 常驻 `will-change: transform` + `contain: strict`）把菜单层的光栅从 19–28 个任务降到 10 个。

## Agent Brief

**Category:** bug
**Summary:** 让这几个层在舞台缩放 / 尺寸变化的窗口里不再逐帧重光栅，画面不变（观感 parity：每帧元素在屏上的位置与尺寸与改前一致，±2 px）。先用 trace 确认每个层对应的元素，再按层定做法；写明每个做法为什么不改变画面。不动 131 / 212 的舞台写法与判据。
**Acceptance criteria:**
- [ ] 204 暂停用例去掉 `test.fixme`，远端 ×20 读数写进报告（目标全绿；不全绿则写明剩余长帧的 trace 归因）。
- [ ] 改前改后逐帧位置对比与截图三轮写进报告；204 整份、129、131、177、16b-s4、183、213、47u 远端全绿；impeccable detect 处理完；`npm run check` 退出 0。

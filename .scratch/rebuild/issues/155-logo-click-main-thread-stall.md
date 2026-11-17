# 155：主菜单点 logo 后有 100–200 ms 的主线程长任务（远端）

**Status:** done

**类别**：bug（流畅度） · **区域**：主菜单
**来源**：94 / 96（c-tests，2026-11-17）实现方报告的旁支，见 `close-2026-11-14/c-tests.md`。

## 现象

远端（RTX 4090 D）上点击 logo 后，点击后第一帧读完几何时的 `performance.now()` 落在 140–195 ms（正常 35–60 ms）。证据：`c-tests/remote-94-new-9-chunk.json` 里的 `05d-expand-stall` 与 `05d-expand-logo-start` annotation。官方 `ButtonSystem.cs:435` 的 `updateLogoState` 在点击当帧完成。

## Agent Brief

**Category:** bug
**Summary:** 先复现取证：远端 05d 展开用例 ×20 记录点击到第一帧的间隔与 trace，定位长任务（候选：`src/screens/menu/MainMenu.svelte:241-242` 点击音 `uiSounds.play` 的首次解码 / 节点创建；点击后整页换版式的首帧布局与样式重算）。查出产品原因就在本票内修，让点击当帧之后的第一帧不再被长任务推迟。
**Acceptance criteria:**
- [ ] 改前 / 改后各 ×20 远端成对读数与 trace，改后点击到首帧 p95 ≤ 60 ms。
- [ ] 05d、117 的逐帧采样用例保持绿；`npm run check` 退出 0。
- [ ] 与 142 的 GPU 光栅长帧区分：这里是主线程任务，不是光栅。

## 补充线索（142 c-raster，2026-11-17）

140 留下的冷浏览器 trace（`c-perf3/trace/menu-expand-longframes.txt`，点击后约 155 ms 那一帧）里，渲染进程主线程上有一段 96 ms 的 `SkCanvas::drawPicture`，套在一个 111 ms 的 `PostTaskToMainThread` 里。它在主线程上，不是 GPU 编译。142 的 A 场景里，点击后 120–240 ms 的两帧（117、153 ms）也落在这一段。取证时把冷浏览器和暖浏览器分开量（`tools/local/README.md`「量长帧先分冷暖」）：如果暖读数里没有这一段，它就是首次编译的连带开销，按 142 的裁定处理。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `4face143`。c-perfx：原因不在 MainMenu.svelte。点击音让媒体会话变成活动，浏览器在渲染主线程上光栅化 public/favicon.svg（15 层 feGaussianBlur，87–107 ms）。去掉滤镜与蒙版后 11 ms；先红 src/faviconRaster.test.mts。远端 ×20 点击到首帧 p95：暖 41 ms 达标；冷 173→78.5 ms 未达 60，超标 4 次里 3 次点击前帧间隔已有 50–83 ms，是首次 GPU 编译，按 142 裁定只约束暖档，leader 接受。favicon 仍是 Vite 模板开成 162；工具栏首次出现与点击处理的强制布局开成 163；140 B 偶发开成 164。

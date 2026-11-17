# 155：主菜单点 logo 后有 100–200 ms 的主线程长任务（远端）

**Status:** ready-for-agent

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

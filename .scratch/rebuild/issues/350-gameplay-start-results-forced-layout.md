# 350：开局第一帧与结算页出现时各卡一下（强制样式重算 / 布局）

**Status:** ready-for-agent

**类别**：性能 · **区域**：游玩开局 / 结算页
**来源**：同 349，所有者 2026-11-26：「不带故事板的好像也有类似的问题但我不确定是在哪里触发的」。诊断 `<leader-scratch>/hitch-diag.md` 的 B1、B3。

## 现象与原因（实测，远端 4090）

- **B1 开局第一帧**：每局都卡，67–117 ms。原因有三处：
  - `src/shell/hoverWatch.ts:280` 的 `childListIsInert` 对每个新增元素读 `getComputedStyle`，耗时 28–39 ms。开局时一次挂上 `hud-root`、`hud-failing-layer`、`break-overlay` 等。
  - mania 的 `argonBake`（`src/modes/mania/argonBake.ts`）要到第一次 render 时才烘焙，约 16 ms。
  - 整页 Layout 26 ms。
- **B3 结算页出现**：每局都卡，67–117 ms。原因是 `AccuracyCircle.svelte:256` 在挂载时读 `clientWidth`，强制布局 29 ms。

## Agent Brief（2026-11-26 leader 分诊）

- **B1**
  - 给 HUD 根（以及过渡屏退场的层）加 `data-hit-inert`。用 `HIT_INERT_ATTRIBUTE`（`hoverWatch.ts:105`）；343 已经实现「标记的根里增删不读样式」。
  - HUD 里如果确实有可点的元素，就改成合并同一帧的 childList 记录，每帧最多读一次样式，并在报告里说明。
  - `argonBake` 挪到 `createModeRenderer` 的装配期，或者 `warmModeRenderer`。
- **B3**：`AccuracyCircle` 挂载时不要同步读布局。官方圆的尺寸是固定的逻辑单位：能用已知尺寸，或者用 `ResizeObserver` 拿到的值，就不读 `clientWidth`。
- **验收**（对原因的检查）：
  - 开局第一帧：LoAF 的 `forcedStyleAndLayoutDuration` < 5 ms；CPU 采样里 `hoverWatch.ts` 和 `argonBake.ts` 在这一帧的 self 接近 0（现在是 28–39 ms 和 16 ms）。
  - 结算页挂载那一帧：没有 `AccuracyCircle` 引起的强制布局。
  - 测法照 `diag/d-hitch` 的 `tests/zz-hitch.spec.ts`，拷进分支改，不并那个分支。
  - 四个模式各开局一次。诊断只跑过 mania，其余模式开局那一帧要补测。
  - 受影响 spec 全跑：hoverWatch、HUD、结算、mania Argon 相关的，用 `git grep -l` 机械列出。
- **不在本票**：B2（开局后 0.1–0.4 s 的整页 Layout，疑似过渡屏退场的自定义属性）、B4、B5、B6、B7，留到开源后在 GitHub 上跟。

# 350：开局第一帧与结算页出现时各卡一下（强制样式重算 / 布局）

**Status:** done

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

## Comments

- 2026-11-27 leader 关票：并入集成分支 `7faef2112`。第二轮收窄后交付：mania `argonBake` 挪到装配期（开局首帧烘焙 19.2 → 0 ms）；结算准确率圈不在挂载时同步读 `clientWidth`（读取 1 → 0，尺寸由 ResizeObserver 给）；loader 右栏只在指针在上面时量布局（几何读取四模式降 43–62%）；HitErrorMeter 判定色在挂载后第一次尺寸回调预读，命中帧不再读样式，修好 343 的基线红（`Expected 0 / Received 2` → 绿，断言未改）。第一轮的 hoverWatch 链与三处 `data-hit-inert` 标记带来退化（catch 样式读取 +26%、taiko 最长 rAF 上升），按 leader 第二轮回退（`hoverWatch.ts` 与 `e541a7225` 逐字节相同）。成对（有效 4 对，基线 `e541a7225`）：最长 rAF 中位数 mania 125 → 91.7，osu/taiko/catch 持平；LoAF fsl mania 46 → 34、catch 42 → 33、taiko 持平。**偏离**：票面目标 fsl < 5 ms 未达成（剩余来源见报告）；osu fsl 29.0 → 37.6 在 n=4 下分不出噪声，「不劣于基线」对 osu 未证明，开源后跟进；44d C14 的一次红与预读只是相关、未证实。受影响 41 spec 在 `8f841e0b0` 上 370 过 0 失败。sonnet 审查小改后通过。合并后 `npm run check` 0 失败。

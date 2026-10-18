# 18c：taiko 轨道宽度恒为 800，不随画布（追加票）

**阻塞**：无。只改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`；若布局常量在 `src/modes/taiko/layout.ts`，一并改。验收要开浏览器（视觉循环 + 端到端），排进浏览器通道。18b 改同一个文件，两张票串行。
**性质**：缺陷，用户可见：画布宽于 800 px 时，太鼓的轨道条只画到 x=800，音符从屏幕中段进场。
**起因**：DEBTS **D219**。2026-10-18，22h-2 实现方在 D207 的 spec 里读到轨道右缘恒为 800、画布 1280×720；leader 读代码确认机制，还没有截图。

## 现象

- `layoutStatic()`（`TaikoPlayfieldRenderer.ts:584-590`）把 `this.bar.width` 当画布宽度：
  - 首次布局时 `bar` 是空图形，宽为 0，于是落到占位值 800；
  - 之后 `resize(width, height)` 只重算 `computeTaikoLayout`，`layoutStatic` 仍读 `bar.width`（800），传进来的 `width` 从未用上。
- `currentCanvasWidth`（`:576-582`）返回的也是 `bar.width`，所以轨道右缘与音符进场位置都停在 800。
- 读数：`.scratch/rebuild/lane-reports-2026-10-01/22h-evidence/22h-2/delivery-report.md` ⑨ 第 1 条。

## 官方（开工时回源，`pinned-b11b274d`）

- `TaikoPlayfield` 的宽度怎样随屏幕变：`TaikoPlayfieldAdjustmentContainer`，以及 `TaikoPlayfield` 的相对尺寸。
- `ComputeTimeRange` 与宽高比的关系（22h-2 报告 ② 引过它）：宽度变了，时间范围与滚速怎样跟着变。

## 要建什么

1. 先复现：在 1280×720 与 1920×1080 下截 taiko 游玩的一帧，亲眼看轨道条的右缘与音符的进场位置。复现不了就在票面写明读数，核销 D219 后关票。
2. 修：`layoutStatic` 与 `currentCanvasWidth` 改用构造或 `resize` 传进来的宽度（存成字段），不再读图形的宽度。
3. 核对 `computeTaikoLayout` 的 `timeRangeMs` 是否按真实宽度、照官方 `ComputeTimeRange` 计算；不一致就一并改，写「原值 → 新值 + 理由」。

## 验收

1. 端到端：两种视口下，`window.__owVisibility()`（22h-2 的钩子，taiko 带 `trackRightEdgePx`）读到的 `trackRightEdgePx` 等于画布宽度；新物件第一次可见时的 x 落在进场边缘（复用 `tests/helpers/visibility22h.ts` 的 `findFirstVisible`）。
   - 修前红，修后绿；拔线（恢复读 `bar.width`）必须红。
2. 视觉循环三轮：截图亲眼看，轨道条铺满画布，音符从右缘进场。
3. 回归：
   - `tests/22h2-taiko-preempt.spec.ts`：预测值用钩子读的右缘，修后数值会变，写「原值 → 新值 + 理由」。
   - `39d-taiko-legacy-texture-sizes`、`gameplay-four-modes`，以及其余 taiko 相关 spec（开工时 grep）。
4. `npm run check` 退出 0。

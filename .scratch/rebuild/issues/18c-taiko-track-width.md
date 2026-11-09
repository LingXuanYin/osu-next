# 18c：taiko 轨道宽度恒为 800，不随画布（追加票）

**Status:** done

**阻塞**：无。只改 `src/modes/taiko/TaikoPlayfieldRenderer.ts`；若布局常量在 `src/modes/taiko/layout.ts`，一并改。验收要开浏览器（视觉循环 + 端到端），排进浏览器通道。18b 改同一个文件，两张票串行。
**状态**：✅ 2026-10-18 关票（[第二段报告](../lane-reports-2026-10-01/18c-evidence/stage2-report.md)；证据在 [`18c-evidence/`](../lane-reports-2026-10-01/18c-evidence/)；D219 核销；新登记 D224、D225、D226 → 18d）。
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

## 裁定（2026-10-18，leader，审第一段交付后）

实现方第一段交付（不开浏览器）：只改 `TaikoPlayfieldRenderer.ts`。宽度存成 `canvasWidth` 字段，构造与 `resize()` 都赋值，`layoutStatic()` 与 `currentCanvasWidth` 只读它，800 的占位值与 `bar.width = width` 删掉。另加单测 17 条、spec 3 条、拔线补丁。

1. **修法接受。** leader 读过 diff：`bar` 的缩放此后保持 1，图形宽度与记账值不再耦合。
2. **钩子新增 `barRightEdgePx` 接受。** 它读 `bar.getLocalBounds().maxX`，即轨道条实际画到哪里。`trackRightEdgePx` 改读字段之后只反映记账值，`barRightEdgePx` 补上「真的画满了」这一半，两个读数要同时断言。
3. **判定线位置照官方改，并进本票。** 实现方核对滚动长度时查出：本仓判定线在 `drumWidth + 0.15·barHeight`，折成官方单位是 180 + 30 = 210；官方在 256。
   - leader 回源核过（`osu.Game.Rulesets.Taiko/UI/TaikoPlayfield.cs`）：
     - `:32` `INPUT_DRUM_WIDTH = 180`，`:95` 右区左缩 180；
     - `:57-58` `hit_target_width = BASE_HEIGHT`（200）、`hit_target_offset = -24`；
     - `:138` 物件容器再左缩 `hit_target_width / 2 + hit_target_offset` = 76。
     - 所以判定线在 180 + 76 = 256 单位，折成像素是 `1.28 × barHeight`。1280×720 下本仓是 196.9 px，官方是 240 px。
   - 依据：观感 parity「版式、比例、间距照官方」。`layout.ts` 里「非官方逐像素值、只要求紧贴鼓面」的注释是 18 号票实现时写的，不是所有者裁定。鼓面宽 `0.9 × barHeight` 正好是 180 单位，已与官方一致，不动。
   - 为什么并进本票：滚动长度 = 轨道右缘 − 判定线，两件事在同一处换算里。改的是同两个文件，回归面也相同。既有 spec 都从 `computeTaikoLayout()` 或钩子读 `hitTargetX`，没有写死常数。
   - 改法：
     - `computeTaikoLayout` 的 `hitTargetX` 改成按官方三个常数算，常数带出处；
     - `layoutStatic()` 里画判定线时另算了一份 `drumWidth + barHeight * 0.15`，删掉，改读 `this.layout.hitTargetX`，判定线只有一个来源；
     - `TaikoLayout.hitTargetX` 的文档注释与 `layout.ts` 头注释的相关句子照新写法改。
   - 判定时间不受影响：时间只取决于物件在滚动长度上的比例。闪光灯的洞心读 `hitTargetX`（`TaikoPlayfieldRenderer.ts:500-501`），随之落到官方位置。
4. **验收追加**：
   - 单测：三种画布（1280×720、1920×1080、1024×768）下，`hitTargetX` 等于手算值 240、360、256；判定线图形的中心等于 `hitTargetX`。
   - 端到端：钩子读到的 `hitTargetX` 等于测试里独立算出的值，偏差在 0.5 px 以内。独立算法：用页面读到的画布宽高，按官方公式先算 `barHeight`（`TaikoPlayfieldAdjustmentContainer.cs:32-56` 的宽高比夹紧与 1/3 封顶），再乘 256/200。不 import `layout.ts`。
   - 回归时，`39d-taiko-legacy-texture-sizes`、`39d-default-skin-unaffected` 的中心点断言读的是 `computeTaikoLayout().hitTargetX`，应当随之变，不用改期望。如果哪条红了，先查它是不是写死了旧位置。

## 验收（2026-10-18，leader）

交付：[第一段](../lane-reports-2026-10-01/18c-evidence/stage1-report.md)、[判定线追加项](../lane-reports-2026-10-01/18c-evidence/stage1b-hit-target-report.md)、[第二段](../lane-reports-2026-10-01/18c-evidence/stage2-report.md)（sonnet xhigh）。第二段的日志、JSON、单测日志与 9 张截图在 [`stage2/`](../lane-reports-2026-10-01/18c-evidence/stage2/)。

**结论：接受，关票**（`git log --grep '^18c'`）。D219 核销。

- **改法**：
  - 宽度存成 `canvasWidth` 字段，构造与 `resize()` 都赋值，`layoutStatic()` 与 `currentCanvasWidth` 只读它，800 的占位值与 `bar.width = width` 删掉。
  - 判定线按官方三个常数算进 `computeTaikoLayout().hitTargetX`（`TaikoPlayfield.cs:32,57-58,95,138`），`layoutStatic()` 里另算的那一份删掉，判定线只剩一个来源。
  - 钩子新增 `barRightEdgePx`（`bar.getLocalBounds().maxX`），与记账值 `trackRightEdgePx` 同时断言。
- **实现方读数**（HEAD `28321fd`，`--gpu`）：
  - head 副本：新 spec 3/3 红。`trackRightEdgePx` 恒为 800（应 1280 / 1920）；`barRightEdgePx` 读不到；`hitTargetX` 196.875 / 295.3125（应 240 / 360）；慢物件第一次可见时 x≈799.98。
  - fixed 副本：3/3 绿。
    - 1280×720：`trackRightEdgePx` = `barRightEdgePx` = 1280，`hitTargetX` = 240，第一次可见时 x = 1279.972；
    - 1920×1080：1920、360、1919.959；
    - 页面内改窗口 1280→1920→1024：边缘依次 1280 / 1920 / 1024，判定线依次 240 / 360 / 256。
  - 拔 width（U1–U3）3/3 红，只红 A、B、C；拔 line（U4+U5）3/3 红，只红 D。两组各有判别力。
- **leader 隔离复核**（`<leader-scratch>/`，HEAD `<pruned>` 的两份副本只差本票 4 个文件）：
  - fixed 34/34：本票 spec 3、`22h2-taiko-preempt` 1、两个 39d 13、`gameplay-four-modes` 4、`gameplay-real-input` 8、`24b-challenge-mods` 5。
  - head 副本上本票 spec 3/3 红，读数与实现方一致（1280 / 1920 对 800，`barRightEdgePx` 为 undefined）。
  - 没有期望值要改：`22h2-taiko-preempt` 的断言都相对钩子读到的边缘；时间范围校准值两边都是 4952.381 ms，慢物件第一次可见都在 t=2191（预测 2190.5）。
- **视觉循环**：实现方在 head 上复现一轮，fixed 上三轮，读了 15 张里的 10 张。leader 自己看了 4 张：
  - 修前 1280×720 中段：轨道条在 x=800 截断，右侧只有背景，8 个音符挤在 197–800 之间；
  - 修后同一帧：轨道条铺满画布，判定线在 240，音符间距约 105 px；
  - r3 页面内改到 1024×768：判定线在 256，轨道条铺满，没有旧宽度的残影；
  - r2 的 2560×1080：轨道条一直画到右缘。
- **`npm run check`**：实现方退出 0（svelte-check 1167 个文件 0 错，单测 3623/3623；`stage2/check3-tail.log.txt`）。
- **不在本票范围，已登记，承接方都是新票 18d**：
  - D224：鼓卷偏在轨道上半，端头被拉成椭圆。四张截图上都看得到，修前就有。leader 读代码定位了成因：竖直居中扣了两次。
  - D225：物件在右缘整块出现。官方按保守包围盒提前出场，物件从画外滑进来。
  - D226：导入皮肤的鼓卷没读 `taiko-roll-end` 尾盖。

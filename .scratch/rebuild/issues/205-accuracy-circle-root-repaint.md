# 205：结算页准确率圈播放期间每帧重画根层

**Status:** done

**类别**：bug（性能 / 渲染 parity） · **区域**：结算页 / 准确率圈
**来源**：197（c-post，2026-11-18）的诊断结论与范围外发现，见 `close-2026-11-14/c-post.md` 与 `c-post/197/`。

## 现象

`src/screens/results/AccuracyCircle.svelte:204` 的 `svg.ring` 每帧更新 `d`，2.5 s 播放期间根层光栅 280–360 ms；把圈单独成层后根层照样每帧重画。官方的圈是着色器画的 `CircularProgress`（`osu.Game/Screens/Ranking/Expanded/Accuracy/AccuracyCircle.cs:156`，进度由 `:269` 的 `ProgressTo` 驱动），不让其他内容重画。

## Agent Brief

**Category:** bug
**Summary:** 先查清圈单独成层后根层为什么仍每帧重画（谁让根层失效：同帧更新的数字文本、圈的祖先上的滤镜 / 混合、层化没生效）。照官方「进度只影响圈自身」改：圈的进度改用只重画圈自身的做法（例如 canvas / WebGL 单独一层，或合成器可动画的遮罩），时长与缓动照官方不变（`AccuracyCircle.cs` 的 `ProgressTo` 时长与 easing，写明 file:line）。
**Acceptance criteria:**
- [ ] 先红：播放期间根层光栅计数断言（trace 或 `tests/helpers/frameLayoutTrace.ts` 同类仪器），改前红。
- [ ] 改后播放期间根层不再每帧重画；DPR 1 / DPR 2 元件级截图三轮（圈的边缘、端帽、颜色不变）；impeccable。
- [ ] 121、139 及结算页相关 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `5ac5afdc`。c-ring 做完，并入 5ac5afdc（src/tests 树与实现方 check 9803/9803 相同）。圈改画在 canvas，只在进度变化时重画；62 帧窗口 Paint 119–121 → 2–4；时长缓动照 AccuracyCircle.cs:269 不变；三轮截图 DPR 2 边缘仅约半设备像素位移。结算页背景层 .rs-background 稳态光栅分块多，记入 204 的范围。报告 close-2026-11-14/c-ring.md。

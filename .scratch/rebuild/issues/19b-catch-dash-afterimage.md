# 19b：catch 冲刺 / hyperdash 残影（追加票）

**Status:** done

**阻塞于**：39c（catch 渲染器 `src/modes/catch/CatchPlayfieldRenderer.ts` 在 39c 手上，关闭后开工）。
**性质**：功能 parity 补漏。**起因**：39c-catch 第 5 轮复核（opus，2026-09-23）指出「冲刺残影至今未落表」。
spec 故事 **78**（冲刺或 hyperdash 移动时身后留下逐渐淡出的残影）与 **303**（残影颜色跟随皮肤 `[CatchTheBeat]` 的
`HyperDashAfterImage`）没有任何实现。欠账登记 `.scratch/DEBTS.md` D15。

## 官方怎么做（参照树逐行复核后再动手，`$OW_REF_ROOT/osu` @ `pinned-b11b274d`）

从 `osu.Game.Rulesets.Catch/UI/Catcher.cs` 找残影的生成点（dash / hyperdash 两种），`CatcherTrailDisplay.cs` /
`CatcherTrail.cs` 的生成间隔、淡出时长与缓动、颜色来源（默认色与皮肤 `HyperDashAfterImage`）、与接盘朝向 / 贴图帧的关系。
**所有常量只认源码，出处写进注释。**

## 验收条件

1. 🔴 端到端从真实入口：冲刺（按住冲刺键移动）与 hyperdash 两种情形下，残影出现、间隔与淡出按官方常量（数值断言），
   不冲刺（既不 Dashing 也不 HyperDashing）时不出现；导入带 `HyperDashAfterImage` 的自造皮肤后 hyperdash 残影颜色跟随（像素断言）。拔线红。
   ⚠️ 2026-09-26 leader 订正：原文「不移动 / 不冲刺时不出现」与官方冲突——`CatcherArea.cs:108-117` 只看 `Dashing || HyperDashing` 与 16ms 间隔，
   **不看是否移动**；按住冲刺键站着不动、或 hyperdash 期间不动，官方照样按间隔生成残影（核实方 v-19b 第 1 段，leader 读源码复核）。
2. 视觉验证 ≥3 轮、独立目录、预测按官方公式手算并在看图前落盘。
3. 既有 catch spec 保持绿；`npm run check` 退出 0。

## 追加（2026-10-06，leader，随 19e 关票）

- 19e 改了本票 spec 的残影颜色测量（`tests/19b-catch-dash-afterimage.spec.ts` 约 `:488` 起）：额外跳过「独立模型预测发光 > 1 LSB」的残影，背景点同样检查；阈值不变（G/B < 20、|aRed − pred| ≤ 0.03、checked ≥ 3）。19e 云端 8/8 ×2，变异回放「tint 改黄」「黑色」仍红。
- ⚠️ **本 spec 的边界因此多了一个文件**：`tests/helpers/catch19e-glow-footprint.ts`。以后谁改这个 helper，19b 的绿都随之过期。
- ⚠️ `:603` `glowCentreOf(h, catcherX, 4, stageBox)` 把 CS 写死为 4（夹具 `header()` 默认值）。若夹具 CS 改了，足迹就会算错——多半表现为红（checked < 3 或发光污染），不会假绿。这里只记录这处**已知耦合**，不是欠账：没有行为偏差，而且失效方向是红，不会假绿。因此不登记 DEBTS，也不指定承接方。

# 19b：catch 冲刺 / hyperdash 残影（追加票）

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
   不移动 / 不冲刺时不出现；导入带 `HyperDashAfterImage` 的自造皮肤后 hyperdash 残影颜色跟随（像素断言）。拔线红。
2. 视觉验证 ≥3 轮、独立目录、预测按官方公式手算并在看图前落盘。
3. 既有 catch spec 保持绿；`npm run check` 退出 0。

# 181：滑条尾宽限与 tick 跟踪只在帧时刻采样，帧步长改变判定结果

**Status:** done

**类别**：bug（数值 parity） · **区域**：osu! 判定推进
**来源**：176（c-order，2026-11-17）的范围外发现，见 `close-2026-11-14/c-order.md`。

## 现象

176 之后，随机 overlap 组仍有 15/300 张谱面 16 ms 与 1 ms 步进的判定计数不同（`close-2026-11-14/c-order/176/stepfuzz-after-overlap.txt`）。原因：本仓尾的宽限窗和 tick 的跟踪只在渲染帧时刻采样；官方默认更新频率为刷新率的 4 倍（`osu.Framework/Platform/GameHost.cs:1338-1352`），回放下 `FrameStabilityContainer` 还按回放帧逐帧推进，所以采样密得多。结果是同一张谱、同一份回放，判定结果随玩家显示器刷新率变。

## Agent Brief

**Category:** bug
**Summary:** 先从官方定出游玩与回放下判定推进的步长（`FrameStabilityContainer` 的逐帧推进、`GameHost` 的 update 频率、回放帧与 update 的关系），写明 file:line。本仓在一帧内按官方步长（或按回放帧边界）细分推进被动判定的采样（跟踪、尾宽限），保持渲染每帧一次；判定结果应与渲染帧率无关。注意性能：细分只作用于判定采样，不重复跑渲染。
**Acceptance criteria:**
- [ ] 先红：176 的 stepfuzz 对拍脚本（证据目录里）作为单测或夹具，16 ms 与 1 ms 步进判定计数不同的谱面数改前 > 0，改后 0（或剩余的逐张解释且与官方一致）。
- [ ] 12 组计分夹具不变；随机 near / seq / overlap 组 autoplay 分数不低于 176。
- [ ] 游玩帧耗时不回退（远端成对冷暖各一档，见 tools/local/README.md）；受影响的回放 / 判定 spec 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `b4452547`。c-judge2 做完，并入 b4452547（树与实现方 check 9774/9774 相同）。滑条跟踪 / tick / 尾宽限 / 圆圈被动 miss 每 1 ms 补采样（GameHost.cs:1314-1378 更新频率上限）；overlap 300 张各帧率与 1 ms 不同的谱面数全部降到 0；12 组计分夹具逐字节不变；帧耗时远端成对无回退。报告 close-2026-11-14/c-judge2.md。

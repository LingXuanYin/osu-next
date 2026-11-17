# 188：现场游玩每个指针事件全量扫一遍物件；按键查询线性扫描

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：osu! ruleset
**来源**：181/180（c-judge2，2026-11-18）的范围外发现，见 `close-2026-11-14/c-judge2.md`。

## 现象

1. 现场游玩时每个指针事件都让 `OsuRuleset.passivePass`（`sweepPassiveBefore` 调用）把全部物件扫一遍；现场探针里占 ruleset CPU 的 54%，每帧约 0.05 ms，随物件数线性增长。
2. `src/modes/osu/cursorTrack.ts` 的 `CursorTrack.earliestReleaseAt`，以及 `isDownAt` 结果为 false 时，仍按按键次数线性扫描。

## Agent Brief

**Category:** bug
**Summary:** 1 复用 181 引入的扫描游标（只扫还未判定、时刻窗口内的物件）；2 改成按时刻二分或维护游标。判定结果逐字节不变。
**Acceptance criteria:**
- [ ] 181 的现场形态探针（5 分钟谱、1000 Hz 指针，证据目录里）每帧 ruleset 耗时下降，读数写进报告；长谱（≥ 2000 物件）时与物件数无关。
- [ ] 12 组计分夹具、181 步长对拍、176/180 单测逐字节不变；`npm run check` 退出 0。

# 200：排查拿事件 timeStamp 与 rAF 帧时刻比大小的 spec

**Status:** ready-for-agent

**类别**：bug（测试判据） · **区域**：e2e
**来源**：195（c-b05，2026-11-18）的范围外发现，见 `close-2026-11-14/c-b05.md`。

## 现象

195 查明：输入事件 `e.timeStamp` 与 rAF 回调的帧时刻 `ts` 不是同一时钟相位，输入落在帧开始之后时，带新状态的那一帧 `ts < timeStamp`，按时刻比大小会滤掉它；本机 RDP 下实测事件 `timeStamp` 比紧随的帧 `ts` 早约 28 ms。120 已改为按事件到达时已采帧数（`markIndex`）划分。其他 spec 可能有同样写法。

## Agent Brief

**Category:** bug
**Summary:** `git grep` 找出所有把事件时间戳（`timeStamp`、`performance.now()` 在事件回调里取的值）与 rAF `ts` 比大小来划「动作之后」的 spec / helper，照 195 的 `markIndex` 做法改，或抽成共用 helper。不改断言要证明的东西。
**Acceptance criteria:**
- [ ] 报告列出所有命中处与处置。
- [ ] 每处先红：照 195 的 `OW_INPUT_MID_FRAME` 相位造法，旧判据红、新判据绿；拔线仍红。
- [ ] 受影响 spec 远端 ×10 全绿；只改测试；`npm run check` 退出 0。

# 200：排查拿事件 timeStamp 与 rAF 帧时刻比大小的 spec

**Status:** done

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

## Comments

- 2026-11-18 leader 关票：并入集成分支 `ff1add90`。c-tsweep 做完，并入 ff1add90（并入后 check 9794/9794）。motion118 / 123 / 137 / 43j 的事件时刻与 rAF 比大小改成帧下标 / 同一时钟；新增 200 自检 spec；先红用 30 ms 帧中相位临时分支，旧判据远端红 7 条、新判据全绿；最终版远端 ×10 全绿。只改 tests。137 连改用例在负载下的往返偶发红 → 207。报告 close-2026-11-14/c-tsweep.md。

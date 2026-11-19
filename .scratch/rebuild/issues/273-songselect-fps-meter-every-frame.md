# 273：选歌页防抖用的帧率计只在防抖循环里喂帧（官方每帧更新）

**Status:** done

**类别**：bug（行为 parity，低优先） · **区域**：选歌页全局选中防抖
**来源**：261（c-sslayout，2026-11-19）范围外发现，见 `close-2026-11-14/c-sslayout.md`。

## 现象

本仓的帧率计只在防抖循环运行时才喂帧（`src/screens/songSelectGlobalSelection.ts:112-131`、`:317-326`）。官方的 `FramedClock.cs:57,73-84` 是每帧都更新。结果是防抖每帧按 1000/fps 计的上限，取决于之前跑过几轮防抖。43m-c E14a 就因此出现过隐藏前提，见 261。

## Agent Brief

**Category:** bug
**Summary:** 照官方 `FramedClock`：帧率计每帧更新，防抖每帧取用的时间与官方一致。防抖的语义与 43m 系判据都不变。先红：防抖循环开始之前先空跑若干帧，开始后头几帧的计时与官方一致（单测或 spec）。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿。
- [ ] 43m 系、43g、43n、148、252 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `aebe8661`。报告 close-2026-11-14/c-fpsmeter.md；先红改前全红、改后 40/40；回归 121 passed。

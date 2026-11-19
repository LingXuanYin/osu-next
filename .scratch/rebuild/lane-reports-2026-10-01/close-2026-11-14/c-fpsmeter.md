# c-fpsmeter（273）实现报告：已修

分支 `impl/c-fpsmeter`，代码提交 `b2c254ce`（基于集成分支 `da6767de`，交付时集成分支未前进）。

## 核对
brief 的说法成立。官方 `FramedClock.ProcessFrame`（`osu.Framework/Timing/FramedClock.cs:73-84,104-106`，pinned-framework-2026.629.0）每帧都跑，窗口 250 ms。本仓 `createGlobalSelectionLoop` 的 `meter.frame()` 只在 `onFrame`（防抖循环里）调用，停下时清掉上一帧时刻，所以防抖开始的头几帧用的是上一轮剩下（或 0）的帧率，单帧截断 `1000/fps`（`SongSelect.cs:444-445`）与官方不同。

## 改法
- `songSelectGlobalSelection.ts`：`createGlobalSelectionLoop` 加可选 `ambient` 常驻帧源与 `run()`。`run()` 之后每帧喂帧率计（独立的 `ambientFeed`，停下时清上一帧时刻）。防抖启动时若 `source()` 就是 `ambient`，直接搭在常驻帧上（不另请求帧）。`dispose()` 另停常驻帧，`cancel()` 不停。`source()` 不是 `ambient`（43m-c 的注入帧源）时走自己的帧请求与自己的帧率计，行为同改前，43m-c 的 E 系用例不变。
- `SongSelect.svelte`：`realFrameSource` 全程同一个对象（不注入时的防抖帧源，也是常驻帧源）；`arriveAtScreen` 里 `selectionLoop.run()`，与 `leaveScreen` 里已有的 `dispose()` 成对（挂起期间不跑，同官方被 suspend 的屏不更新）。
- 语义不变：防抖状态机、种子、`>=`、×2 都没动。

## 先红
`songSelectGlobalSelection.test.mts` 新增 #29–#33。
- 改前：#29–#33 五条全红（`c-fpsmeter/unit-red.txt`，`ambient` / `run` 不存在）。
- 改后：40/40 绿（`unit-green.txt`）。
- 拔线：常驻帧不喂帧率计 -> #29–#32 红（`unit-mutation-no-ambient-feed.txt`）。
- #30 即 brief 的判据：空跑 10 帧后入队，首帧晚 400 ms，只计 31.25（fps=32 截断），第 5 帧才到点；不喂时这一帧按 400 计当场提交。

## 回归
远端 `c-fpsmeter-reg-1`（`b2c254ce`）：43m-c、43m 键盘遍历、43g、43n、148、252、177、129、251 共 9 份，121 passed，rc=0（`c-fpsmeter/remote-reg-1.txt`）。
`npm run check` 退出 0（末尾 20 行 `c-fpsmeter/check-tail.txt`）。
impeccable detect `SongSelect.svelte`：`[]`，无发现。
本机 e2e 未跑（改动无画面变化，无截图轮次；先红为单测，回归走远端）。

## 受影响面
`tests/43m-c-global-selection.spec.ts`（注入帧源）、43m、43g、43n、148、252、177、129、251。

## 备注
常驻帧是选歌页在前台期间每帧一个 rAF 回调（只做几次加减），与已有的 `beatTick` 等逐帧回调同量级。

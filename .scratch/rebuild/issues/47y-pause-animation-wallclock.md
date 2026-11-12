# 47y：暂停时误差条判定线寿命与 taiko kiai 闪仍按墙钟走

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （07b）…误差条判定线寿命用墙钟，暂停不冻结；…
  - 18b：…暂停时 kiai 闪未抑制；…

## 现象

两处在暂停期间都不冻结：Argon 误差条判定线（寿命用墙钟）、taiko kiai 闪。

## 证据

- `src/screens/hud/ArgonHud.svelte:207`：`const now = performance.now()`，`:220` `meter.push(..., now)`、`:225` `meter.prune(now)`；`src/screens/hud/hitErrorMeterModel.ts:15`、`:22`：线的 startMs / endMs 与 prune 都用这个墙钟毫秒，暂停期间照常走。
- taiko kiai 闪：`src/modes/taiko/TaikoPlayfieldRenderer.ts:1675` 的 `kiaiFlashAlpha` 取的是 `trackTimeMs`，`src/modes/taiko/` 下没有对暂停的专门处理，也没有墙钟（performance.now 只出现在 :1022、:1035 的失焦释放）。只读代码看不出 kiai 闪在暂停时具体是冻结、继续还是被压住。

## 核实（2026-11-13，集成分支当前提交）

误差条部分仍存在（墙钟计时）。taiko kiai 闪部分只读代码判断不了：闪由轨道时间驱动，暂停时的实际画面需要在暂停态截图或读渲染器状态才能确认。

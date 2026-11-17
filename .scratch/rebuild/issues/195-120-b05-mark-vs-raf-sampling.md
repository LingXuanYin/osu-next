# 195：120 B-05 用 pointerdown 时间戳作起点、按 rAF 帧时刻采样，带退场动画的那一帧会被滤掉

**Status:** done

**类别**：bug（测试判据） · **区域**：选歌页 e2e
**来源**：177（c-reshow，2026-11-18）的范围外发现，见 `close-2026-11-14/c-reshow.md`。

## 现象

`tests/120-songselect-ux.spec.ts:69` 的 `mark` 取 pointerdown 的 `e.timeStamp`，`:78` 采样时刻取 rAF 帧时刻；输入在帧开始之后到达时，已经带退场动画的那一帧 `t < mark`，被 `:433`（`r.t > mark`）滤掉，偶发红（177 远端回归见过 1 次，同提交 ×10 全绿）。

## Agent Brief

**Category:** bug
**Summary:** 起点与采样用同一时钟口径（例如以「事件之后的第一个 rAF」为起点，或按帧序号而非时刻筛），不改断言要证明的东西；同文件其他用 `mark` 的断言同法核。用 183 的 `OW_FRAME_STALL_MS` 或注入「输入落在帧中」的相位造先红。
**Acceptance criteria:**
- [ ] 先红：造出该相位旧判据红、新判据绿；拔线（退场动画改坏）仍红。
- [ ] 120 远端 ×20 全绿；只改测试；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `4fe7c000`。c-b05 做完，并入 4fe7c000（树与实现方 check 9794/9794 相同）。120 改按 markIndex 划「动作之后的帧」，B-02 / B-04 同改；帧中输入相位旧判据红、新判据绿，拔线仍红；远端 ×20 全绿。同类写法排查 → 200。报告 close-2026-11-14/c-b05.md。

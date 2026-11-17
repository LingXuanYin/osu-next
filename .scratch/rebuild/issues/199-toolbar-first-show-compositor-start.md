# 199：工具栏首次显示的合成器起步约晚 3 帧

**Status:** done

**类别**：bug（观感 / 时序 parity） · **区域**：工具栏
**来源**：191/193（c-layout，2026-11-18）的范围外发现，见 `close-2026-11-14/c-layout.md`。

## 现象

193 之后工具栏显示落在 200 ms 定时器之后的下一帧 rAF（官方是帧驱动 `Scheduler`，`ButtonSystem.cs:498`、`Toolbar.cs:287-298`，方向一致）；但首次显示时合成器上的滑入要约 3 帧才真正起步，131 暖档绝对起步延迟 57–107 ms。官方 transform 在调度那一帧的 Update 里从 0 起步。

## Agent Brief

**Category:** bug
**Summary:** 远端暖档 trace 拆首次显示那 3 帧（首次合成层创建、动画 pending、样式 / 布局），定位起步晚的原因并修，使首次显示与后续显示一样在调度后的下一帧起步。时长与缓动不变。
**Acceptance criteria:**
- [ ] 先红：断言首次显示从调度到动画 currentTime > 0 不超过 2 帧（暖档），改前红。
- [ ] 131、169、170、182 远端全绿；截图三轮；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `39da5dc4`。c-tbstart 做完，并入 39da5dc4（树与实现方 check 9794/9794 相同）。票面「仅首次慢」不成立：每次出现都因合成器 WAAPI pending 晚 3 帧；出现两条轨加 startNow（创建即定起点，照官方 Update 起步），暖档 3 帧 → 1 帧，先红 ×6 红 5。收起轨与其余合成器轨 → 202。报告 close-2026-11-14/c-tbstart.md。

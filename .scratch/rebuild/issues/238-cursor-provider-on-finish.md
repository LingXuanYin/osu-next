# 238：通关 / 失败进结算时，游玩屏的光标提供者是否还在登记（待测）

**Status:** done

**类别**：bug（待核实） · **区域**：光标显示 / 游玩 → 结算
**来源**：237（c-cursor，2026-11-18）范围外发现，见 `close-2026-11-14/c-cursor.md`。

## 现象（未测）

237 让暂停「退出」时游玩屏一进入退场就注销光标提供者，见 `src/screens/Gameplay.svelte` 的 `requestQuit` 与 `exiting`。`finishRun`（通关或失败进结算）走的是另一条路：先 `stopFrameLoop()` 再 `onFinish`。结算页淡入期间，游玩屏的提供者可能还登记着，于是可能每帧做一次 `elementFromPoint` 强制布局，菜单光标也可能被收起。

## Agent Brief

**Category:** bug
**Summary:** 先测，复用 237 的计数与不透明度读法（`tests/237-cursor-hit-test-during-exit.spec.ts`）：通关进结算、失败后进结算这两条路上，退场窗口内 `elementFromPoint` 的次数与菜单光标的不透明度。
- 两条路都没问题：把读数写进报告，以「核实无此问题」关票，测量用例作为守卫并入。
- 有问题：照 237 的做法修，测量用例当先红。
**Acceptance criteria:**
- [ ] 报告有两条路径的读数。
- [ ] 若修：新用例远端 ×5 绿；237、结算页相关 spec（49x、129、05e、gameplay-pause-fail）远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `0f0783aa`。c-finishcur 核实无此问题，守卫用例并入 0f0783aa。结算两条路上游玩屏随结算页挂上同刷新卸载，窗口内命中检测 0 次；人为缺陷下守卫全红。报告 close-2026-11-14/c-finishcur.md。

# 237：暂停「退出」淡出期间，光标每帧 `elementFromPoint` 强制样式与布局（约 13 ms/帧）

**Status:** done

**类别**：bug（性能） · **区域**：光标显示
**来源**：236（c-gap2，2026-11-18）范围外发现，见 `close-2026-11-14/c-gap2.md`。

## 现象

`src/shell/cursorDisplay.ts:236-237` 的 `resolveHoveredProvider()`：只要还有提供者登记，就每帧调用 `elementFromPoint`。暂停菜单点「退出」后的 200 ms 淡出期间，游玩屏的提供者仍然登记着，于是每帧在 rAF 里强制一次样式、布局和 pre-paint。trace 里约 13 ms/帧，一个变体里到 62 ms。舞台这时正逐帧改尺寸，所以每次都是整页重算。

官方 `GlobalCursorDisplay.cs:76-91` 也是每帧看悬停，但没有强制布局这笔成本。

## Agent Brief

**Category:** bug
**Summary:** 去掉退场期间这笔强制布局，光标的可见性与提供者语义保持不变。可选做法：
- 游玩屏开始退场时就注销它的提供者，对应官方屏幕 exit 时不再是悬停目标；
- 指针没动、且自上次命中以来提供者集合没变时，复用上次的命中结果；
- 其他等价做法。

**选择做法时说明它为什么不改变光标行为。** 先红：退场淡出窗口里，`elementFromPoint` 的调用次数，或该帧强制布局的读数（用 trace 或打桩计数），改前红。

**Acceptance criteria:**
- [ ] 先红用例改前红、改后绿（远端 ×5）。
- [ ] 光标相关 spec（46b 及 cursor 系）、204、224、186、121、16d 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `6769f68d`。c-cursor 做完，并入 6769f68d（与实现方 check 通过的树相同）。退场窗口内命中检测 0 次；附带修掉退出时菜单光标消失约 200 ms 的闪烁（leader 认可，依据官方 GlobalCursorDisplay 只在悬停链上找提供者）。结算路径同类问题转 238 先测。121:441、16d:556 远端偶发红并入全量回归核对。报告 close-2026-11-14/c-cursor.md。

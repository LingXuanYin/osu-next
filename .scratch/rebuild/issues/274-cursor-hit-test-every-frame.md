# 274：游玩期间光标每帧 `elementFromPoint`（同步布局读取）

**Status:** done

**类别**：bug（性能） · **区域**：光标显示
**来源**：272（c-gpstart，2026-11-19）范围外发现，见 `close-2026-11-14/c-gpstart.md`。

## 现象

`src/shell/cursorDisplay.ts:236` 在游玩期间每帧都调 `elementFromPoint`。这是同步布局读取，前面没付的脏排版成本都会算到它头上：远端约 58 ms / 40 帧，本机约 15 ms / 17 帧。官方 `GlobalCursorDisplay.Update`（`:76-91`）也每帧看悬停，但官方没有浏览器那种「一读就触发排版」的代价。

## Agent Brief

**Category:** bug
**Summary:** 命中结果只在指针移动、光标提供者登记变化、或布局确实变化时重算。三种情况下都要能保持行为一致：指针不动但元素移到指针下面、元素从指针下移开、提供者切换。可以先核对官方 `GlobalCursorDisplay.cs` 的悬停更新语义，决定哪些事件触发重算。先红：游玩窗口里指针不动时，`elementFromPoint` 的调用次数有上限（远端 ×3）；另补一条用例，覆盖「元素移到静止指针下」时光标照样切换。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3）。
- [ ] 光标相关 spec（`git grep -l cursor tests/`）、146、257、272、17e 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `e284f688`。报告 close-2026-11-14/c-cursorhit.md。先红改前 ×3 红、改后 ×3 绿；光标相关回归 464 + 44 passed。已知局限：对现成元素直接调 element.animate() 的 Web Animations，hoverWatch 收不到信号。目前用到的地方（GameplayMenu:155,198、Results:233）只动不透明度，不影响命中。以后若有会改变命中区域的动画，要在 hoverWatch 补信号，或调 cursorDisplay.invalidateHover()。

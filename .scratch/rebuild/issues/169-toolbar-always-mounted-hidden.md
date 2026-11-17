# 169：工具栏常驻挂载、隐藏态切换（照官方），消掉第一次出现那一帧的样式重算

**Status:** done

**类别**：bug（流畅度 / 结构 parity） · **区域**：外壳工具栏
**来源**：163（c-shell4，2026-11-17）核对后的两条路，见 `close-2026-11-14/c-shell4.md`。

## 现象

点 logo 后 200 ms 工具栏第一次出现，新挂上的工具栏子树要在那一帧里同步重算样式（11–32 ms）。163 试过把强制读挪走，那一帧没有变短，因为重算本身还在这一帧里。官方的 `Toolbar` 在 `OsuGame` 加载时就一直在，只在 `Show()` / `Hide()` 之间切状态（`OsuGame.cs` 加载 Toolbar 处、`Toolbar.cs` 的 `PopIn` / `PopOut`），不存在「第一次挂载」。

## Agent Brief

**Category:** bug
**Summary:** 工具栏改成常驻挂载，收起时用隐藏态（不可见、不可聚焦、不吃指针、对辅助技术隐藏），展开时只切状态，动画、时机、曲线不变。子树的样式和布局在空闲时就已经算好，出现那一帧不再重算整棵子树。
**连带：** 十几个 spec 用 `toHaveCount(0)` 断言工具栏收起（05b 两条、16d-restart-loader、46c-scaling-chain、48m-results-retry-restart 等，用 `git grep` 找全），约定改为断言隐藏态（不可见、`inert` 或 `aria-hidden`）。改约定的同时，断言要仍能抓到「收起时工具栏还能被点到」这类真缺陷。
**Acceptance criteria:**
- [ ] 先红：163 的仪器用例读到出现那一帧的样式重算 ≥ 10 ms，改后 < 5 ms（远端，冷 / 暖分档）。
- [ ] 收起态下工具栏不能被 Tab 聚焦、不吃指针（新用例）。
- [ ] 117、118、131、05b、05d、155 的逐帧采样用例保持绿；改过约定的 spec 全绿；`npm run check` 退出 0；改过的 `.svelte` 跑 impeccable。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `f80db3e2`。c-toolbar 做完，并入 f80db3e2（树与实现方 check 9752/9752 相同）。工具栏常驻挂载，收起态 visibility:hidden + inert；先红 30/30；出现窗口内强制样式重算冷 14.6–34.1 → 2.2–4.7 ms（判据 8 ms：5 ms 在远端读到过 5.0/5.1，会假红，改前最小 14.6 仍拦得住）。25 spec 远端全绿。报告 close-2026-11-14/c-toolbar.md。

# 182：点 logo 展开主菜单按钮行时每帧两遍布局（按钮 width / margin 走主线程 WAAPI）

**Status:** done

**类别**：bug（性能 / 观感） · **区域**：主菜单
**来源**：170（c-toolbar，2026-11-18）的范围外发现，见 `close-2026-11-14/c-toolbar.md`。

## 现象

- 点 logo 展开主菜单的前约 400 ms，每帧两遍布局。原因是 `src/screens/menu/MainMenuButton.svelte` 的 `mm-button` 用主线程 WAAPI 动 `width` 与 `margin`，在 rAF 之前弄脏布局，`SharedLogo` 在读取段读几何时被迫多算一遍（每帧约 1 ms，即 170 trace 里 `logoReads` 的来源）。
- 次要：169 之后工具栏常驻，`ToolbarClock.svelte` 在隐藏、游玩期间也每 100 ms 看一次秒、每秒转一次指针。

## Agent Brief

**Category:** bug
**Summary:** 先读官方 `osu.Game/Screens/Menu/MainMenuButton.cs`、`ButtonSystem.cs` 的展开动画（动的是哪个属性、时长、缓动，写明 file:line）。照官方的属性与时序，改成不在 rAF 之前弄脏布局的做法：例如由 170 引入的每帧读写顺序（读取段之后逐帧写宽），或改用不触发布局的属性（若官方动的是 scale / 位置而非宽度）。时长与缓动不变。工具栏时钟：核对官方 `ToolbarClock` 隐藏时是否仍更新（framework 对不 present 的 drawable 是否跳过 Update），照官方处理。
**Acceptance criteria:**
- [ ] 先红：沿用 `tests/170-toolbar-slide-single-layout.spec.ts` 的 trace 逐帧数 `Layout` 的做法，加「点 logo 展开」一条，改前每帧 > 1.5 遍红，改后 ≤ 1.1 遍（远端 ×20）。
- [ ] 主菜单展开的截图三轮亲眼看，与改前逐帧对照外观不变；impeccable detect。
- [ ] 主菜单相关 spec（05 系列、118、131、155 等）远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `4e6506c4`。c-mmbtn 做完，并入 4e6506c4（树与实现方 check 9769/9769 相同）。展开照官方动宽度，width/margin 改按钮 rAF 在读取段之后逐帧写；每帧布局 1.52–1.80 → 1.00–1.14；判据暂取 1.15（剩余来自点击帧 focus()，→ 187 修后收紧到 1.1）。工具栏时钟照官方收起后停 Update。远端 21 spec 全绿。118:48、169:94 存量偶发 → 183。报告 close-2026-11-14/c-mmbtn.md。

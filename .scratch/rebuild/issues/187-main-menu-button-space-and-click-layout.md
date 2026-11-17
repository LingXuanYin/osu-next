# 187：主菜单按钮的屏上宽 / 布局宽口径不一，点击帧 focus() 强制布局

**Status:** done

**类别**：bug（观感 parity / 性能） · **区域**：主菜单
**来源**：182（c-mmbtn，2026-11-18）的范围外发现，见 `close-2026-11-14/c-mmbtn.md`。

## 现象

1. `src/screens/menu/MainMenuButton.svelte` 的 `frame()`：标签透明度与悬停门槛拿屏上宽（含舞台缩放；Initial 态与工具栏滑动中比布局宽大约 5%）去比布局空间的 `initialPx()`。官方 `content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3)`（`MainMenuButton.cs:301-305`）是同一空间的比值。`resizeTo` 把屏上宽当布局 px 写进内联样式，舞台缩放不为 1 时会小跳。
2. `src/screens/menu/MainMenu.svelte:245` 的 `focus()` 在点击同步路径里强制布局，是 182 判据只能取 1.15（不是 1.1）的来源之一。

## Agent Brief

**Category:** bug
**Summary:** 1：统一到布局空间（读布局宽或除以舞台缩放），比值照官方公式；05f U7 的期望按官方同一空间的比值改写（写明 file:line）。2：focus 移出点击同步路径（放到读取段之后或用 `preventScroll` 且不读几何的路径），核对官方点击后焦点去向。之后把 `tests/182-menu-expand-single-layout.spec.ts` 判据收紧到 1.1。
**Acceptance criteria:**
- [ ] 先红：舞台缩放 ≠ 1（工具栏滑动中）时标签透明度与官方比值不一致的单测 / spec；`resizeTo` 无小跳（逐帧宽度单调）。
- [ ] 182 判据收紧到 1.1 后远端 ×20 全绿。
- [ ] 主菜单截图三轮、impeccable；05 系列、118、131、155、182 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `5ac59130`。c-mmbtn2 做完（第 1 条），并入 5ac59130（src/tests 与实现方 check 9774/9774 相同）。屏上宽 / 布局宽口径统一到布局空间，05f U7 期望照官方同一空间比值（MainMenuButton.cs:301-305）。第 2 条（focus() 是余量来源）核对不成立：移出点击路径前后远端 ×20 同为 2/20 超 1.10，已撤回；182 判据保持 1.15，真正来源 → 191。131:102 基线冷启动红 → 192。报告 close-2026-11-14/c-mmbtn2.md。

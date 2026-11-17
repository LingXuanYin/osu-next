# 170：工具栏滑入的 500 ms 里每帧布局算两遍（舞台写尺寸与 logo 读几何的先后）

**Status:** done

**类别**：bug（流畅度） · **区域**：外壳 / 主菜单 logo
**来源**：163（c-shell4，2026-11-17）核对后的两条路，见 `close-2026-11-14/c-shell4.md`。

## 现象

163 的读数：工具栏滑入期间，`App.stepToolbarTween` 写舞台尺寸，`SharedLogo` 每帧读几何，两者在同一个 rAF 里先写后读，同一帧里布局大概要算两遍。把工具栏自己的强制读降到 0 之后，共享 logo 读几何的耗时等量涨了上去（暖档合计 43–48 → 27–43 ms）。

## Agent Brief

**Category:** bug
**Summary:** 理顺一帧里的读写顺序：所有几何读取在本帧写入之前完成（或者 logo 的位置直接由舞台的同一个补间值算出，不读 DOM），让每帧只布局一遍。时序与曲线不变。
**Acceptance criteria:**
- [ ] 远端成对 ×20（冷 / 暖分档）：滑入 500 ms 内每帧强制布局次数 ≤ 1，帧内脚本 + 布局合计下降。
- [ ] 131、05e、117 的逐帧采样判据保持绿（这两条正是靠这些读数的）；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `f80db3e2`。c-toolbar 做完（工具栏范围内），并入 f80db3e2。brief 的「先写后读」不成立：读取已在写入前，真正原因是通知托盘 top 的 WAAPI 补间在 rAF 前弄脏布局；托盘与点唱机浮层 top 改订阅 toolbarShownFraction（src/shell/toolbarFollow.ts）。Ctrl+T 收起 / 再出现每帧 1.8 → 0.9 遍，远端 ×20 80/80。点 logo 展开仍两遍，原因在主菜单按钮行 width/margin WAAPI，与工具栏无关 → 182。

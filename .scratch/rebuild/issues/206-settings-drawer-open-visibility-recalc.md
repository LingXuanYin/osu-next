# 206：设置抽屉打开那一帧因根节点 visibility 翻转整树样式重算 11–15 ms

**Status:** done

**类别**：bug（性能 / 动效起步） · **区域**：外壳 / 设置抽屉
**来源**：190（c-stage，2026-11-18）的范围外发现，见 `close-2026-11-14/c-stage.md` 与 `c-stage/drawer-toggle-diag.log.txt`。

## 现象

190 之后设置抽屉关闭帧已降到 1 ms 以下，打开帧仍有 11–15 ms 样式重算，三个舞台下元素数恒为 1117（就是抽屉自身），主菜单也是 15 ms。原因是 `src/App.svelte` 的 `.settings-overlay` 用 `data-shown` 把抽屉根的继承属性 `visibility` 从 hidden 翻成 visible，整个子树重算。官方 `SettingsPanel` 的显隐只是位移与透明度 transform（`osu.Game/Overlays/SettingsPanel.cs` 的 `PopIn` / `PopOut`），没有整树状态翻转。本仓已有同类先例：139 `Results.svelte`、186 `GameplayMenu.svelte`、177 选歌页、190 舞台——大子树根上不切换可继承属性。

## Agent Brief

**Category:** bug
**Summary:** 抽屉收起态不再靠根节点 `visibility: hidden`：照 190 的做法（`aria-hidden` + 焦点守卫 + 收起态挡板）已覆盖无障碍与点击，剩下的是「收起时不可见、不参与命中」——改为在收起动画结束后让抽屉离屏或只在子树之外的单个元素上切换（例如只切换不含大子树的外层，或 `content-visibility` / 离屏位移），打开帧不再翻转继承属性。123 / 124 的开合时序、缓动、位移照官方不变（写明 file:line）。
**Acceptance criteria:**
- [ ] 先红：扩展 `tests/190-stage-inert.spec.ts`（或新 spec）断言三个舞台下打开帧点击后 150 ms 内最大样式重算 < 3 ms，改前红。
- [ ] 32c、123、124、190 及设置相关 spec 远端全绿；DPR 1 / DPR 2 截图三轮；impeccable；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `7502c1ef`。c-drawer 做完，并入 7502c1ef（树与实现方 check 9803/9803 相同）。收起态改 content-visibility: hidden + data-leaving，打开帧 11–22 → ~1 ms；时序照官方不变。截图暴露的卡住（暂停并拨到终点后放行，透明度动画的 finished 永不结算）已改为只等位移动画 finish，玩家路径旧代码不卡；先红 206-drawer-leaving spec。远端 141 + 112 + 151 passed。SettingsScreen 子块的 visibility 延迟过渡无开销证据，不开票。报告 close-2026-11-14/c-drawer.md。

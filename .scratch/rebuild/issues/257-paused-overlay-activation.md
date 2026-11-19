# 257：暂停时设置抽屉与工具栏快捷键被挡（官方暂停时为 UserTriggered）

**Status:** done

**类别**：bug（功能 / 交互 parity） · **区域**：游玩暂停时的壳层浮层
**来源**：255（c-keycnt，2026-11-19）旁支，见 `close-2026-11-14/c-keycnt.md`。

## 现象

本仓 `inGameplay`（`src/App.svelte:689`）只看 `screen.phase === 'playing'`，暂停中仍算在游玩，所以设置抽屉（Ctrl+O）打不开，工具栏快捷键也被挡（`:405`、`:699`、`:723` 一带）。

官方的做法：
- `osu.Game/Screens/Play/Player.cs:547-559`：暂停或本地不在游玩时，`OverlayActivationMode` 是 `UserTriggered`，用户能主动打开浮层；
- `osu.Game/Overlays/Toolbar/Toolbar.cs:276`：只在 `Disabled` 或用户主动收起时才拦。

结果是暂停中没法改设置，例如按键计数器开关、音量、偏移。

## Agent Brief

**Category:** bug
**Summary:** 照官方的 OverlayActivationMode 语义改：暂停中，以及本地不在游玩时，允许用户主动打开设置抽屉、使用工具栏快捷键；游玩中照旧拦。
- 先在官方 `Player.cs` / `OsuGame.cs` 核对两件事：哪些浮层在 UserTriggered 下可开，工具栏在 Player 里能否用 Ctrl+T 唤出。把核对结果写进报告，再按它实现。
- 暂停菜单和抽屉同时开着时，键盘焦点和 Esc 的处理顺序照官方：Esc 先关抽屉，再轮到暂停菜单。

先红：暂停中按 Ctrl+O 能打开设置；改按键计数器开关后，计数器 100 ms 淡出（255）；Esc 先关抽屉。
**Acceptance criteria:**
- [ ] 先红改前红、改后绿（远端 ×3）。
- [ ] 16b 系、gameplay-pause-fail、186、224、237、255、123、05f、128 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `9593360f`。报告 close-2026-11-14/c-pauseov.md；先红 4 条改前 3 红、远端 ×3 绿、受影响 89 条通过；合并后 check 9886/9886。放行范围照官方扩到休息期（只有判定中 Disabled）；暂停中偏移向导仍按游玩相位拦，另开 258 定。

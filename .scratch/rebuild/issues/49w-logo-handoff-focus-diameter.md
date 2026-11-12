# 49w：select→menu 交接中共享 logo：120 ms 处隐藏致键盘焦点丢失，约 200 ms 处直径冲高 0.99 px

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：收尾批量开票 2026-11-13，leader roster。
  - （门禁修 05b 报）select→menu 交接 120 ms 处共享 logo 透明度到 0、visibility hidden，已落在 logo 上的键盘焦点掉到 body 且不回来（键盘用户回主菜单后焦点丢失）。
  - （门禁修 05b 报）select>menu 交接中共享 logo 直径非单调：换基准混合在约 200 ms 处冲到 200.994 px 再落回 200（logoHandoff.ts releaseMs 120、endMs 320），官方单个 OsuLogo 无此冲高。观感 parity，不到 1 px、约 100 ms。

## 现象

同一个交接窗口（logoHandoff.ts releaseMs 120 / endMs 320）：(a) 120 ms 处共享 logo 透明度到 0、visibility hidden，落在它上面的键盘焦点掉到 body 且不回来；(b) 直径在约 200 ms 处冲到 200.994 px 再落回 200，官方单个 OsuLogo 没有这种冲高（不到 1 px、约 100 ms）。

## 证据

- `src/screens/sharedLogo/logoHandoff.ts:312-327`：`select>menu:resume` 计划，`SELECT_EXIT_MS` 120 处 alpha 到 0；`:420-441` `logoFrameAt` 释放后按 scale 进度线性混合 perScale 基准（`perScale = fromPerScale + (incomingPerScale - fromPerScale) * k`）。
- `src/screens/sharedLogo/SharedLogo.svelte:195`、`:231-233`：`class:is-hidden={!shown}` 对应 `visibility: hidden`；`src/screens/sharedLogo/logoLayerHost.ts:29-38` 只提供 `focusSharedLogo` 入口，没有在隐藏时保存或归还焦点的处理。
- 官方对应：SongSelect.cs:805-816、ButtonSystem.cs:514（`logoHandoff.ts:313-318` 注释引用，pinned-b11b274d）。

## 核实（2026-11-13，集成分支当前提交）

仍存在（读码）：计划与混合公式、隐藏样式都未改。直径峰值 200.994 px 是报告人量得的数，本次没有重算。

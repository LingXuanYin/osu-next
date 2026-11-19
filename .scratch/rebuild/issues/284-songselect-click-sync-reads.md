# 284：选歌页点击任务里的两处同步读（滚动居中读 scrollTop、关 footer 面板后聚焦搜索框）

**Status:** done

**类别**：bug（性能） · **区域**：选歌页
**来源**：277 / 281（c-perfdiag，2026-11-19）范围外发现，见 `close-2026-11-14/c-perfdiag.md`。

## 现象

1. 点面板时，整列面板的样式重算（6.2–6.7 ms）现在落在 `listScrollTopNow` 上（`SongSelect.svelte:1315-1317`，调用链为 `:1324` `animateListScrollTo` ← `flushScrollToSelection`）。官方在 `UpdateAfterChildren` 里滚动（`Carousel.cs:1010-1020`），不会当场读 DOM。
2. 点 Options 动作按钮之后，`focusSearchResting`（`SongSelect.svelte:3848`，调用链为 `footerOperation` → `closeFooterPanel` → `focusAfterClose`）在点击任务里强制 236 个元素做样式重算，耗时 12.6 ms。261 只把入场时的聚焦挪进了 rAF，这条路径没有跟上。

## Agent Brief

**Category:** bug
**Summary:**
1. 滚动居中改为用本仓已维护的滚动状态（261 已让立即居中先设状态），不在点击任务里读 `scrollTop`；DOM 的读写放进每帧更新，照官方。43g 的滚动语义与判据不变。
2. 关 footer 面板后的聚焦挪进 rAF，焦点最终落点不变。

先红：点面板、点 Options 动作两种点击任务里，强制样式加布局有上限（≤ 2 ms），判据依据改前读数，量时关掉 tracing。
**Acceptance criteria:**
- [ ] 两条先红改前红、改后绿（远端 ×3）。
- [ ] 43 系、252、261、276、281 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `625c27f6`。报告 close-2026-11-14/c-ssclick.md。判据改为强制重算样式元素数 ≤ 40 加 6 ms 宽上限（冷启动下毫秒数不稳，leader 认可）：点面板 170→≤9 个元素，Options 673→5。合并后 leader 远端复跑 43m、43j、43g 与 284 共 84 passed（含 283 修过的 TR17/TR20）；check 9943 passed + 1 skipped。43j:1364 基线偶发红另开 289。

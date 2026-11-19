# 281：对伪元素建 Web Animation 时会连带强制样式与布局

**Status:** done

**类别**：bug（性能） · **区域**：选歌页面板与页签
**来源**：276（c-ssmount，2026-11-19）范围外发现，见 `close-2026-11-14/c-ssmount.md`。

## 现象

对伪元素调用 `animate()` 时，浏览器会先算宿主元素的样式；宿主所在子树里有尺寸容器（`container-type: size`）时，还会连布局一起算。276 已修掉主菜单按钮白闪这一处，同样的调用还有两处：
- `PanelLayers.svelte:125-127`
- `SongSelect.svelte:4297-4305`（`pseudoElement: '::before'`）

官方没有对应的成本：官方的 `Transformable` 不经过样式引擎。

## 待定

先查这两处会不会落在挂载、换屏或点击任务里，用 LoAF 加带调用栈的 trace，量的时候关掉 tracing 快照。确实落在里面的，再按 276 的做法改。

## Comments

- 2026-11-19 leader 分诊：转为 ready-for-agent。以下为合同。

## Agent Brief

**Category:** bug
**Summary:**
1. 查两处对伪元素调 `animate()` 的地方：`PanelLayers.svelte:125-127`、`SongSelect.svelte:4297-4305`。确认它们会不会落在挂载、换屏、点击这几类任务里（LoAF 加带调用栈的 trace，关掉 tracing 快照）。
2. 确实落在里面的，按 276 的做法改：在页面干净时提前建好，或改成不经伪元素的写法。外观和时序不变。
3. 不在里面的，写明读数后不改。

**Acceptance criteria:**
- [ ] 报告写明每一处的读数。
- [ ] 改了的有先红，改前红、改后绿（远端 ×3）；43 系、252、261、276 远端全绿；`npm run check` 退出 0。

- 2026-11-19 leader 关票：并入集成分支 `9518b539`。报告 close-2026-11-14/c-perfdiag.md。PanelLayers 已修：先红改前 ×3 红、改后 ×3 绿。Options 按钮那处只落在悬停任务里，1.4 ms，不改。点击任务里余下的样式重算转给了滚动居中，另开 284。

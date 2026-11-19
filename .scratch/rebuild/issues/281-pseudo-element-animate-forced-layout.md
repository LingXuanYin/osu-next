# 281：对伪元素建 Web Animation 时会连带强制样式与布局

**Status:** needs-triage

**类别**：bug（性能） · **区域**：选歌页面板与页签
**来源**：276（c-ssmount，2026-11-19）范围外发现，见 `close-2026-11-14/c-ssmount.md`。

## 现象

对伪元素调用 `animate()` 时，浏览器会先算宿主元素的样式；宿主所在子树里有尺寸容器（`container-type: size`）时，还会连布局一起算。276 已修掉主菜单按钮白闪这一处，同样的调用还有两处：
- `PanelLayers.svelte:125-127`
- `SongSelect.svelte:4297-4305`（`pseudoElement: '::before'`）

官方没有对应的成本：官方的 `Transformable` 不经过样式引擎。

## 待定

先查这两处会不会落在挂载、换屏或点击任务里，用 LoAF 加带调用栈的 trace，量的时候关掉 tracing 快照。确实落在里面的，再按 276 的做法改。

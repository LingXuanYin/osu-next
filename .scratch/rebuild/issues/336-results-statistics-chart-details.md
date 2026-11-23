# 336：结算页统计图补齐官方的细节（轴标签、热力图底盘、项目间距）

**Status:** needs-triage

**类别**：enhancement（观感 parity） · **区域**：结算页统计
**来源**：2026-11-24，323 的实现和审查发现，323 之前就存在。

## 现象

- 直方图没有轴标签（官方 `HitEventTimingDistributionGraph.cs:135-162`，底部 13 的轴行，`StatisticItem.FONT_SIZE`）。所以本仓的绘图区比官方高 13u。
- 热力图缺官方的深色内圆和白描边（`AccuracyHeatmap.cs:78-92`）、Overshoot / Undershoot 文字和 ±45° 辅线（`:125-165`），也没有 × 形的脱靶点。
- `StatisticItem.svelte` 的标题在文档流里，内容又有 45u 上内距，图顶离项目顶 101u；官方标题和内容同层叠放，是 55u。三项合计让 720p 下的滚动量多出约 140u。

## 待定

1. 三处是否一起做，还是拆开。
2. 官方的文字和图形逐项核对，确认哪些是原创重绘、哪些是通用排版。

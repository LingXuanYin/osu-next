# 126：片头 lazer logo 首次出现后约 120 ms 有一次 74–96 ms 的长帧

**Status:** needs-triage

**类别建议**：bug（流畅度） · **区域**：片头
**来源**：119（c-ux-intro，2026-11-16）实现方回报。报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ux-intro.md`

## 现象

远端 60 Hz 下统计片头全程的帧间隔：

| | p50 | p95 | 最大 | > 25 ms 的帧 |
|---|---|---|---|---|
| 改前 | 16.6 ms | 17.2 ms | 74.1 ms | 2 |
| 119 改后 | 16.7 ms | 20.3 ms | 96.6 ms | 2 |

- 新旧版在 lazer logo 首次出现后约 120 ms 都各有一次长帧，119 改后这一帧更长。
- 去掉 `will-change` 没有变化。
- 实现方推测是 960 见方 SVG 首次绘制的开销，没有验证过。

采样数据：`.../c-ux-intro/119/samples/{before-remote-60hz-old-code,after-remote-60hz}.json`。

## 分诊时要定

- 先找到原因，再决定是预热、栅格化还是缩小绘制面。
- 可以并进 124（流畅度第二波），那张票本来就有「首个滑条着色器预热」。

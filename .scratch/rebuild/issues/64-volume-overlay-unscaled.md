# 64：音量浮层不随外层 UI 缩放，窄视口下盖住设置抽屉

**Status:** needs-triage

**类别建议**：bug · **区域**：壳层
**来源**：收尾批次段 c-set1（2026-11-14，49y 并入时）实现方回报

## 现象

390×844 下三个音量圈约占屏宽 2/3，盖住设置抽屉（截图 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set1/49y-shots/r1-390x844-1-top.png`）。

## 证据

- `src/shell/VolumeOverlay.svelte:271`（`width: 300px`）、`:279-280`、`:287`（`--vm-size: 125px`）、`:199`（每个音量圈 `{meter.size}px`），都是固定 px。
- 官方 pinned-b11b274d：`VolumeOverlay` 在 `leftFloatingOverlayContent` 里（`OsuGame.cs:1195`），处于外层 `ScalingContainer(ScalingMode.Everything)` 之内（`OsuGame.cs:1147`），随外层缩放。49y 已让设置抽屉按外层单位 s1 缩放。

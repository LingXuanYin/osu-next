# 105：结算页「重试」用不上 49f 的音轨缓存，DT / HT 仍要多等 0.5–1.4 s

**Status:** needs-triage

**类别建议**：enhancement（性能 parity） · **区域**：结算页 / 游玩音频
**来源**：收尾批次段 c-play5（49f，2026-11-16）实现方回报

## 现象

- 49f 的 `src/audio/playTrackCache.ts` 用两样东西认缓存：传进来的 `ArrayBuffer` 对象是不是同一个，以及 tempo。
- 结算页「重试」（`src/App.svelte:1249`，`handleResultsRetry`）走的是 `loadPlayMaterials`（`:1226`），每次都切出一份新字节。对象一换，缓存就认不出，于是重新解码、重新伸缩。
- 玩家看到的是：从结算页重试 DT / HT，和 49f 之前一样要多等 0.5–1.4 s（读数来自 c-meas 49f，3 分钟音轨）。
- 行号以 dbbb3a5a 为准。

官方 pinned-b11b274d：结算页重试同样走 `player.Restart`（`ResultsScreen.cs:211-227`），不会重新解码。

## 分诊时要定

- 缓存改成按什么认，例如「归档 + 音频文件名」。
- 结算页持有缓存到哪一步才放，例如回到选歌页时。

## 证据

- c-play5 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play5.md`「范围外发现」1。

# 74：43q「反例·拖动」本机 --gpu 在基线上 5/6 红，远端 6/6 过

**Status:** needs-triage

**类别建议**：bug · **区域**：测试仪器（选歌）
**来源**：收尾批次段 c-ss2（2026-11-14）实现方回报

## 现象

`tests/43q-songselect-background.spec.ts:260-265` 的拖动反例：在背景上按下、拖动超过点击阈值再松开，不应算一次点击。本机 `--gpu` 下集成分支 `5880645f` 的 src 上基线 5/6 红、改后 4/6 红；远端基线和改后都是 6/6 过。

## 证据

- 判据在 `src/screens/SongSelect.svelte:1378-1381`（28df0aaa 上的行号），对应官方 `MouseButtonEventManager.ClickDragDistance = 10`（osu-framework `pinned-framework-2026.629.0` `osu.Framework/Input/MouseButtonEventManager.cs:58`）。
- 实现方怀疑：本机 rAF 被远程会话的 vsync 限在约 32 Hz（`tools/local/README.md`「本机 GPU 与帧率」），`pointermove` 按帧对齐合并，拖动距离没累计到阈值。原因没查。
- 要分清是测试的拖动步数 / 步长在帧对齐下不够，还是产品在合并的 pointermove 下漏算距离（后者用户可见，需要修产品）。
- c-ss2 报告：`.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ss2.md`。

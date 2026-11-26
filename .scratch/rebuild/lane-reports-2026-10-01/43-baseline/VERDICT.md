# 43 号票关票前：`tests/shell-toolbar-jukebox.spec.ts:990/:1153` 两条红的归因（leader 亲跑）

**结论：与本票无关，是 35c（`f2fd3e3`）引入的既有回归。**

## 实验（单变量，同一槽位 43:42064，`OW_E2E_GPU=1`）

| # | 字节 | 命令 | 结果 |
| --- | --- | --- | --- |
| A | HEAD `<pruned>`（src 钉 HEAD，本票 8 个改动文件不出现在 src） | `远端钉住跑法 43 42064 <两 spec>` | **2 failed**，`Expected: > 1400 / Received: 170` |
| B | 同 A，但槽位副本里只把 `runEmptySelectionFallback` 首行改成 `return`（中和 35c 的自动选中） | 远端钉住同步 → 槽位内 python 打补丁 → 直调 槽位自带的 e2e 入口 | **2 passed (16.3s)** |

A 的钉桩行：`[远端钉住同步 43] pinning src/ to HEAD <pruned>`；`grep -c 'browserType.launch'` = **0**（真的跑到断言，不是浏览器没起来）。
B 的钉桩行同上；补丁前后 `sed -n '/function runEmptySelectionFallback/,+3p'` 已打印对照。

日志原件：`head-baseline-leader.log`（A）、`neutralize-35c-leader.log`（B）。

## 机制（行级）

35c 把 `reacquireSelectionAfterImport` 的 `if (!previous) return` 改成 `runEmptySelectionFallback()`
（`f2fd3e3^` 第 1008 行 → 现在 `SongSelect.svelte:1191`），于是**导入完成即自动选中代表难度**并
`selectRowAndReveal → selectRow → replaceQueueEntry + ensurePlaying` **起播**。
测试随后点第二个（非代表）难度时同一集合 ⇒ `jukebox.ensurePlaying` 的官方语义
（`jukebox.ts:620-622` 引 `SongSelect.ensurePlayingSelected()`：`if (!track.IsRunning && (... || isNewTrack)) Play()`）
下 `isNewTrack` 为假且已在播 ⇒ **不重启** ⇒ `currentStartMs()` 停在代表难度的
`previewStartMs(200) = 200 + (-30) = 170`（`songSelectPreview.ts:20 PREVIEW_START_OFFSET_MS = -30`）。

两条用例的注释里都写着「这是这次播放的第一次选择（`isNewTrack` 为真）」——那是 35c 之前的**前提**，
35c 让它不再成立。中和该行为后 2 passed，与机制一致。

## 不是 flaky

`cloud-43` 那次、A 那次、实现方转述的那次，三次读数**逐位相同停在 170**（`toPass` 重试 5s 不变）。

## 实现方上一轮「HEAD 基线」为何无效（两处独立失效）

1. 它的回退被远端 e2e 入口内部第二次远端整树同步覆盖（日志里 `[sync 43] 730 files` 出现两次），
   跑的实际是**带本票改动**的字节；
2. 那次 `OW_E2E_GPU=0`，两条在 `(1ms)` 因 `browserType.launch: Executable doesn't exist ...
   chromium_headless_shell-1228` 失败，**没跑到断言**。
   ⇒ 它写下的「pre-existing, fail identically on pristine HEAD」结论不成立（过程错，结论碰巧对）。

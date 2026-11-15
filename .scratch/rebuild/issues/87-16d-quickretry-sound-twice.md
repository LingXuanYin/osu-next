# 87：16d「quickRetry 重开音效响一次」远端读到 2 次（基线同样红）

**Status:** needs-triage

**类别建议**：bug（待分清产品还是测试仪器） · **区域**：游玩 / 过渡屏
**来源**：收尾批次段 c-set2（2026-11-15）实现方回报

## 现象

`tests/16d-restart-loader.spec.ts:433` 这条用例的 `:452` 断言「重开音效响一次」，远端读到 2。c-set2 在本段改动前的基线 `39653798` 上跑过同一条，同样红，读数相同（13 过 1 红），所以不是 c-set2 引起的。

分诊时要分清：quickRetry 时重开音效真的播了两次（产品问题），还是计数钩子把同一次播放数了两次（测试仪器问题）。

### leader 追加（2026-11-16，c-menu2 报回）

一条可能的原因（推断，未读到那次 buffer 的来源）：`tests/16d-restart-loader.spec.ts:70` 的探针把所有时长 0.17–0.19 s 的 buffer 都当成重开音效，而主菜单 logo 的 downbeat `menuLogoDownbeat` 正好 180 ms（`src/audio/ui/uiSamples.ts:102`，在 `src/screens/sharedLogo/logoHeartbeat.ts:34` 触发）。c-menu2 分支上 16d:257 多红一次（2/15，基线 0/13）可能同源。建议探针按样本身份认，不按时长认。分诊时先证这一条。

c-mania2（2026-11-16）报同类：`tests/48m-results-retry-restart.spec.ts:44-53` 的探针同样按 0.17–0.19 s 数缓冲起播，`src/audio/ui/uiSamples.ts:65、66、102、114、129` 有五条 180 ms 的 UI 采样落在这个窗口里；48m-results-retry-restart:88 在 36429544 上 ×6 红 2。两处探针应一起改。

### leader 追加（2026-11-16，c-play5 报回）

- 计数口径：`tests/16d-restart-loader.spec.ts:49` 把 0.17–0.19 s 的任何 `AudioBufferSourceNode.start()` 都当成重开音效，而 `src/audio/ui/uiSamples.ts:65,66,102,114,129` 有 5 条 UI 样本恰好也是 180 ms。
- 「读数多 1」在这三处都出现过：16d :433（`:452`）、16d :257、48m :88。其中 48m :88 在不含 49f 的 `33809f2c` 上同样偶发红。
- 产品侧只有 `src/screens/loader/PlayerLoader.svelte:488` 一处会播重开音效；官方 `PlayerLoader.cs:406` 也只播一次。
- 倾向是测试仪器的问题：UI 音被算了进去。但还没有在失败现场核实是 UI 音混入，还是重开音效真响了两次。证据见 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play5.md`「范围外发现」2。

## 证据

- c-set2 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2.md`「回归」第 2 条。
- 基线日志 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set2/remote/c-set2-base-16d-1.log.txt`。

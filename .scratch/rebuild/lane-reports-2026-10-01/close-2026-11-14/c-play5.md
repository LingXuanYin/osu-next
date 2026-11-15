# c-play5 段报告：49f 重开不缓存时间伸缩结果

分支 `impl/c-play5`，基于集成分支 `c72fce69`。提交：`25303743` 先红用例、`e3ba15c5` 实现、`3cd37b3c` 16d 一条用例跟上、`84fc011e` 回收用例（并更正两条用例注释）。先后并入集成分支 `185bc6f2`（合并提交 `a138c412`）和 `33809f2c`（合并提交 `d869a435`，最终提交；其后只加本报告与证据）。证据在 `c-play5/49f/`。

## 结论

49f 做完。同一游玩会话里重开（暂停菜单「重试」、按住 quickRetry），不再 `decodeAudioData`、不再新建伸缩 worker，起播的仍是伸缩后的那一份；离开游玩、换 tempo、换谱面都重新解码 / 伸缩。本机 `--gpu` 读数：DT / HT 重开到 `clock.play` 的中位数与无 mod 的差最大 +81 ms（3 分钟音轨 DT 快速重开），其余格在 −23 到 +28 ms，全部 ≤ 100 ms。

| 验收项 | 结果 |
| --- | --- |
| (a) 先红：二次重开不解码、不建 worker | 改前（`25303743`，只有新用例）远端 **6 红 1 绿**；改后 `e3ba15c5` 远端 7/7，×3 21/21；加回收用例后 `84fc011e` ×3 27/27 |
| (b) 本机 `--gpu` DT / HT 重开到起播，中位数 ×5，与无 mod 差 ≤ 100 ms | 3 / 5 分钟音轨 × 快速 / 普通重开共 12 格全部满足，最大 +81 ms；60 次重开里解码 + 伸缩调用合计 0 次 |
| (c) DT → HT、换谱面重新解码 / 伸缩 | 用例 :278 :300（端到端）+ 单测 13 条；离开游玩放手有 2 条回收用例，变异核实过 |
| (d) 既有重开 spec 无新红；`npm run check` 退出 0 | 最终提交 `d869a435`：16d + 48m + 16c-skip-intro + 49f 远端 45/45；check **9433/9433**，退出 0。过程中的红与解释见「回归」 |

## 做法

- 新模块 `src/audio/playTrackCache.ts`：只留当前这一首。键 = 字节身份（同一个 `ArrayBuffer` 对象，`App` 重开时把同一份 `screen.audioBytes` 交进新 `Gameplay`）+ AudioContext；伸缩结果另按 tempo 认，只留当前 tempo。解码交给 `decodeAudioData` 的是一份拷贝（`decodeAudioData` 会让传入的缓冲失效，16d 起就是这样）。失败不缓存；`release()` 时还在跑的那次，晚到的结果不回填。单测 `playTrackCache.test.mts` 13 条。
- `src/screens/Gameplay.svelte`：装配段改走缓存（`decoded()` / `stretched()`），时钟用新增的 `AudioClock.useDecodedTrack()` 换上；`handOffRestart` 置 `restartHandedOff`，卸载时只有不是重开的移交才释放。
- `src/App.svelte`：`handleBackToSelect`、`handleToolbarHome` 释放。重开的过渡屏上 Esc 走这里时，旧一局已卸载（重开把缓存留给了新一局）、新一局还没挂，只有这里能放。
- 官方依据（`pinned-b11b274d`）：重开是 `Player.Restart` 退回 `PlayerLoader`（`Player.cs:769-784`、`PlayerLoader.cs:393-409`），音轨是全局 `WorkingBeatmap` 的 `Track`，变速是 BASS 上实时的通道（`RateAdjustModHelper.cs:45-46`），官方重开既不重新解码也没有预计算伸缩那一步。

## (b) 本机读数

本机 `node tools/local/e2e.mjs c-play5 42932 --gpu tests/c-play5-probe.spec.ts`，D3D11 / RTX 4060 Laptop，RDP-Tcp#0；打点法同 c-meas 49f（页内记 `decodeAudioData`、worker 构造、主音轨 `AudioBufferSourceNode.start()`、过渡屏出现 / 装配完成）；过渡屏用真实时钟。音轨：本机 test_map 的真实 mp3 截成 3 / 5 分钟（`mk49f-audio.mjs.txt`，音频不入库）。每格 ×5，取「重开输入 → 主音轨 `start()`」的中位数（`restartToPlay`，ms；括号为和无 mod 的差）：

| 音轨 | 重开方式 | 无 mod | DT | HT |
| --- | --- | --- | --- | --- |
| 3 分钟 | 快速 | 417 | 499（+81） | 407（−10） |
| 3 分钟 | 普通 | 1335 | 1357（+21） | 1335（−1） |
| 5 分钟 | 快速 | 432 | 409（−23） | 426（−6） |
| 5 分钟 | 普通 | 1328 | 1345（+17） | 1356（+28） |

- 对照 c-meas 49f 的改前读数（同法、同机）：DT 比无 mod 多 518–923 ms（3 分钟）、839–906 ms（5 分钟），HT 多 648–874 ms、767–1407 ms。**本段没有重量改前**：leader 通知停掉本机排队，改前读数引用 c-meas，没有在同一时段并排量。
- 首次进入的解码 / 伸缩耗时不变（不在范围内）：3 分钟解码约 1.0–1.1 s、伸缩 DT 1.07 s / HT 1.62 s；5 分钟解码 1.25–1.67 s、伸缩 DT 1.6 s / HT 2.25 s（`probe-after-local-gpu.txt` 的 `PROBE49F-FIRST`）。
- 普通重开约 1.33 s 里没有解码 / 伸缩，剩下的是进场缩放 650 ms + 去抖 500 ms + 装配（票面写明范围外的固定等待）。快速重开约 0.4 s。
- 两格有一次偏高的首读（3 分钟无 mod 快速的第 1 次 988 ms、3 分钟 HT 快速最大 1045 ms），中位数不受影响。
- 限制：这是一台机器、一个时段的读数；同时段别的会话在占本机，没有量负载下的情形。

## 变异核实（拔线）

- 改前（缓存没接线）：新用例 7 条里 6 红（`red-remote-25303743.txt`）。唯一绿的是「过渡屏上 Esc」那条，原因见下一条。
- **原先那条「过渡屏上 Esc → 缓存随离开释放」的用例拔不掉释放**：去掉 `App.handleBackToSelect` 里的释放（变异 `f7704ff6`），原 7 条全绿（远端 `c-play5-g-mut-esc`，7 passed）。原因：从选歌页开始每次都经 `loadPlayMaterials` 重新取一份字节（`App.svelte:1226`），缓存按字节身份认，不释放也只是不命中——计数拔不掉释放。我之前写在那条用例注释里的「拔线」说法不成立，已更正（`84fc011e`）。
- 释放只影响内存（5 分钟音轨解码结果约 106 MB，DT / HT 再多一份伸缩后的），所以新增 2 条回收用例：页内对解码结果记弱引用，经 CDP `HeapProfiler.collectGarbage` 回收后数还活着的几份，回到选歌页必须读到 0；回收前读到 1 作对照。
  - 变异 A（`1b92d036`，去掉 `handleBackToSelect` 的释放）：过渡屏 Esc 那条红，其余绿（1 failed 8 passed）。
  - 变异 B（`668885c5`，再去掉 `Gameplay` 卸载处的释放）：两条都红（2 failed 7 passed）。
  - 没有锁住的一处：`Gameplay` 卸载处的释放与 `App` 两处重叠（所有「离开游玩」的出口最后都经 `handleBackToSelect` / `handleToolbarHome`），单独去掉 `Gameplay` 那处没有用例会红。它的作用是游玩 → 结算页时就放（结算页可能停很久），要锁它得开一条失败 → 结算页的用例，我没做。
- 回收用例是页内 GC 读数，`aliveDecodedAfterGc` 最多轮询 20 s；远端 ×3 27/27，本机没跑。

## 回归

远端 RTX 4090 D，`<remote-runner>`，日志摘录在 `c-play5/49f/remote-*.txt`。

| 提交 | 清单 | 结果 | 说明 |
| --- | --- | --- | --- |
| `e3ba15c5` | 16b-loader-flow、16c-skip-intro、16c-gameplay-start-time、16d、16e、48m（regA） | 3 红 77 绿 | 红的是 16d :519 :539 :559，见下 |
| `e3ba15c5` | 另 6 个 spec（regB） | 55/55 | |
| `e3ba15c5` | 另 9 个 spec（regC） | 2 红 2 跳过 79 绿 | 36c 用例 2（:67）一次、36c 用例 7 DPR2（:244）；见下 |
| `3cd37b3c` | 16d ×3，两个槽位 | 各 1 红 41 绿，红的都是 :433 | :519 :539 :559 全绿 |
| `a138c412`（并入 `185bc6f2`） | 49f + 16d + 48m + 16c-skip-intro ×3 | 2 红 127 绿 | 红的是 16d :257 与 48m :88，同在第 3 轮，见下 |
| `d869a435`（最终） | 49f + 16d + 48m + 16c-skip-intro | **45/45** | |

- **16d :519（我引入的，已修）**：重开复用解码后，新一局几乎立刻装配完成；快速重开的过渡屏去抖为 0，装配完就放行，用例里的 Esc 可能落在放行后的游玩屏上（那是暂停），选歌页等不到。`e3ba15c5` 上这条在 16d ×3 里 3/3 红；基线 `25303743` 同槽位 3/3 绿。用例改成和同文件上一条一样，让过渡屏读到「窗口未激活」、停在等待上（`3cd37b3c`，`forceFocus(page, false)`）。
- **16d :539 :559**：只在 `:519` 红的那几次运行里红（regA 一次；16d ×3 里各 2/3）。读数是按住期间黑层不透明度 ≈ 0.003（期望 > 0.1）。**没有找到机制**：基线在同一个槽位（3 号）上全绿，所以不是槽位差；`:519` 修掉之后，4、5、6 号槽位 9 轮、最终提交在 2 号槽位 1 轮，:539 :559 全绿。关联是同一次运行里 `:519` 先红；没有核实它们之间的因果。
- **16d :433（基线就红）**：`expect.poll(() => restartSoundCount(page)).toBe(1)` 读到 2（`tests/16d-restart-loader.spec.ts:452`）。基线 `25303743` 远端 10 轮红 6 次（槽位 1、2、3 都有），`3cd37b3c` 6 轮红 2 次，同一个报错。不是本票引入。
- **36c 用例 7（DPR 1 / 2，:244）**：基线 `25303743` ×5 红 5 次（DPR 2）、×1 红 2 条（DPR 1 + 2），`e3ba15c5` ×5 红 5 次，同一个报错，已知红。**36c 用例 2（:67）**：regC 一次读数 38.0 对期望 68.7，远端同一提交 ×5 重跑 5/5 绿；与 c-meas 47d 的「像素读回偶发近黑」同类，没有归因到本票。本票不碰渲染。
- **16d :257 与 48m :88（`a138c412` ×3 里各红 1 次）**：「首次进场不放重开音效」读到 1，期望 0；同在第 3 轮、同一个槽位（5 号）。`__ow16dShort` 数的是时长 0.17–0.19 s 的 `AudioBufferSourceNode.start()`（`tests/16d-restart-loader.spec.ts:49` 的注释说「本局夹具里没有别的 180 ms 音」），但 UI 合成样本里有 5 条正好 180 ms：`uiSamples.ts:65`（dialogPopIn）、`:66`（dialogPopOut）、`:102`（menuLogoDownbeat）、`:114`（wedgePopOut）、`:129`（resultsTopAppear）。所以「计数多 1」可以是任何一条 UI 音恰好落在读数前，不一定是重开音效；这是从样本表读出来的候选，**没有在失败现场核实是哪一条**。:433（读到 2）是同一类。**对照读数见下一节。**

**对照（集成分支 `33809f2c`，不含 49f，远端 1 号槽位，16d + 48m ×3）**：1 红 50 绿，红的是 48m :88，报错与 `a138c412` 上完全相同（「首次进场不放重开音效」期望 0 读到 1，`48m-results-retry-restart.spec.ts:98`）。所以 48m :88 与 16d :257 这一类不是本票引入，集成分支上就有；16d :257 在对照里 3/3 绿，只能说同一个断言口径、同一类现象，没有在对照里复现 :257 本身。第二份对照（`c-play5-g-ctl-b`）`<remote-runner>` 推送失败（退出 2），没有重投。最终提交 `d869a435` 上这几条全绿（45/45）。

## 其它核对

- `npm run check`：`a138c412` 9429/9429；最终提交 `d869a435` 9433/9433，退出 0（`check-tail20-49780b12.txt`，只留末 20 行）。
- impeccable `detect --json`：`Gameplay.svelte`、`App.svelte` 各 `[]`，退出 0（本票在两文件里只动了脚本，没有样式、版式、文案改动）。
- 本机 e2e：只有 `c-play5-probe.spec.ts`（一次性探针，不入库，源码以 `probe-49f-play5.spec.ts.txt` 入证据）2 passed（5.0 min）。本段 spec 的本机全量没跑：`post-merge` 那份在 leader 通知后按 PID 停了（本机浏览器锁排了 7 个，远端 `d869a435` 45/45 已经覆盖）。如果要本机读数，需要再排一次。
- 临时文件：`tests/c-play5-probe.spec.ts`（未跟踪）、`.tmp/c-play5-*` 在收尾时清理。

## 旁支（本票范围外）

1. **结算页「重试」命中不了缓存**：`App.svelte:1249` `handleResultsRetry` → `loadPlayMaterials`（`App.svelte:1226`）每次从归档里 `slice` 出一份新字节，字节身份变了，缓存不命中；而且从游玩进结算页时 `Gameplay` 卸载处已释放。结算页「重试」在官方是 `player.Restart`（`ResultsScreen.cs:211-227`，退回栈里的 `Player`），玩家看到的是同一件事（DT / HT 重开多等 0.5–1.4 s），本票的缓存按 brief 只管游玩屏里的重开。要覆盖得改缓存的键（按归档 + 音频文件名）并让结算页持有到「返回选歌」才放。
2. **16d 的重开音效计数口径太松，三处用例偶发红**：`tests/16d-restart-loader.spec.ts:49` 把时长 0.17–0.19 s 的任何 `AudioBufferSourceNode.start()` 都当重开音效，而 `src/audio/ui/uiSamples.ts:65,66,102,114,129` 有 5 条 UI 样本正好 180 ms。读数多 1 的现象：:433（`:452`，期望 1 读到 2，基线 `25303743` 10 轮红 6 次）、:257（`:263`）、48m :88（同一口径）。产品侧只有 `PlayerLoader.svelte:488` 一处播重开音效（官方 `PlayerLoader.cs:406` 在 `OnResuming` 里播一次）。是 UI 音混入还是真的响了两次，没有在失败现场核实；建议开测试票把计数改成按「是重开音效的那一个样本」认（例如给合成兜底样本一个独有的时长）。
3. **36c 用例 7（DPR 2）基线红**：`tests/36c-gameplay-framebuffer.spec.ts:244`，两个 DPR 都出现过，同一个报错，本票前就存在。

## 证据索引（`c-play5/49f/`）

- 先红 / 改后：`red-remote-25303743.txt`、`remote-new1.txt`、`remote-new3.txt`、`remote-gc-green.txt`（回收用例后 ×3 27/27）、`unit-green-playTrackCache.txt`。
- 变异：`remote-mut-esc.txt`（`f7704ff6`，7/7 全绿，证明原用例拔不掉释放）、`remote-gc-mutA.txt`、`remote-gc-mutB.txt`。
- 回归：`remote-regA/B/C.txt`、`remote-16d-new3.txt`、`remote-16d-fix-a/b.txt`、`remote-post-merge.txt`、`remote-final.txt`；基线对照 `remote-base16d.txt`、`remote-16d-base3.txt`、`remote-16d-base-b/c.txt`、`remote-base36c.txt`、`remote-36c-base5.txt`、`remote-36c-new5.txt`；集成分支对照 `remote-ctl-a.txt`。
- 本机读数：`probe-after-local-gpu.txt`（逐次 + 汇总）、`probe-after-table.txt`、`probe-49f-play5.spec.ts.txt`、`mk49f-audio.mjs.txt`。
- check 与 impeccable：`check-tail20-864b8131.txt`、`check-tail20-49780b12.txt`、`impeccable-*.json.txt`、`impeccable-status.txt`。
- 变异提交（`f7704ff6`、`1b92d036`、`668885c5`）在临时分支上，分支已删，不入库；每个都只删一行 `playTrackCache.release()`（A / `f7704ff6`：`App.svelte` 的 `handleBackToSelect`；B：再加 `Gameplay.svelte` 卸载处的 `if (!restartHandedOff) playTrackCache.release()`）。

# c-tests2 收尾报告（164、165）

分支 `impl/c-tests2`，基于集成分支 a7bba3bb。只改测试：`tests/140-perf-round3.spec.ts`（164）、`tests/28b-2-music-duck.spec.ts` 与 `tests/helpers/musicDuck28b.ts`（165）。证据在 `c-tests2/164/`、`c-tests2/165/`。

## 164：140 B 分冷暖两档

**核对**：brief 成立，一处措辞不符。brief 写「进选歌页时塞 150 ms 主线程任务」，但 140 B 量的是主菜单出现之后（含设置页空闲预挂载）的长任务，不进选歌页；人造缺陷照 B 的场景塞在主菜单出现后 500 ms。142 的口径（`tools/local/README.md`「量长帧先分冷暖」、`close-2026-11-14/c-raster.md`）确认：`--repeat-each` 每轮是新浏览器，读到的是冷档。

**改法**：B 在同一个 Chromium 里连走两遍（新上下文各一份）：第 0 遍冷档只写 annotation（`B-cold`）与 `B-menu-longtasks-cold.json`，不约束；第 1 遍暖档断言仍是 `< 100 ms`，没有放宽。冷暖两遍都收页面错误。

**验收**
- 远端 ×20（`ede6a2ad`，`164/remote-x20-green.txt`）：20/20 绿。读数（`remote-x20-green.json` 的 annotations）：冷档最长 64–97 ms（原判据 100 ms 的界只剩 3 ms 余量，这就是原来偶发红的来源），暖档 0–65 ms。
- 人造缺陷（`164/inject150.diff`，主菜单出现后 500 ms 一个 150 ms 忙等，临时分支 `5704c8f9`）：×3 全红，红在暖档断言，`暖档：…长任务：[{"start":4174,"dur":150}]`（`remote-inject150-red.txt`）。
- 这一轮没有再现原来的 >100 ms 冷档红（冷档最大 97 ms），所以「冷档那一下就是当初的红」仍是 142 的结论加上读数分布的推断，没有这次的直接复现。

## 165：28b-2 渐回判据随实测读数走

**核对**：brief 成立，但机制与票面「没跟着读数间隔走」不完全一样，先量清楚再改。

1. 给采样器临时加了钩子调用前后的页面时钟（后又撤掉）：钩子一次调用 ≤ 0.8 ms，所以不是主线程在三次属性读之间被抢占。
2. 远端 340 次渐回的原始读数（`OW_ARTIFACT_DIR` 下 `E2/E3-samples-r*.json`）：
   - 钩子里 `gain.value`、`frequency.value`、`currentTime` 各取音频线程「最近一块」渲染的值，两块之间差一个渲染量子（128 帧，2.9 ms）；`ctxSec` 的相邻差全是 2.9 ms 的整数倍。
   - `cutoffRelation` 的偏离恰是「该点斜率 × 一个量子」：最陡处 21749 × 6.25 Hz/s × 2.9 ms ≈ 395 Hz，原界 435 Hz 只高 10%，实测最大 382 Hz，历史上那次 764 Hz 是两个量子。一个量子的错位扣掉后剩余 ≤ 5 Hz。
   - 起点估计的 spread 健康时 ≤ 3 个量子（实测最大 8.8 ms），原界 0.06 s。那次 0.061 s 在本轮 300 次远端、20 次本机 16 进程里没有再现，机制没查明；用「一条读数对不上不算形状错」的离群计数兜住，写明了这是兜底（见下）。
3. 本机 16 个忙等进程下 ×10（`local-burn16-before.txt`）19/20，红的是第四条断言：窗口时长 1.21 s > 0.95，窗口末条读数被主线程堆积推迟（读数间隔最大 700 ms）。同一个根（界没跟着读数间隔走），一并改。

**改法**（`tests/helpers/musicDuck28b.ts` 的 `analyzeArrivalRamp` 加字段，spec 的 `expectArrivalRamp` 换断言）
- `skewSec` = max(2 个渲染量子 5.8 ms, 本窗口实测的最小读数间隔)：读数被负载拉稀时随之放大，不固定 vsync 源的原则。
- 截止：每条读数的偏离扣掉「该点斜率 × skewSec」，剩余 ≤ 109 Hz（0.5% 量程，`cutoffExcessHz`）。原来的 `cutoffRelationWorstHz` 留作消息里的原始值。
- 起点一致：偏离中位数超过 20 ms + `skewSec` 的读数不超过 max(1, 10%) 条（`startOutliers`）。形状错时偏离的是一大片。
- 窗口时长上界：`0.6 s + 0.08 + 最后一个读数间隔 + max(0, −startLead)`，取代写死的 0.95；下界 0.4 不动。
- 另给 E2/E3 加了把渐回窗口原始读数写进 `OW_ARTIFACT_DIR` 的 `dumpSamples`（远端 队列 跑完拉回，之后要复盘读数用）。

**验收**
- 离线重放（`165/replay-output.txt`、`replay165.tmp.mts.txt`）：360 次真实读数新判据 0 红；对同一批读数做人造变形：渐回 1.2 倍时长 352/360 红，0.5 倍 334/360，整体晚 0.15 s 277/360（落在读数稀的负载批里分辨不出，同 156 的取舍），截止曲线 1.5 倍时长 360/360，截止晚 20 ms 359/360、晚 50 ms 360/360。
- 远端真实构建的人造缺陷（`165/mutA.diff`、`mutB.diff`，临时分支），×10 即 20 条：
  - mutA 渐回 `restoreDuration` 800 → 1200（1.5 倍）：20/20 红，19 条红在「起点互相一致」，1 条红在窗口时长（`remote-mutA-2.txt`）。
  - mutB 只把低通的恢复时长拉到 1.5 倍：20/20 红，全部红在截止判据，原始偏离 3504–3583 Hz（`remote-mutB-2.txt`）。
- 远端 ×20（`4e8812b5`，`remote-final-2.txt`）：40/40 绿。改前同条件基线 ×20（`remote-base-2.txt`，`<pruned>`）40/40 绿，没有抓到当初的红，所以「远端高负载」没有单独复现。
- 本机 16 个忙等进程 ×10（`local-burn16-after.txt`，忙等进程跑完按 PID 结束，核对无残留）：20/20 绿（改前 19/20）。
- 远端大样本（`remote-diag-2.txt`，×100，200 条）全绿，用来取读数分布。

**限制，要交给 leader 知道**
- 0.061 s spread 没有再现，机制不明；「允许 1 条离群」是兜底，不是原因修复。如果它再出现且离群条数 ≥ 2，那是新信息。
- 读数稀到只有 4–5 条估计时，离群容许仍是 1 条。
- 远端「16 个忙等进程」没有做：忙等配方是本机的，远端是 Linux 且槽位共享；远端的负载是同时占满的 6 个槽位。16 个忙等进程只在本机跑了。

## 检查
- `npm run check` 退出 0，9704/9704（`c-tests2/check-tail20.txt`，并入最新集成分支后见返回）。
- 受影响面：只有 `tests/140-perf-round3.spec.ts` 的 B、`tests/28b-2-music-duck.spec.ts` 的 E2/E3 与 `tests/helpers/musicDuck28b.ts`。`musicDuck28b.ts` 另被 `tests/43y-songselect-resume-keeps-filters.spec.ts` 引用（只用 `installDuckSampler`、`duckSamples` 等，采样器与 `DuckSample` 形状与改前逐字相同），回归里带上。
- 没有改 `.svelte`/CSS，不适用 impeccable 与截图三轮。

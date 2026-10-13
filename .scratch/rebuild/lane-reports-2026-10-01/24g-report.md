# 24g 关票报告（2026-10-13）：D-B Wind Up 回归用例在本机确定性红

> 票面：[`issues/24g-db-windup-local-red.md`](../issues/24g-db-windup-local-red.md)（DEBTS **D94**）。
> 诊断与修复：sonnet 子 agent（15:06–15:50，起点 `45db11a`）。审查、复核、报告：leader。证据在 [`24g-evidence/`](24g-evidence/)。

## 结论：不是泄漏，是判别线压在本机的噪声里

只改测试，`src/` 零改动。

- `lat` 的构成（38 次运行回归，AS / WU 各 342 个样本）：`lat − 原生 outputLatency = a + b·(s·r)`，`a` = −0.4 / −3.5 ms，`b` = 1.01 / 1.02，相关系数 0.94 / 0.89。`s` 是采样时刻距上一帧的间隔，`r` 是当时速率（[`stats-summary-38runs.txt`](24g-evidence/stats-summary-38runs.txt)）。`a` 不为正，说明延迟本身不随速率缩放，速率只放大 `s` 这一项。
- 本机两项都比云端大：原生 `outputLatency` 48–72 ms（云端注释记的是约 32 ms），rAF 帧间隔 31.3 ms（云端假设 16.7 ms）。噪声上沿因此落在 95–107 ms，正好压在旧线 100 上。
- **不翻转也会红**：E2 / E2b 把覆写保持在原生值，26 次里 5 次播放中途就有样本 ≥ 100，最大 106.4。全部 38 次无泄漏运行里 11 次越线（AS 6/19、WU 5/19），最大 106.7。AS 在门禁里那次绿是运气。
- **产品没泄漏**：E3 翻转到 500 ms，播放中途最大仍是 106.7，没有任何样本 ≥ 300；暂停恢复后读到 495–541 ms。
- E4（导出 10-07 的树对照）没跑：E2、E3 已经足以判定。

## 改了什么

`tests/24d-clock-interpolation.spec.ts`，只动 D-B 探针与它的两条用例（+67/−27）：

- 翻转前后共用一个 `clickThroughSampling`，两段的采样节奏逐字相同。
- `latFloor` = 翻转前 12 个样本的最小值。噪声只在真实延迟之上单向叠加，抬不走下沿，所以基线取下沿。
- 翻转值 = `latFloor + 400`（`DB_FLIP_STEP_MS`），判别线 = `latFloor + 200`。播放中途 `max(lat)` 必须低于线，暂停恢复后必须高于线。线随本次运行实测的延迟平移，不再依赖哪台机器的常数。
- 余量（38 次运行）：无泄漏一侧，翻转后 `lat − latFloor` 最大 58.5 ms，不翻转时恢复后那次读数最大 62.4 ms（n = 26），离线至少 137 ms；泄漏一侧，恢复后 `lat − latFloor` 至少 395 ms，离线至少 195 ms（[`margins-summary.txt`](24g-evidence/margins-summary.txt)）。
- 失败消息打出基线下沿、翻转值、判别线与前后两段全部样本。
- 注释写明推导、样本量、余量，以及「把 100 抬成更大的常数」为什么不行（与当初 80 → 150 那次是同一个错误）。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 拔线（实现方）：`setRate()` 播放分支里重新调 `refreshOutputLatency()` | 两条都红在播放中途：AS 样本 455–494.3 对判别线 263.8，WU 461.5–500 对 261.1（[`mut-run.txt`](24g-evidence/mut-run.txt)） | 直接 |
| 拔线（leader，另一条泄漏路径）LM1：`statechange` 确认到的候选在播放中途也当场写入 | 两条都红在播放中途：AS 样本 461.6–490.6 对线 264.0，WU 473.0–511.5 对线 270.1（[`leader-mutation-lm1.txt`](24g-evidence/leader-mutation-lm1.txt)） | 直接 |
| 恢复后的判别力：副本里跳过暂停恢复 | 两条都红在恢复后那条：AS 71.7 对 264.8，WU 62.7 对 261.6（[`nores-run.txt`](24g-evidence/nores-run.txt)） | 直接 |
| 稳定性：实现方 `--repeat-each 10 -g "D-B"` | 20/20（[`r10-run.txt`](24g-evidence/r10-run.txt)） | 直接 |
| 稳定性：leader ×5 | 10/10（[`leader-db-x5.txt`](24g-evidence/leader-db-x5.txt)） | 直接 |
| 整份 `24d-clock-interpolation.spec.ts` | 14/14，含门禁基线里红的 D-B WU（[`whole-run.txt`](24g-evidence/whole-run.txt)） | 直接 |
| `npm run check` | 退出 0，单测 2116/2116 | 直接 |

leader 在 LM1 那次的日志里还看到一个直接旁证：WU 翻转**前**的样本里就有 113.1 ms，旧的 `< 100` 线在根本没翻转时就会被噪声顶破。

leader 跑 ×5 之后只改了注释里一句归因（见下节），代码字节不变。

## leader 复核出的一处订正：31.3 ms 不是「无头配置」的属性

实现方注释写「rAF 帧间隔 31.3 ms，连 `about:blank` 也是，所以是这套无头浏览器配置的属性」，并说明没测不带 `--gpu` 的情况。leader 用 `about:blank` 上 150 帧分组测了一遍（[`leader-raf-probe.txt`](24g-evidence/leader-raf-probe.txt)）：

| 组 | 配置 | 渲染 | p50 |
| --- | --- | --- | --- |
| A | headless-shell，默认 | SwiftShader | 16.7 ms |
| B | `channel: 'chromium'` 无头 | Intel 核显 D3D11 | 31.3 ms |
| C | 同上 + GPU 参数（= `--gpu`） | RTX 4060 D3D11 | 31.3 ms |
| D | 同上，有头 | RTX 4060 D3D11 | 31.2 ms |
| E | C + `--disable-gpu-vsync --disable-frame-rate-limit` | RTX 4060 D3D11 | 17.6 ms |

有头也一样，核显也一样，关掉 vsync 就回去了。所以根因是这台机器上 Chromium 的 vsync 源只有约 32 Hz：两块 GPU 报的刷新率都是 165 Hz，交流电、平衡模式，机器上另有两个虚拟显示适配器，具体是哪块显示没有证实。spec 注释已改成这个说法，`CLAUDE.md`「本机 GPU 与视觉验证循环」补了一条。

## 残留与新登记

- **D101 → 02g**（新开）：其余 spec 有没有把 16.7 ms 帧间隔或云端的延迟量级写死在阈值里，没人查过；vsync 源是哪块显示、要不要在 GPU 启动参数里固定它，也待定。本机全量门禁目前除已登记的红之外是绿的，这是潜在的余量问题。
- 原生 `outputLatency` 为什么在 48–72 ms 之间按 8 ms 一档变化，没查。修复不依赖它（线随实测下沿平移）。
- 余量数字来自实现方的插桩副本（与正式用例同一采样节奏）；正式 ×10 运行不记录自己的余量。

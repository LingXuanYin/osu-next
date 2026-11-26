# 02h 报告：39c hyperdash 渐变用例在 seek 前重新播种（D191）

**状态**：✅ 2026-10-16 关闭，核销 D191。由 sonnet xhigh 实现，起点 `825eea7`。只改 `tests/39c-catch-gameplay.spec.ts`（+32/−3），`src/` 零改动。

**证据**：[`02h-evidence/`](02h-evidence/)。
- 最终的测试改动：`test-edit.diff.txt`。
- 读数来自各个 `*.json` 里 `hyper-chain-sample2-glow` 这条 annotation。
- leader 的复跑在 `leader/`。

## 结论

- `39c-catch-gameplay:2425` 样本 2 改为在第一次 seek 之前重新播种：
  - `installSeededMathRandom` 的初始化脚本多暴露 `window.__owSeedMathRandom`；
  - 新函数 `reseedMathRandom` 在 `pauseGameplay` 之后、第一次 seek 之前把序列重置到同一个种子。入口不存在时直接抛错。
- 种子 12345、前提断言和阈值（≥ 36）都没动。
- 改后 C 的发光回到 `localOffsetX = 50.58`，与 19g 定种子时记下的值相同。后面的 R 渐变断言重新起作用。

## 机制（探针的直接证据）

- 样本 2 页面在第一次 seek 之前调用 `Math.random` 11466 次，调用栈只有一条（`probe-count.log.txt`）：
  1. 19c 的预热 `SamplePlayer.warmRunSamples` 把断连音一起预热（`src/audio/SamplePlayer.ts:919-921`）；
  2. 这个夹具的皮肤没有 `combobreak`，走合成兜底：`#comboBreakUrl`（`:883-885`）→ `comboBreakFallbackUrl`（`:106-107`）；
  3. 兜底音色有一层 260 ms 的噪声（`:93-101`），噪声样本取自 `wavSynth.ts:85`。
- 11466 等于 0.26 s × 44100 Hz。
- 去掉预热后，seek 之前是 0 次（`probe-count-mutA.log.txt`）。
- seek 里另有 4 次，是 `computePositionInStack` 对 C 的两轮抖动。
- leader 开票时把消费者推断为 hitfinish、hitclap 的噪声，这一点被探针否定，票面与 D191 已经订正。

## 验证

| 项 | 结果 | 证据 |
| --- | --- | --- |
| 红（改前） | 红在前提断言 `:2599`，读数 29.17 | `red-before.*` |
| 绿（改后） | 通过，读数 50.58；R 实测 210，预测 210.5 | `green-after.*` |
| 变异 A：预热直接返回 | 绿，50.58 | `mutA.*` |
| 变异 B：起播前多调用 1000 次 | 绿，50.58。探针确认 seek 前是 12466 次，变异生效了 | `mutB.*`、`probe-count-mutB.log.txt` |
| 拔线：去掉重新播种 | 红，29.17 | `unplug.*` |
| 回归：整个文件 `--repeat-each 3` | 45/45，三次读数都是 50.58 | `regress-x3.*` |
| `npm run check` | 退出 0，单测 2612/2612 | `npm-check.log.txt` |
| leader 复跑：新构建，整个文件 | 15/15，读数 50.58 | `leader/rerun*` |

- 变异 B 第一版是空循环，被 Vite 的压缩删掉了。改成把结果写到 `window` 上以后才生效。第一版的日志留着，标明不作证据：`mutB-v1-eliminated-by-minifier.*`。
- 两个不敏感性变异都只在起播前加消耗，没有覆盖 seek 里的消费者。seek 里如果出现新的消费者，前提断言会照旧确定性地红，并写明原因。

## 边界

- 只在本机 `--gpu`（D3D11，RTX 4060）下跑过。

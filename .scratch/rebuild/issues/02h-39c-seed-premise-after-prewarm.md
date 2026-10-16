# 02h：39c hyperdash 渐变用例的种子前提，在 19c 加了起播前预热之后失效（测试地基，追加票）

**阻塞**：无。排在 36c 第二阶段 2b 之前：36c 的回归清单里有 `39c-catch-gameplay`，这条像素守卫要在 36c 改合成方式之前恢复。
**性质**：测试地基，只改 `tests/39c-catch-gameplay.spec.ts`，`src/` 不动。**起因**：DEBTS **D191**（2026-10-16 leader 关 43l 时，复跑查出）。

## 现象

`tests/39c-catch-gameplay.spec.ts:2425`（「hyperdash 渐变端到端守护」）在本机确定性地红，红在样本 2 的前提断言（`:2599`）：存活发光里离采样点最近的一条 `localOffsetX=29.17`，阈值 ≥ 36。

leader 的直接证据，日志都在 `rebuild/lane-reports-2026-10-01/43l-evidence/leader/`：

| 前端来源 | 结果 | 日志 |
| --- | --- | --- |
| `9ff16a9`（43g 关票） | 绿 | `bisect-39c-5ff7361.log.txt` |
| `ca5652f`（43p） | 绿 | `bisect-39c-565f676.log.txt` |
| `5cee306`（24f） | 绿 | `bisect-39c-fa1468b.log.txt` |
| `4c3f16e`（43j） | 绿 | `bisect-39c-6cc8d25.log.txt` |
| `32335ae`（19c 关票） | 红，29.17 | `bisect-39c-a687e22.log.txt` |
| HEAD `<pruned>`，不含 43l | 红 2/2，29.17 | `39c-2425-head.log.txt` |
| HEAD 副本，只把 `warmRunHitSamples` 改成直接 `return Promise.resolve()` | 绿 | `39c-2425-head-nowarm-probe.log.txt` |

前端都是用 `git archive` 导出的副本，测试取的是工作树里的版本；`39c-catch-gameplay.spec.ts` 自 `9ff16a9` 起没有改过。

## 机制

- 样本 2 用 `installSeededMathRandom`（`:2650`）在页面脚本执行之前把 `Math.random` 换成种子为 12345 的 mulberry32。这样 C 被 `computePositionInStack`（`src/modes/catch/CatchPlayfieldRenderer.ts:402-403`）抖开的位置就是确定的。
- 这个设计有一条前提，写在 `:2631-2633` 的注释里：seek 之前页面上没有别的 `Math.random` 消费者。
- 19c（`32335ae`）在起播之前预热本局的全部打击音（`src/screens/Gameplay.svelte` 的 `warmRunHitSamples`）。默认皮肤的打击音是运行期合成的，hitfinish 和 hitclap 里有噪声层（`src/skin/audio/hitSounds.ts:77,86`），噪声样本取自 `Math.random`（`src/skin/audio/wavSynth.ts:85`）。合成从懒加载提前到了起播之前，种子序列在 seek 之前就被消耗掉，C 落到了 29.17。
  - 预热是触发点，这一条有直接证据：上表最后一行。
  - 消耗种子的是噪声合成，这一条是推断，没有在页面里计过数。实现时用一次性探针数一下 seek 之前的调用次数和调用栈，结果写进报告。如果消费者不是噪声合成，先回报 leader。
- 产品没有问题：官方的随机源同样不带种子，合成用的噪声也不涉及 parity。失效的是测试的前提。

## 要做

1. **在 seek 之前重新播种，不再依赖 seek 之前的调用次数。**
   - 让 `installSeededMathRandom` 的初始化脚本同时暴露一个重新播种的入口，例如 `window.__owSeedMathRandom(seed)`。
   - 样本 2 在 `pauseGameplay` 之后、第一次 seek 之前调用它，种子仍是 `HYPER_CHAIN_S2_RNG_SEED`。
   - 原来的初始化时播种保留。
2. **改写 `:2618-2633` 的注释**：写明 19c 起 seek 之前已经有消费者（引上面的 `file:line`），所以改在 seek 之前重新播种。
3. **前提断言与阈值不动**（`HYPER_CHAIN_GLOW_CLEAR_MIN_OFFSET = 36`）。重新播种后读数应回到注释里记的 50.58 附近；读数写进报告。

## 验收

1. **红绿**：
   - 现在的工作树上红在 `:2599`，读数 29.17；
   - 改后绿，前提读数写进报告（JSON reporter 的 annotations 里有）。
2. **改后对 seek 之前的消费者不敏感**。都在 `mut-copy` 副本里做，每个都要绿：
   - 副本 A：去掉 19c 预热，即 `warmRunHitSamples` 直接返回；
   - 副本 B：在 seek 之前额外消耗一批 `Math.random`，例如在 `Gameplay.svelte` 起播处调用 1000 次。
3. **拔线**：去掉重新播种的调用，在现在的源码上必须红在 `:2599`。
4. **回归**：`tests/39c-catch-gameplay.spec.ts` 整个文件 `--repeat-each 3`，45/45；`npm run check` 退出 0。
5. **证据**放在 `rebuild/lane-reports-2026-10-01/02h-evidence/`，日志用 `*.log.txt`。

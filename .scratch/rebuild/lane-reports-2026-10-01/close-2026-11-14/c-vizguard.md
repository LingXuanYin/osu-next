# c-vizguard：271 logoVisualiser 速度护栏改成确定性判据

分支 `impl/c-vizguard`，基于集成分支 3a5c030d。

## 271

### 核对

brief 的说法成立：`src/screens/menu/logoVisualiser.test.mts` 原最后一条 267 用例用 `performance.now()` 量 FFT 与逐点 DFT 的单次耗时，要求 `fftMs * 50 < dftMs` 且 `fftMs < 1`。机器忙时比值掉到 46 倍就红。性能的真实门槛在 e2e `tests/267-logo-visualiser-cost.spec.ts`，单测里不需要墙钟。

### 改法

- `logoVisualiser.ts`：加模块级蝶形计数 `fftButterflyCount()`，在 FFT 每个分块上 `+= half`（每次调用共 (n/2)·log2 n），不参与任何输出。
- `logoVisualiser.test.mts`：删掉墙钟用例，换成 `271：FFT 的运算量是 O(n log n)`。对 n = 64、512、2048 预热后各调一次，断言：
  1. 蝶形次数恰好 (n/2)·log2(n)；
  2. 调用期间 `Math.sin` / `Math.cos` 调用数为 0（窗与旋转因子都在预计算表里）。
- 先红：计数钩子不存在时用例无法通过（import 缺失）；接线前即红，由 tdd 先红满足。

### 人为缺陷验证（验收一）

把 `spectrumAmplitudes` 临时改成逐点 DFT（O(200·n) 次 sin/cos），单测结果：`pass 28 / fail 1`，红在
`AssertionError: n=64：蝶形次数应为 (n/2)·log2(n)`。改回后 29/29 绿。（对拍用例在这个缺陷下仍绿，因为输出数值本来就一致，所以速度判据必须独立存在。）

### 回归

- `node --import ./src/i18n/unitTestLocale.mts --test src/screens/menu/logoVisualiser.test.mts`：29/29。
- 受影响面：只有这个单测文件与 `LogoVisualiser.svelte` 对 `spectrumAmplitudes` 的调用（输出未变）。e2e `tests/267-logo-visualiser-cost.spec.ts` 不受影响（计数器每次调用只加 log2 n 次整数加法）。
- 无 `.svelte` / CSS 改动，不跑 impeccable、不做截图。

### `npm run check` ×5

见文末。

本机连续 5 次完整 `npm run check` 全部退出 0（`c-vizguard-evidence/check-x5-summary.txt`：run 1-5 rc=0）；第 5 次末尾 20 行在 `c-vizguard-evidence/check-5-tail.txt`。
交付时集成分支仍是 3a5c030d，没有需要并入的新提交。

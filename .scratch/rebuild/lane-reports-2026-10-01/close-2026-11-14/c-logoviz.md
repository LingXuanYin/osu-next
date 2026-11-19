# c-logoviz：267 主菜单 logo 可视化去掉主线程自算 DFT

分支 `impl/c-logoviz`。证据在 `c-logoviz/267/`。

## 267

### 核对

- 票面说法成立：`src/screens/menu/logoVisualiser.ts` 的 `dftAmplitudes()` 对 512 点时域采样算 200 个 bin 的逐点 DFT（O(200×512) 次 sin/cos），每 50 ms 在 rAF 回调里跑一次。改前取样回调耗时远端中位数 8.00 ms（票面 8–18 ms）。
- 官方 `LogoVisualisation.cs:153` 读音轨现成的频谱（BASS FFT512，Hann 窗，每 bin 值域 0–1）。

### 走过两版，最终版是第二版

1. 第一版（已撤）：按 brief 改读 `AnalyserNode.getFloatFrequencyData()`，由 dB 换算线性幅值。耗时降到 0.20 ms、远端回归 97 passed + 1 偶发红，但 AnalyserNode 的窗是 Blackman（规范写死），官方是 Hann，白噪声每 bin 读数高约 7.3%，比改前离官方更远。leader 裁定退回。
2. 第二版（最终，提交 `666d4b1b`）：仍读 `getFloatTimeDomainData()` 的时域样本，在主线程做 Hann 窗 + 基 2 FFT。窗、归一化（2/Σw）、分箱都照改前的 DFT，也就是照官方。

### 改动（最终版）

- `logoVisualiser.ts`：`dftAmplitudes()` 换成 `spectrumAmplitudes()`。预计算表（Hann 窗、位反转、旋转因子）按窗长缓存，就地迭代 FFT。窗长必须是 2 的幂（Web Audio 要求 `fftSize` 是 2 的幂，jukebox 设 512）；不是则抛 `RangeError`（消息用英文，全仓 CJK 字面量棘轮不让中文进字符串）；长度 0 返回全零。
- `LogoVisualiser.svelte`：只改函数名与注释。
- `jukebox.ts` 与 `jukebox.test.mts` 与改前相同（只有一处注释改了函数名）；`smoothingTimeConstant` 那条第一版的改动已撤，时域读数不受它影响。
- 单测 `logoVisualiser.test.mts`：存量 6 条 `dftAmplitudes` 用例改名保留；新增 5 条：
  - 对拍：改前的逐点 DFT 原样搬进测试当参照物，FFT 与它对同一组信号对拍，误差上限 `FFT_VS_DFT_TOLERANCE = 1e-9`（绝对误差，输出值域 0–1）。信号：白噪声 8 组、bin 对齐 bin 10 / 199、非 bin 对齐 440 Hz@44.1k 与 1234.5 Hz@48k、多频叠加、直流、冲激、满幅方波；另有窗长 8 / 64 / 256 / 1024 / 2048。
  - 非 2 的幂抛错。
  - 不改写输入、连续调用结果一致。
  - 耗时量级护栏：FFT 比 DFT 低两个数量级以上，且单次小于 1 ms。
- 误差实测：50 帧白噪声（512 点）FFT 与逐点 DFT 最大绝对误差 2.4e-15；单次 FFT 约 11 µs（探针 `fft-vs-dft-error.probe.mts.txt`）。上限 1e-9 比实测松六个数量级，比 Float32 输入本身的量化（约 6e-8）严一个数量级以上，仍抓得住窗函数、归一化、bin 错位、符号约定这类真实缺陷。

### 先红

- 用例 `tests/267-logo-visualiser-cost.spec.ts`（提交 `483bcc27`，判据不变）：包一层 `requestAnimationFrame`，加分析器读方法的探针，凡读过 `fftSize === 512` 分析器的 rAF 回调记墙钟耗时；收满 30 次，要求中位数小于 2 ms、p90 小于 5 ms。
- 改前（远端 4090 D，`red-remote.txt`）：median 8.00 / p90 8.10 / max 11.10 ms，红。
- 改后 ×3（远端，`green-x3-remote.txt`，提交 `666d4b1b`）：median 0.20 / 0.20 / 0.20，p90 0.30 / 0.30 / 0.30，max 0.60 / 0.30 / 0.30 ms，3 passed。
- 计时器精度 0.1 ms，所以读数是 0.2；单测里测到单次 FFT 约 11 µs。

### 回归（远端 RTX 4090 D，提交 `666d4b1b`，已含集成分支最新 `2ff74854`）

清单 9 个 spec：05b-menu-kiai-visualiser、05b-r11-blend-additive、05b-r11-d28-arms、05b-main-menu-overlay-gating、05b-main-menu-routing、117-main-menu-ux、05e-shared-logo-handoff、43j-logo-fade-additive、49w-logo-focus-handoff。结果 96 passed，0 failed（`regression-remote.txt`）。含 05b 系与 117；05b 里用 bin 对齐纯音校条长比的用例（BAR_RATIO，容差约 2%）通过，说明窗与归一化与改前一致。

### 其他

- `npm run check` 退出 0（末尾 20 行 `c-logoviz/267/check-tail.txt`）。其间被全仓 CJK 字面量棘轮拦过一次，原因是 `RangeError` 消息里的中文，已改英文。
- impeccable `detect --json src/screens/menu/LogoVisualiser.svelte`：`[]`。
- 截图：最终版的输出与改前在浮点误差内相同，标记和样式都没动，所以没有重拍。第一版的两张截图属于已撤的路线，已从证据里删掉。
- 本机 e2e：只在第一版时跑过一条临时截图 spec（已删除）；最终版的浏览器回归全部在远端。
- 集成分支 `2ff74854` 已并入（与本票文件无重叠，无冲突）。

## 旁支

- `tests/05b-menu-kiai-visualiser.spec.ts:780` 偶发红：第一版回归里红过一次（读 2.73 px，期望 6.37 px），基线单跑与 ×5 都通过，最终版回归里也通过。leader 已说由他开票（269），这里不再展开。

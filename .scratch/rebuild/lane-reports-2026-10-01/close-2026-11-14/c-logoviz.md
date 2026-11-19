# c-logoviz：267 主菜单 logo 可视化改读 AnalyserNode 原生 FFT

分支 `impl/c-logoviz`，基于集成分支 `39287935`。证据在 `c-logoviz/267/`。

## 267

### 核对

- 票面说法成立：`src/screens/menu/logoVisualiser.ts` 的 `dftAmplitudes()` 对 512 点时域采样算 200 个 bin 的 DFT（O(200×512) 次 sin/cos），每 50 ms 在 rAF 回调里跑一次。官方 `LogoVisualisation.cs:153` 读音轨现成的频谱。
- 旁证：改前取样回调耗时远端实测中位数 8.00 ms（票面 8–18 ms）。
- 历史包袱：之前两轮试 `getByteFrequencyData()`（`/255` 量级错）与 dB 换算（`maxDecibels` 天花板）留过缺陷。这次的做法与那两轮不同：Float 版不钳位，窗函数与归一化按 Web Audio 规范推导，再用真实 Chromium 里的现成用例标定（见「标定」）。

### 改动

- `logoVisualiser.ts`：新增 `analyserDbToAmplitudes(frequencyDb)`（dB → 线性，÷ Blackman 相干增益 0.21，取前 200 个 bin，NaN / -Infinity 读成 0）；删掉 `dftAmplitudes()` 与 Hann 窗函数（生产代码里不再有消费者）。
- `LogoVisualiser.svelte`：`readTemporalAmplitudes()` 改读 `analyser.getFloatFrequencyData()`，缓冲区长度 `frequencyBinCount`。
- `jukebox.ts`：`#ensureAnalyser()` 加 `smoothingTimeConstant = 0`（默认 0.8 会跨读数平滑，读数落后、峰值被抹平；官方 BASS FFT512 每次读都是当下一窗）。时域读数不受影响，侧翼闪光读的是另两个分析器，不受影响。
- 单测 `logoVisualiser.test.mts`：旧的 `dftAmplitudes` 测试换成对拍测试。参照物是测试里的 Hann DFT（改前实现原样）和按 Web Audio 规范建模的分析器 dB。`jukebox.test.mts` 加 `smoothingTimeConstant = 0` 一条。

### 与改前的数值差异（刻意接受，需要知道）

`AnalyserNode` 的窗函数不可配置，用 Blackman（alpha 0.16）；BASS 官方是 Hann。bin 对齐单频的峰值逐位一致（单测 1e-5 内，远端真实 Chromium 里 05b 的 BAR_RATIO 用例容差 2% 通过）。白噪声每 bin 平均读数高约 7.3%（噪声等效带宽之比，单测断言 5%–10%）。Blackman 主瓣更宽（±3 bin，Hann ±2）、旁瓣更低。想要逐位 Hann，只能回到自算 FFT（512 点基 2 FFT 约几十微秒，不需要 DFT 的 O(N·200)）；本票按 brief 走原生分析器，没有那样做。

### 先红

- 用例：`tests/267-logo-visualiser-cost.spec.ts`（提交 `483bcc27`，只含 spec）。
- 判据与实现无关：包一层 `requestAnimationFrame`，加分析器读方法的探针；凡读过 `fftSize === 512` 分析器的 rAF 回调，记它的墙钟耗时（不管读的是时域还是频域）。收满 30 次，要求中位数 < 2 ms、p90 < 5 ms。
- 改前（远端 4090 D，`red-remote.txt`）：median 8.00 / p90 8.10 / max 11.10 ms，红。
- 改后（远端，`green-remote-chunk1.txt`）：median 0.20 / p90 0.30 / max 0.30 ms，绿。
- 单测的红：先写测试时 `analyserDbToAmplitudes` 未导出，`node --test` 整个文件失败；实现后 117 条全绿。

### 标定（真实 Chromium）

`05b-menu-kiai-visualiser.spec.ts` 的「条长比 BAR_RATIO」用例用 bin 对齐纯音（13781.25 Hz，44.1k 与 48k 都落在 bin 中心）、容差 gap/3 ≈ 2.5 px（约 2%），走真实音频到屏幕条长。改后远端通过，说明 Chromium 的 AnalyserNode 归一化（Blackman、幅值 ÷ fftSize）与模型一致，0.21 的系数不需要另调。

### 回归（远端 RTX 4090 D，提交 `58fdda62`）

清单 12 个 spec：267、05b-menu-kiai-visualiser、05b-r11-blend-additive、05b-r11-d28-arms、05b-main-menu-overlay-gating、117、140、155、223、05e、43j、49w。

- 结果：97 passed、1 failed。
- 那条红是 `05b-menu-kiai-visualiser.spec.ts:780`（主菜单条宽，读 2.73 px，期望 6.37 px）。该用例不导入音频，只量几何，与本票无关。
- 判为偶发：集成分支基线 `39287935` 单跑通过；本提交 ×5 全绿（`flake-baseline-39287935.txt`、`flake-rerun-x5.txt`）。
- 读数疑似 logo 直径还没停稳（见「旁支」）。

### 其他

- `npm run check` 退出 0（末尾 20 行 `c-logoviz/267/check-tail.txt`）。
- impeccable `detect --json src/screens/menu/LogoVisualiser.svelte`：`[]`。
- 截图：改的是数据来源，没有改标记和样式。主菜单 kiai 下宽带噪声与 440 Hz 纯音各一张（`c-logoviz/267/shots/`），亲眼看过：噪声是起伏的毛刺环，纯音是少数几个 bin 抬起的长条，与改前行为一致；条形几何与观感没动，所以只做了一轮目视，没有做三轮。
- 本机 e2e：只用 `node tools/local/e2e.mjs c-logoviz 42721 --gpu` 跑了一条临时截图 spec（2 passed，已删除，不入库）；其余回归都在远端。

## 旁支

- `tests/05b-menu-kiai-visualiser.spec.ts:780` 偶发红（远端读 2.73 px，期望 6.37 px）：`collapseMainMenu` + `waitForLogoSettled` + `holdLogoMotion` 之后量到的条宽对应 D≈174，不是 Initial 态的 D≈405，像是量的时候 logo 仍在 Intro 交接途中。本票基线与 ×5 都没复现，证据在 `c-logoviz/267/`。不改。

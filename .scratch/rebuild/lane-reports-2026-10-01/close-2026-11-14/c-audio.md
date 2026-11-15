# c-audio 段报告：63 音乐压低 / 载入屏扫频的低通不贴近奈奎斯特、不断开重接

分支 `impl/c-audio`，基于集成分支 `c72fce69`。产品与用例在 `9bab7cfb`。先并入集成分支 `69070b08`（合并提交 `fdf267ca`，远端回归在这个提交上跑），交付前再并入 `824cc0ce`（合并提交 `3f5b11fb`，只带进 43q 用例与报告）。证据在 `c-audio/63/`。

## 结论

63 做完，按 brief 照 c-meas V5 修：低通常驻；不生效时把截止停在恰为 sampleRate / 2；扫频值夹到 0.45 × sampleRate。`trackFilters` 的进场 / 退场与载入屏扫频一并处理。

| 验收项 | 结果 |
| --- | --- |
| 先红：E9 负载 ×10（本机） | 改前 **7/10 红**，中位 2.308，最大 177.8（一次奈奎斯特爆发） |
| 改后：E9 负载 ×10（本机） | **10/10 绿**，中位 1.028，最大 1.592 |
| E7 / E8 / E9 ×10（远端，合并提交 `fdf267ca`） | 30/30；E9 无负载中位 1.274、最大 1.628 |
| 28b-2 整份 + 16b + 28e + 43y（远端，`fdf267ca`） | 26/26，无新增红 |
| 单测：停车态截止恰为 sampleRate / 2 | 44.1 kHz 断言 22050、48 kHz 断言 24000；高通断言 0 |
| 恒等截止（OfflineAudioContext 逐样本） | lowpass@sr/2 与 highpass@0 逐样本恒等，扫频后停车也恒等；**只在 Chromium 上验证过** |
| `npm run check` | `9bab7cfb` 9405/9405；并入后 `fdf267ca` 9415/9415，退出 0 |

## 核对（brief 与代码、官方源码、c-meas 取证）

- **机制**：先红那 10 次（下面「先红」）里最大的块都在两处：t ≈ 1.6–2.2 s（恢复扫频末段到摘除）和 t ≈ 0.23–0.40 s（接上低通、开始下压）。这与 c-meas F1 / V4 一致。#6 的 177.8 倍是纯奈奎斯特爆发，峰值 1.169，正常信号峰值约 0.18。
- **brief 说「waitDuckSettled 判据随夹值调整（截止上限不再是 22048）」**：只对了一半。照 V5 做，停车后读数是 sampleRate / 2 = 22050 ≥ 22048，原判据最终也会满足（c-meas 的 V5 ×10 用的就是没改的 helper）；「不再是 22048」是 V4 的情形。V5 下真正受影响的是一段时间：恢复曲线走完时停在夹值 19845，要等下一次 50 ms 轮询才停车。原判据把这段也算进 E2 / E3 的渐回窗口，窗口要延到停车，会碰到 0.95 s 的上限；E2 / E3 的「截止 = 300 + 21749 × 音量」关系在 19845 以上也不再成立。所以改的是 `tests/helpers/musicDuck28b.ts` 的 `isSettled`：截止 ≥ 0.45 × 44100 − 1 即算回到不压低（:83-84）；截止—音量关系改按区间 `[min(m, 19845), m]` 算（:136-162）。
- **官方**（`pinned-b11b274d`）：`osu.Game/Audio/Effects/AudioFilter.cs:87-93` 低通 `Cutoff >= 22049` 就 `ensureDetached()`，:88 的注释是 "Workaround for weird behaviour when rapidly setting fCenter of a low-pass filter to nyquist - 1hz"；:97-103 高通 `Cutoff <= 1` 同样摘除。`PlayerLoader.cs:634-639、668-669` 的曲线本身不变。
- **恒等截止**：c-meas 的依据是 Chromium `Biquad::SetLowpassParams`（归一化截止为 1 时 b0 = 1，其余系数为 0）。本段另用 OfflineAudioContext 逐样本量了一次，见「改后」的恒等探针。**只在 Chromium 上验证过**（本机 Windows 与远端 Linux 都是 Chromium）；Firefox / WebKit 没测。
- **16b 的约束**：`tests/16b-loader-audio.spec.ts:166-167` 断言挂接时第一次赋的值是 22049 / 1，所以 `trackFilters` 挂接时的初值没改成恒等值。挂接和排进场曲线在 `loaderSweep.ts:54-56` 同一段同步代码里，曲线马上盖住这个初值。16b 另有两处（:335、:454）要求滤镜离开链路那一刻低通 ≥ 20 kHz、高通 < 20 Hz。正常路径下离开时两个滤镜已经停在 22050 / 0（单测断言了这一点）。

## 做法（`9bab7cfb`）

- `src/audio/paramCurve.ts:40` 新增 `holdParamValue(param, now, value)`：先 `cancelScheduledValues(now)`，再用 `value` setter 赋值。用 setter 是因为读数要立即变成新值：duck 钩子和 16b 的摘除探针都在同一个任务里读。
- `src/audio/musicDuck.ts`：
  - 低通建好就常驻在 `input → lowpass → output` 上，不再断开重接；初值是恒等截止 sampleRate / 2（:241-247）。
  - 截止要压到直通以下时置 `lowpassActive`，曲线值夹到 0.45 × sampleRate（:271-272，`scheduleTransition` :201）。
  - 「摘掉」改为停车，两个条件都满足才停：截止曲线已经走完（`hasEnded` :184），并且目标值已直通（:277-283）。曲线还在走时不停：这时取消排程，如果渲染线程恰好在取消和赋值之间算了一个量子，参数会落回上一个事件的值，也就是 300 Hz。
  - 钩子的 `lowpassAttached` 现在的含义是「低通在生效」（:292）。
- `src/audio/trackFilters.ts`：
  - 低通进场、退场曲线夹到 0.45 × sampleRate（:81-103、:307、:327）。
  - `detachSettled` 把走完的滤镜停到恒等值（低通 sampleRate / 2、高通 0，:332-346）。两个都停了，整条链才离开链路（`#rewire` :372-388：拓扑不变就不碰任何边）。
  - 已停的高通不再排退场曲线。直通判据仍按官方 22049 / 1 的整数口径。
- `src/screens/loader/loaderSweep.ts`：只改注释，调用不变。
- 已知偏离（brief 写明）：官方在 22049 摘除效果，本仓停在恒等截止、不摘。可闻结果相同：恒等滤波下输出逐样本等于输入（下面的探针）。

## 先红

- **单测**（实现之前跑）：
  - `musicDuck.test.mts` 17 条里 6 条红：常驻、恒等截止 22050、夹值 19845、走完才停车、48 kHz 下 24000 / 21600、静音时不碰节点。证据 `red-unit-musicDuck.txt`。
  - `trackFilters.test.mts` 等 64 条里 8 条红：进场 / 退场夹值、高通停到 0 且不重接、两个都停才离开链路且离开时读数是恒等值、已离开后 `detachNow` 不碰边、48 kHz。证据 `red-unit-trackFilters.txt`。
- **E9 负载 ×10**（本机 `--gpu`，D3D11 / RTX 4060 Laptop，16 个忙等进程）：
  - 跑的是改前产品，src 与 `c72fce69` 逐文件相同（构建自副本 `--from`）；E9 判据已收紧到 ≤ 2 × 基线。
  - 结果 **7/10 红**：比值依次为 3.542、1.675、3.228、1.145、3.137、**177.784**、2.238、2.378、2.056、1.910；中位 2.308，> 2.0 七次，> 3.0 四次。
  - 基线 maxDiff 0.01128（44.1 kHz 下 440 Hz 正弦）。
  - 证据 `red-e9-load-x10-summary.txt`、`.json`、`-run.txt`。

## 改后

- **单测**：实现后上面红的 14 条全绿；相关 6 个文件共 64 条全过（`paramCurve`、`musicDuck`、`trackFilters`、`musicBusWiring`、`loaderSweep`、`cancelAndHoldGuard`）。停车态截止的断言写死独立来源的字面值（44.1 kHz 下 22050、48 kHz 下 24000、高通 0），不从产品代码取。
- **E9 负载 ×10**（本机 `--gpu`，D3D11 / RTX 4060 Laptop，16 个忙等进程，条件与先红相同）：
  - 跑的是 `9bab7cfb` 的构建。并入集成分支没有带进来任何 `src/audio`、`src/screens/loader`、28b-2 / 16b / 28e / 43y 及其 helper 的改动（`git diff --stat 9bab7cfb fdf267ca -- <这些路径>` 为空），所以音频部分与 `fdf267ca` 相同。
  - 结果 **10/10 绿**：比值依次为 1.013、1.478、1.021、1.592、1.305、1.088、1.016、1.027、1.028、1.019；中位 1.028，最大 1.592，没有一次 > 2.0。
  - 最大块的峰值都在 0.179–0.182（信号本身的幅度），没有爆发。
  - 证据 `green-e9-load-x10-summary.txt`、`.json`、`-run.txt`。忙等进程按 PID 结束（日志里有起止两行），事后核过 16 个 PID 都已不是 node 进程。

| E9 负载 ×10 | 红 / 绿 | 中位 | 最大 | > 2.0 | > 3.0 |
| --- | --- | --- | --- | --- | --- |
| 改前（`c72fce69` 的 src） | 7 红 3 绿 | 2.308 | 177.784 | 7 | 4 |
| 改后（`9bab7cfb`） | 10 绿 | 1.028 | 1.592 | 0 | 0 |

- **恒等截止探针**：
  - 做法：远端 Linux HeadlessChrome 149，RTX 4090 D；`OfflineAudioContext` 喂 1 s 白噪声（幅度 0.5），逐样本与输入比较。探针源码 `identity-probe.spec.ts.txt`。它只在一个不进分支的提交对象 `640361cb`（父 `fdf267ca`）上送远端跑；工作树里的探针是 `*.tmp.spec.ts`，被 git 忽略。读数 `identity-probe-remote-640361cb.txt` / `.json`。
  - 恒等的情形（44.1 kHz 与 48 kHz 都一样）：
    - lowpass@sr/2、highpass@0，以及两者串联：差值 0，没有一个样本不同。
    - 先扫频（截止 0.45·sr → 300 → 0.45·sr）再按产品做法停车（`cancelScheduledValues` + `value` setter）：停车到 sr/2，从停车那一帧起差值 0。
    - 高通 300 → 0 走完后停到 0：差值 0。
  - 对照：
    - 静态 22049（44.1 kHz 下 nyquist − 1）：不恒等，最大差 0.0053。
    - **扫频后停在 22049（44.1 kHz）：最大差 184.3**，约为输入幅度的 370 倍，停车后约 498 ms 仍不恒等。这就是本票之前「停在 / 扫过贴近奈奎斯特的值」的风险，在离线渲染里可以确定性地复现。
  - **只在 Chromium 上验证过**（远端 Linux 149；本机 Windows 的 E9 读数是同一内核）。Firefox / WebKit 的 Biquad 实现没测。

## 回归

| 范围 | 提交 | 结果 |
| --- | --- | --- |
| 远端，28b-2 整份（E1–E10）+ `16b-loader-audio` + `28e-interrupt-curve` + `43y-songselect-resume-keeps-filters` | `fdf267ca`（并入后） | 26 passed（`regress-remote-050f98c5.txt` / `.json`） |
| 远端，E7 / E8 / E9 各 ×10 | `fdf267ca` | 30 passed（`e789-remote-x10-050f98c5.txt` / `.json`；E9 汇总 `e9-remote-x10-summary.txt`） |
| 本机 `--gpu`，E9 ×10，16 个忙等进程 | `9bab7cfb` | 10 passed（见「改后」） |
| 单测 | `9bab7cfb`、`fdf267ca` | 包含在 check 里，全过 |

- E7 / E8 在 V5 上第一次跑（c-meas 没跑过），×10 全过。
- 远端第一次投 E7 / E8 / E9（`c-audio-e789-2`）没有跑到用例：远端槽位 4 的端口 42080 已被占用（`e789-remote-attempt1-port-busy.txt`），属门禁环境问题。之后以 `c-audio-e789-3` 重投，结果见上表。

## 受影响的 spec 面

- `tests/28b-2-music-duck.spec.ts`（E1 / E5 收尾改等 `lowpassAttached` 为假，E2 / E3 / E4 的文案，E9 判据 3 × → 2 ×）。
- `tests/helpers/musicDuck28b.ts`（`isSettled`、`waitDuckSettled`、到位关系；`43y` 也用它）。
- `tests/16b-loader-audio.spec.ts` 与 `tests/helpers/loader16b.ts`（读扫频曲线值与摘除那一刻的读数，没改）。
- `tests/28e-interrupt-curve.spec.ts`、`tests/43y-songselect-resume-keeps-filters.spec.ts`（没改）。
- 单测：`paramCurve`、`musicDuck`、`trackFilters`、`musicBusWiring`、`loaderSweep`。
- 失败演出的滤镜（`21b-1`、`27-2`、`failMods22e`）在 `Gameplay.svelte`，本票没碰。

## check

- `9bab7cfb`（本票提交）：退出 0，9405 / 9405（末尾 20 行 `check-tail20-8f4c297f.txt`）。
- 并入集成分支 `69070b08` 之后的 `fdf267ca`：退出 0，9415 / 9415（末尾 20 行 `check-tail20-050f98c5.txt`）。
- 再并入集成分支 `824cc0ce` 之后的 `3f5b11fb`：退出 0，9415 / 9415（末尾 20 行 `check-tail20-50c11870.txt`）。这次并入只带进来 `tests/43q-songselect-background.spec.ts`（74）和 c-ins8 的报告，`src` 与本段 spec 和 `fdf267ca` 逐字节相同，所以本段 spec 沿用 `fdf267ca` 上的远端结果，没有重跑。

## impeccable

不适用：本票没改 `.svelte`、CSS、版式、动效或用户可见文案（只有 `src/audio/*.ts` 与 `loaderSweep.ts` 的注释），没跑。

## 范围外发现

1. **`src/screens/Gameplay.svelte:2631-2637`：失败演出的低通 / 高通整局都串在音乐通路上**。
   - 现状：低通停在 `sampleRate / 2 - 1`（44.1 kHz 下 22049），高通停在 1 Hz。只在失败（:938-944）或回放失败（:2269）时往下扫。
   - 官方：`FailAnimationContainer.cs:88-89`（以及 `ReplayFailIndicator.cs:65`）的 `AudioFilter` 构造时就在 22049 / 1，按 `AudioFilter.cs:87-103` 处于摘除状态，到 `CutoffTo(300, …)`（`FailAnimationContainer.cs:125-126`）才挂上。
   - 本段探针：静态 22049 不恒等（44.1 kHz 下对白噪声最大差 0.0053）；它的极点贴近单位圆，正是 63 要躲开的那种值。
   - 建议：照 63 的做法，静止时停在恒等值（sr/2、0），往下扫的曲线夹到 0.45·sr 起步。需要开票分诊。
2. **`src/audio/AudioManager.ts:85、93-94、112、333` 的注释还写着「摘掉」「接在链上」**。63 之后 duck 的低通常驻，钩子的 `lowpassAttached`（:385）含义是「低通在生效」，行为上与测试一致，只是注释过时。这次没改，因为该文件不在本票所有权内。
3. **`tests/16b-loader-audio.spec.ts:166-167` 断言挂接时第一次赋的值是 22049 / 1**。这把 `trackFilters.attach` 的初值钉在了非恒等值上。眼下进场曲线在同一段同步代码里马上盖住它，听不到；但只要挂接和排程以后被拆开，22049 就会停在参数上。建议这条断言改为断言「挂接后没有一刻停在贴近奈奎斯特的值」，或直接断言恒等值。
4. **挂接与放行仍是断开重接**：`trackFilters.attach`、`detachNow`、`#rewire`，以及 duck 第一次建链。主线程在两次调用之间被抢占时，仍可能漏一个渲染量子。E9 只覆盖 duck 的开关（建链在基线之前），不覆盖载入屏扫频的挂接与放行，没量过。

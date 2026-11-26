# 2026-10-30 全量门禁

leader 在工作树 `leader-16c-s2s3` 里跑，时间是 UTC。

**受测代码**：A 段在 `<pruned>` 构建。门禁期间 HEAD 走到 `f6216675`，只改了 `.scratch/`：`git diff --stat <pruned> f6216675 -- src tests tools package.json package-lock.json vite.config.ts playwright.isolated.config.ts playwright.config.ts` 为空。

**渲染**（`raf-probe-result.json`，A 段之后在同一套启动参数下量的）：ANGLE（NVIDIA RTX 4060 Laptop，D3D11），rAF 间隔 p50 31.3 ms、p99 62.4 ms、最大 94.2 ms。31 ms 是远程桌面会话的 32 Hz（见 `CLAUDE.md`「本机 GPU 与视觉验证循环」）。

## 结果

| 段 | 时段（UTC） | 过 | 红 | skip |
| --- | --- | --- | --- | --- |
| A | 01:24–02:30 | 331 | 7 | 2 |
| B | 02:50–03:49 | 352 | 6 | 1 |
| C | 03:49–05:05 | 328 | 2 | 0 |

- skip 三条都是预期的：`46e-results-structure` 的两条视觉取证只在设了 `OW_46E_SHOTS` 时跑；`16b-loader-flow:301` 是标了 PARTIAL 的那条，10-24 门禁里也 skip。

## 红的定性

结论：15 条红都是测试对本机时序的依赖，没有产品回归。用了三种对照：
- 同一份构建上单独重跑 ×2：`rerun-A.*`、`Bnew-head.*`（`rerun-A.sh.txt`、`compare.sh.txt`）。
- 10-24 门禁的代码 `<pruned>` 上，同一批 spec 重跑 ×2：`base-A.*`（`base-A.sh.txt`）。前端 `git archive` 到 `.tmp/gatebase-mut`，槽位 gatebase、端口 42041；spec 用工作树里的。
  - `base-quiet.list.txt` 是另一次 base 重跑，只跑三条，line reporter。
- 读失败的断言与读数。

**A 段**

| 用例 | 门禁 | 同构建 ×2 | `<pruned>` ×2 | 归属 |
| --- | --- | --- | --- | --- |
| `16b-loader-audio:121` 采样点数 | 红 | 红 1 | 红 2 | D314 |
| `16b-loader-audio:188` Esc 退场（0 / 120 / 240 ms 三个相位） | 120 ms 红 | 240 ms 红 1 | 全过 | **新，D389** |
| `42-confirm-dialog:425` | 红 | 红 2 | 红 2 | D338 |
| `43i-songselect-mod-star-rating:362` | 红 | 全过 | 红 2 | **新，D389** |
| `43i-songselect-mod-star-rating:417` | 红 | 红 2 | 红 1 | D263 |
| `43m-c-global-selection:369`（E8） | 红 | 红 1 | 红 2 | D263 |
| `43m-c-global-selection:665`（E1） | 红 | 红 2 | 红 2 | D340 |

**B 段**（`43j:486` 在两个分辨率下各红一条）

| 用例 | 门禁里怎么红的 | 同构建 ×2 | 归属 |
| --- | --- | --- | --- |
| `16b-s4-shared-parts:510` | 前提「层可见 < 450 ms」，实得 731 ms | 没重跑 | D320 |
| `19f-hit-state:359` | Playwright 的 worker 进程崩溃，用例用时 0 ms | 全过 | **新，D389** |
| `28e-interrupt-curve:77`（120 ms 相位） | 「Esc 之后 30 ms 附近有读数」落空 | 两个相位都全过 | **新，D389** |
| `43j-songselect-mods-panel:284` | 30 s 超时 | 没重跑 | D263 |
| `43j-songselect-mods-panel:486` ×2 | 「全 Ranked 立即缩」实得 174 ms（< 150）；「没有 mod 延后缩」的两段时刻落在阈值外 | 没重跑 | D338 |

- 28e 的修复在 `<pruned>` 之后，所以 `28e-interrupt-curve` 不在 base 上对照。

**C 段**：`shell-toolbar-jukebox:964`、`:1204`，固定等 500 ms 就按 Esc。归 D355、D315。

### 新的四条（D389 → 02k）

1. **`16b-loader-audio:188`**：两次红在不同的断言上，都是按帧采样没采到要的那一帧。
   - 门禁那次（120 ms 相位，`A-16b-loader-audio-188-120ms-error-context.md`）：前提「Esc 落在进场 300 ms 之内」实得 310.6 ms。用例每帧读一次滤镜的 ctx 时间，过了 120 ms 才在那一帧发 Esc；读到 310.6 ms，说明前后两帧之间 ctx 时间走了约 190 ms，是一次长帧。
   - 同构建重跑那次（240 ms 相位，`rerunA-16b-loader-audio-188-240ms-error-context.md`）：「退场结束：低通回到直通值」要 > 22044，实得 21405 Hz。
     - 产品只在低通的模型值到 22048.5 以上才摘滤镜（`src/audio/trackFilters.ts:68`、`:171-176`），由 50 ms 一次的计时器查（`src/screens/loader/loaderSweep.ts` 的 `exitLoaderSweep`），所以摘的时候低通已经走完。
     - 用例要的是：退场走完到被摘之间，采样器至少采到一帧。这段窗口不到 50 ms，帧间隔 31 ms 起、长帧到 94 ms，会落空。
     - 21405 Hz 落在退场直线（`trackFilters.ts:112`）约 290 ms 处，起点按进场 240–250 ms 处的 OutQuint 值约 2.9–3.1 kHz 推，即最后一帧采在退场结束前约 10 ms。这一条是推断，没有逐帧打点。
2. **`43i-songselect-mod-star-rating:362`**（`A-43i-362-error-context.md`）：前提「此刻慢调用必须还没回来」不成立。
   - 用例自造的慢计算器固定 2.5 s 返回（`tests/43i-songselect-mod-star-rating.spec.ts:390`）；切图、关 HR、等 B 的值出现这几步在慢时段里用掉了 2.5 s 以上，没走到「在飞」的状态。
   - `<pruned>` 上两次都这样红，同构建重跑两次都过。与 D263 同类：只是慢。
3. **`28e-interrupt-curve:77`**（`B-28e-interrupt-curve-77-error-context.md`）：断言要 Esc 之后 30 ms 处 ±40 ms 内有一个高通读数（`nearest`，`tests/28e-interrupt-curve.spec.ts:67-73`），这次落空，是一次长帧。与 D314 同类：按帧采样，门槛写死。
4. **`19f-hit-state:359`**：用例开始前，Playwright 的 worker 进程（Node）退出，`code=2147483651`（0x80000003）。`B.list.txt` 第 143–330 行是 V8 的崩溃转储，JS 栈在 `playwright-core/lib/coreBundle.js:14856`，不在本仓代码里。
   - 同构建重跑两次都过，没有复现。
   - 先记在 02k 里观察：再出现，就从 worker 的崩溃转储查。

## 用途

- **浏览器队列第 17 项**完成：A / B / C 三段。
- 已登记的红照旧归 02k：D263、D314、D315、D320、D338、D340、D355。新的四条登记为 D389，归 02k。

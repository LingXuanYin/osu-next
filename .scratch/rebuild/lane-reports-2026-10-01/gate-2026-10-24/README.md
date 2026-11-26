# 2026-10-24 全量门禁（46d 字体修复、43f 补并入之后，带字体）

leader 在工作树 `leader-16c-s2s3` 里跑。分段与 [2026-10-23 那次](../gate-2026-10-23/) 相同：spec 文件分 A / B / C 三段串行（`make-parts.mjs.txt`、`part*.txt`），端口 42040，`--gpu --trace off`。A 段构建，其余段用 A 的产物（`run-part.sh.txt`）。时间是 UTC，各段的起止写在 `*.list.txt` 的首行与末行。

**受测代码**：A 段在 `<pruned>` 构建。`<pruned>..<pruned>` 只改了 `.scratch/` 与 `CLAUDE.md`，`src/`、`tests/`、`tools/`、构建配置都没有变（`git diff --stat <pruned> <pruned> -- src tests tools package.json package-lock.json vite.config.ts playwright.isolated.config.ts playwright.config.ts` 为空）。

**字体**：A 段构建日志里 `didn't resolve at build time` 为 0 条，产物 `assets` 里有 106 个 `.woff2`。上一次门禁是 109 条警告、0 个字体文件（D276）。

## 结果

| 段 | 时段（UTC） | 过 | 红 | skip |
| --- | --- | --- | --- | --- |
| A | 21:00–21:54 | 307 | 0 | 0 |
| B | 21:55–22:33 | 301 | 0 | 1 |
| C | 22:36–23:20 | 283 | 1 | 0 |

上一次门禁的两条红这次都绿了：
- `43f-songselect-filter-controls` 16 条、`43h-songselect-random` 10 条全过（D275）；
- 五个 `46d2b-*` spec 共 11 条全过，其中 `46d2b-control-font` 1 条（D276）。

## 红的定性

1. **C：`tests/16b-loader-footer-stars.spec.ts:84`**（1024×768，点过渡屏的返回钮回选歌页），`:106` 断言没有页面错误，收到一条 pageerror：
   `setValueCurveAtTime(..., 1.45124716553288, 0.3) overlaps setValueCurveAtTime(..., 1.45124716553288, 0.1596371882086167)`。现场见 `C-16b-loader-footer-stars-84-error-context.md`。
   - **定性：产品缺陷，潜伏的浏览器兼容问题，不是本次并入引入的**（DEBTS D278 → 28e）。
     - 抛错的是 `src/audio/trackFilters.ts` 的退场排程（`scheduleExit`）。它先 `cancelAndHoldAtTime(t)`，再在 t 接一条 300 ms 的曲线。
     - 这两行从 16b S1（`c290360`）起没有改过。之后改这个文件的只有 28b-1（`8c3de94`），只把 `sampleCurve` 改成了导出，那次改动在上一次门禁的构建里已经有了。
   - **机制**：门禁用的 Chromium 是 149.0.7827.55。
     1. `cancelAndHoldAtTime` 打断一条正在走的曲线时，会把截短的曲线当作新事件重新插入。截短后的时长是 t − 起点（`audio_param_handler.cc:1185-1217`）。
     2. 音频线程下一次渲染，`ClampNewEventsToCurrentTime` 会把起点在过去的新事件，连同这条曲线，挪到当前时刻（`:1567-1584`）。
     3. 这次渲染如果正好落在主线程的两次调用之间，被挪过的那段就盖住了 t，接下来在 t 排曲线就报 overlaps。
     - 报错的数字与这个机制相符：两条曲线的起点都是 64000/44100 s，正好落在第 500 个渲染量子的边界上；被撞的那条时长 7040/44100 s 是整 55 个量子，不是代码里排过的任何一个时长（650、1250、300 ms），只能是截短后的 t − 起点。这一次进场起点是多少没有记录，所以「起点被挪到了 t」是推断。
     - 上游 main 分支的同一个函数已经改成跳过曲线，注释写着「Clamping SetValueCurve start times would shift the curve past its end event」。
     - 源码出处：`chromium.googlesource.com/chromium/src/+/refs/tags/149.0.7827.55/third_party/blink/renderer/modules/webaudio/audio_param_handler.cc`；main 分支是 `+/main/` 下同名文件。
   - **直接证据**（`diag/`）：
     - `curve-shift2`：把截断点放到 120 ms 之后，让截出来的曲线在渲染后还活着。30 ms 后读到滤波截止频率从 18196 回升到 21016，按规格它应当继续往 1000 走。也就是说，截短的曲线被挪到了当前时刻，从头重放进场曲线。三次结果相同。
     - `curve-overlap`：主线程上的几种排法，离线与实时各一遍，都不抛错。说明顺序本身合法，问题只出在渲染插进两次调用之间。
     - `curve-race`：`cancelAndHoldAtTime` 之后主线程空转到 `currentTime` 前进，再排第二条，三次都没撞上（其中两次空转期间确实渲染过）。推断：截断点就是当前时刻时，被挪过的那段长度为零，下一个量子就被剪掉；音频线程一次回调连着渲染几个量子，主线程要插在「挪」与「剪」之间才会撞上，窗口不到一个量子，所以复现不了。
     - `overlap-probe`：照原用例的流程，包一层 AudioParam 排程方法记录调用，在门禁产物上跑 20 次，0 次复现。每次都是进场两条曲线，退场在同一时刻 `cancelAndHoldAtTime` 加 300 ms 曲线，调用参数逐次记在 `overlap-probe-runs-summary.txt`。
   - **后果**（读代码，推断）：
     - 报错里看不出抛的是低通还是高通。循环先排低通，低通抛的话，高通的退场也没排上。
     - `exitLoaderSweep` 在设收尾计时器之前就抛了，两个滤镜一直留在音乐通路上，停在截断时的截止频率，直到下一次进过渡屏或放行。
     - 低通停住时，玩家听到的是选歌页的音乐一直发闷。
   - **同类**：只有 `trackFilters.ts` 与 `musicDuck.ts` 用 `cancelAndHoldAtTime` 打断曲线，后者还没接线（28b-2）。另外四处是 `cancelScheduledValues` 加 `setValueCurveAtTime`：`AudioClock.rampVolumeToCurve`、`SamplePlayer` 的两条增益曲线、`gameplayFailSequence` 的低通。这种做法不会产生截短的曲线，`curve-race` 里三次都不抛。

## 用途

- **46d 关票**：带字体的全量门禁跑完，字体相关的 spec 全过，唯一一条红与字体无关（上面第 1 条）。核销 D235、D249、D262、D276。
- **D275 核销**：43f、43h 打开 Options 之前等全局选中落定，那几条用例全过。
- **28e**：第 1 条的修复票。

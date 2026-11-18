# c-logotrace：231（204 结算页残余长帧，共享 logo 的 trace 归因）

基于集成分支 `ca8ce81e`，分支 `impl/c-logotrace`。**结论：原因找到了，产品代码未改，停下等裁定。** 诊断 spec 只在临时分支 `tmp/c-logotrace-diag`（`<pruned>` → `<pruned>` → `<pruned>`），没进 `tests/`。

## 一、归因（先说结论）

结算页 Esc 回选歌页时，共享 logo 从隐藏变可见，同时按官方 `SongSelect.cs:777-785`（`pinned-b11b274d`）从 0.2 长到 0.4（`logo.Hide(); logo.ScaleTo(0.2f); ... FadeIn(240, OutQuint); ScaleTo(logo_scale, 240, OutQuint)`）。这一刻：

1. **球面三角纹的 24 个 `i.shape` 各是一个独立的 cc 合成层**（每个都带一条 `tri-rise` 的 `transform` 动画，另有 `clip-path` 蒙版），隐藏期间这些层不存在，**露面那一帧新建**（trace 里层 id 全是露面后新出现的 7xx / 9xx）。
2. 长大的 240 ms 里，这 24 层加上球、频谱环等几层**按变大的比例各重光栅 3 次**（露面后约 +20、+50、+60–90 ms 三批，`runs/raw-raw-base-*.txt` 的 `layer ...: n=3 at=...`）。一遍走下来渲染进程光栅任务约 90 个；藏掉 logo 时约 19 个。
3. **真正花时间的是 GPU 进程主线程**（OOP 光栅）：渲染进程的 `RasterTask` 每个只有 0.1 ms，只是录制；执行在 `CrGpuMain` 的 `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush`。红的那一轮（`raw-base-10-r1-red`）露面后第 3 个间隔 116.8 ms 里，GPU 主线程忙了 116.6 ms：`DoEndRasterCHROMIUM::Flush` 54.8、`FinishPaintRenderPass` 33.0、`DoBeginRasterCHROMIUM` 20.2；同一帧渲染主线程只忙 21.5 ms，合成线程 9.9 ms。另一个红轮（`raw-base-11-r2-red`，50 ms）同样是 GPU 主线程忙满（49.8 / 50 ms，`FinishPaintRenderPass` 23.8 + 光栅 flush 11.7 + begin 6.1）。
4. 帧是被 GPU 主线程挤掉的：`PipelineReporter` 里这几帧卡在 `SubmitCompositorFrameToPresentationCompositorFrame`（143 ms）/ `StartDrawToSwapStart`（122 ms），不是主线程的样式、布局、脚本。

所以 228 留下的三个候选（`.shared-logo` class 变化的样式重算、球透明度从 0 起跳、三角纹动画恢复）都不是：样式重算只有 2–3 ms（露面那帧渲染主线程 `UpdateLayoutTree`，与藏 logo 的变体同量级）；停住三角纹动画读数不变（§二 c1）。**是三角纹的 24 个 `clip-path` 蒙版**：它们随三角形单独成层，露面时新建、随长大逐级重光栅，合成时各占一个 render pass，全落在 GPU 主线程上（§二 c1 的 trinomask）。

228 没看到，是因为只读了渲染进程 `RasterTask` 的时长（0.1 ms）：OOP 光栅下那只是录制，真正的光栅在 GPU 进程（`RasterDecoderImpl::*`）。

## 二、读数（远端 Linux + RTX 4090 D，DPR 2，1280×720）

诊断 spec（`c-logotrace/tools/231-diag.spec.ts.txt`）：204 结算页用例原样走三遍，暖档两遍各录一段 trace（Esc 前 300 ms 到露面后 1.2 s），按页内 rAF 切帧，逐帧拆渲染主线程 / 合成线程 / 光栅线程 / GPU 主线程 / viz 的自耗时，Paint 按节点归到 logo 子树与其余，`PipelineReporter` 逐帧阶段。变体只在 setup 末尾注入一条样式（或在 Esc 前停住三角纹动画），产品代码不动。

露面后前 5 帧（204 的判据窗口）里 GPU 主线程忙的毫秒数之和、渲染进程光栅任务数、5 帧的总跨度（每个变体 ×8–12 次运行、16–24 个暖档轮次，`runs/gpu-window-*.txt`）：

| 变体 | 说明 | GPU 主线程忙（中位 / 最大 ms） | 光栅任务（中位） | 5 帧跨度（中位 ms） | 有超 2 帧间隔的暖档轮次 |
| --- | --- | --- | --- | --- | --- |
| base | 原样 | 112.9 / 232.0 | 89 | 116.7 | 2/24 |
| nl | 藏掉整个 logo 层 | 63.6 / 80.1 | 19 | 83.3 | 0/24 |
| nobtn | 只藏按钮（球、三角纹、字样、Impact） | 70.7 / 78.2 | 21 | 83.3 | 0/16 |
| notri | 只藏球面三角纹 | 73.7 / 142.9 | 21 | 83.3 | 1/16 |
| novis | 只藏频谱环 | 99.1 / 115.7 | 103 | 100.1 | 0/16 |
| norip | 只藏 ripple | 114.9 / 198.7 | 98 | 116.7 | 4/16 |

- 三角纹一项就占了 logo 份量的大头：去掉它，GPU 主线程在判据窗口里少忙约 40 ms（113 → 74），光栅任务 89 → 21，5 帧跨度回到藏 logo 时的 83 ms（5 帧正好）。频谱环是次要的一份（113 → 99）。ripple 没有份量。
- 「有超 2 帧间隔的轮次」样本小（16–24 轮），只作旁证；GPU 主线程忙时与 5 帧跨度是每一轮都读得到的量，变体之间分得开。
- 204 用例本身的红是这 40 ms 额外 GPU 工作与选歌页露面自己的 GPU 工作（藏 logo 时也有 ~64 ms）挤到同一两帧里时才发生，所以是偶发（228 的 ×40：3/40）。

### 再拆一层：是 `clip-path` 蒙版，不是动画（c1，同一时段 ×8 成对，`runs/gpu-window-c1.txt`）

| 变体 | 说明 | GPU 主线程忙（中位 / 最大 ms） | 光栅任务（中位） | 5 帧跨度（中位 / 最大 ms） | 有超 2 帧间隔的暖档轮次 |
| --- | --- | --- | --- | --- | --- |
| base | 原样（同一批对照） | 114.6 / 214.9 | 87 | 116.7 / 216.7 | 3/16 |
| tripause | Esc 前把三角纹 24 条动画 `pause()`，露面后 300 ms 再放 | 115.3 / 182.0 | 86 | 116.7 / 183.3 | 3/16 |
| trinomask | 三角形去掉 `clip-path`（变成矩形，只作诊断） | 78.9 / 81.9 | 31 | 83.3 / 83.4 | **0/16** |

- **停住动画没用**：停住的动画仍在生效期，三角形照样单独成层、照样重光栅（光栅任务 86 对 87）。所以不是「三角纹动画恢复」。
- **去掉 `clip-path` 就回到藏 logo 的水平**：GPU 主线程 79 ms（nl 64、notri 74），5 帧跨度 16 轮全部 83.3 ms，最大也只有 83.4。每个三角形的 `clip-path`（`src/shell/Triangles.svelte` `.shape { clip-path: var(--tri-shape) }`，v2 是镂空三角环 `ringPolygon`）在单独成层时要一个蒙版：露面时 24 份蒙版层新建、随长大重光栅，合成时每份一个 render pass（`FinishPaintRenderPass`）。
- 由此修正 §一：228 没看到，原因是只读了渲染进程 `RasterTask`（录制，0.1 ms）；`freezeSelfAnimation` 停住动画不影响这一份（tripause 读数），不是它冻掉的。

## 三、修法与要裁定的事（停下的原因）

按原因修要改的是三角形的画法：**不用 `clip-path` 裁出三角环**，改成元素自己的内容（例如按 `ringPolygon` 生成的纯 ASCII SVG data URI 作 `background-image`，颜色按平面取 `--tri-colour`；或整块三角纹改成一张 SVG / canvas）。官方 `TrianglesV2` 是 logoContainer 里一个 drawable 一次画完全部三角形（`OsuLogo.cs:193-202`），没有逐个蒙版，这个方向与官方同构。

没有动手，因为：
1. 改动落在 `src/shell/Triangles.svelte`，不在本段范围（「只动 `src/screens/sharedLogo/` 及其直接调用方」）。`Triangles` 还被 `DrawableRank`、`GameplayMenu`、`SongSelect`、`SkipOverlay` 用，改画法会动到这些处的观感，要截图三轮与各自的存量 spec。
2. 只在共享 logo 里能做的（不改 `Triangles`）都不按原因：停住动画无效（tripause）；露面期间藏三角纹会让球面三角纹在淡入那 240 ms 消失，是观感偏离。

建议：开一张票改 `Triangles.svelte` 的三角形画法（去 `clip-path`），验收用本报告的读法——204 结算页 ×40 与「藏 logo」变体成对，加 GPU 主线程在判据窗口里的忙时（目标与 trinomask 同级，≈ 80 ms / 5 帧跨度 83 ms）；同时核 `DrawableRank` / `GameplayMenu` / `SkipOverlay` / 选歌页的截图。顺带收益：logo 在场时每帧 24 个蒙版 render pass 的稳态成本（露面后稳态帧里 `FinishPaintRenderPass` 约 5 ms / 帧，`runs/raw-raw-base-10-r1-red.txt` 的 145–173 ms）也一起去掉。

## 四、其它

- 诊断 spec 与分析脚本：`c-logotrace/tools/`（`231-diag.spec.ts.txt`、`agg.mjs.txt` 汇总红轮逐帧、`gpu.mjs.txt` 判据窗口忙时、`raw.mjs.txt` 原始 trace 按层 / GPU 任务）。原始 trace（每份约 2 MB）留在 `<repo>/<gate-dir>/c-logotrace-diag-a1-art/231/`，没入库。
- 远端三批：a1（base/nl ×12，`<pruned>`）、b1（notri/nobtn/novis/norip ×8，`<pruned>`）、c1（base/tripause/trinomask ×8，`<pruned>`），全部 rc=0。本机浏览器没用。
- check：本票没有改产品代码与 `tests/`，未跑 `npm run check`。

# c-frames：159 远端偶发漏画帧

分支 `impl/c-frames`（基于集成分支 `f6ae2cf7`，交付前并入 `57aa905f`）。证据在本目录 `c-frames/`。
远端 = RTX 4090 D，Linux，headless ozone + ANGLE GL-EGL（`c-frames-159c-a.remote.txt`）；本机 = RTX 4060 Laptop，D3D11。

## 结论

**不是产品漏画，产品不改；改了测试的读法，并用人为制造的漏画证明新读法照样抓得到。**

两种症状（整帧黑、缺一批绘制）同根，三条证据：

- 出事那一帧，产品发出的 WebGL 调用和前后的正常帧逐条相同。
- 把这一帧原样再画一遍，立即画对。
- 让每一帧画完后等 GPU 画完（`gl.finish()`），或把上下文改成 `antialias: false`，两种症状都降到 0（同一负载下成对测）。

丢的是帧发出之后、远端多重采样（MSAA）默认帧缓冲那一段。本机 D3D11 从未出现（c-repro2 480 帧，19g 3860 张截图）。

还有一处没法定：真实显示器上的 Linux + NVIDIA 会不会也这样，本环境测不了。这一条列在「旁支」，连同 `antialias:false` 的数据与代价交 leader 定。

## 1. 整帧黑：读回与截图成对（≥ 20000 帧）

探针 `probe-159-postrender*.ts.txt`，用 36c 加载夹具：灰 120 背景，dim 0.7，起播 1.5 s 后连采 30 s。

- **读法**：在 Pixi `postrender` 里读 10×10 块。读到全黑，就冻结此后的渲染，等两帧后截整页，取同一块和 6 个远点。读回与这张截图就是成对读数。
- **对照**：每 450 帧冻结一帧正常帧，同样成对读。60 对以上，读回与截图的最大差都是 0。
- **注入**：在第 700 帧画完后整屏清黑。每次都是读回与截图同时抓到。

明细见 `159-black-frames-remote.txt`：

| 读法 · 上下文 | 帧数 | 黑帧 |
| --- | --- | --- |
| 每帧 `gl.finish()` 后读 · antialias 默认（开） | 34911 | **0** |
| 不 finish 直接读（c-repro2 的读法）· antialias 开 | 104383 | **12**（1.15e-4） |
| 不 finish 直接读 · antialias 关 | 69806 | **0** |

关于「不 finish 直接读」这一行：

- **12 帧全部成对为黑**：冻结后的截图同黑，finish 之后重读也黑。这一帧的绘制缓冲确实是黑的，被交给了合成器。所以不是 rAF 先后、`preserveDrawingBuffer` 那类读法时机问题。
- **调用流逐条相同**：v3 探针（`159-black-frame-gl-calls-remote.txt`）逐条记了黑帧与前一帧的 WebGL 调用。两帧一样：clear + 9 次 drawElements，每次绘制的程序、VAO、纹理绑定都相同，帧内没有任何缓冲或纹理上传。这个夹具里也没有 RT、滤镜（`cacheActive false`、σ 0）。brief 里要二分的三条路径（RT 复用、滤镜链、纹理上传时机）在出事帧里都不存在。
- **原样重画即正确**：v3 的奇数运行在黑帧上把同一 stage 原样再 `render` 一次。读回 (36,36,36)，冻结截图也是 36，与常帧相同。
- **antialias 成对测**：v4 在同一构建里交替运行，奇数运行用 `getContext` 包装改成 `antialias:false`，产品不动。结果开 4 / 34865，关 0 / 34854。另有产品临时改 `antialias:false` 的 tmp 提交 `034f6726`，0 / 34952。

## 2. 19f 漏接：截图缺中心白点

探针 `probe-159f-centre-dot.ts.txt`，流程同 19f-hit-state 漏接用例：暂停，藏 HUD，只留 catch-objects，seek 到 J+0 / 20 / 40 / 60 轮转，每次 seek 后立即截 24×24，量中心 3×3。每次运行 120–200 次 seek。截到缺点，就冻结下一帧，读回与截图成对。明细见 `159f-centre-dot-remote.txt`。

| 条件 | 截图 | 缺白点 |
| --- | --- | --- |
| 不同步（对照，三批合计） | 5880 | **30**（0.51%） |
| 每帧 postrender 读回（读回本身等 GPU 画完） | 2424 | **0** |
| 每帧 `gl.finish()`（与对照同批交替） | 1940 | **0** |
| `antialias:false`（与对照同批交替，对照 8 / 1960） | 1960 | **0** |

- **缺点的下一帧是好的**：30 次缺点里，下一帧冻结后读回与截图都有白点，值与参照相同。这是一帧缺一批普通混合绘制，不是持续缺失。这与 19g（D68）在云端 Linux 上看到的「整批缺失」是同一类。
- **人为制造的真漏画照样抓到**：每帧 finish 的运行里，在两次 seek 上持续藏掉中心白点，直到截完图。20 / 20 判缺。
- **一帧注入**（只藏一帧）：逐帧读回全部抓到（7 / 7）。紧跟着的截图截不到它，这是对的，截图截的是之后的帧。

## 3. 屏录（不逐帧读回，看合成器输出）

探针 `probe-159c-screencast.ts.txt` 用 CDP `Page.startScreencast`（`159c-screencast-remote.txt`）：

- 23990 个渲染帧对应 23996 个屏录帧，其中 44 帧画布区黑，DOM 的 HUD 照常在。
- 黑帧间隔几乎都是 333 ms 的整数倍。
- 注入 60 个一帧纯红，屏录里却有 233 个红帧，同一画面被重复交出。

屏录与渲染帧不是一一对应的，自己还带周期性的空画布，所以不能拿它的发生率当玩家看到的发生率，只作旁证：页内不读回时，合成器输出里同样有空画布帧。

## 4. 改动（测试侧）

- 新增 `tests/helpers/frameSync.ts` 的 `syncCanvasFrames(page)`（幂等）：包一层 `requestAnimationFrame`，每个回调跑完后对游玩画布的上下文 `finish()`，装上后等三帧。产品的渲染只在它自己的 rAF 回调里（Pixi ticker 关着），所以从下一帧起覆盖到。它不碰产品代码，也不用 Pixi 钩子，`page.evaluate` 随时可装。
- `tests/helpers/catch19f-page.ts` 的 `shoot()` 与 `tests/helpers/framebuffer36c.ts` 的 `readVerified()`（即 `probeRgb` / `shotRegion`）读之前调用它。`glMean` 注释里 110 的残余 1e-4 改写成 159 的结论。
- 产品代码没有改动。

**先红 / 改后**（`159-19f-miss-before-after-mutation.txt`，远端 ×20，19f-hit-state:214）：

- 改前 `f6ae2cf7` 1 红 19 绿，红在 J+40 比例 0.000，就是 159 的症状。
- 改后 `f74e13cc` 20 / 20 绿。

**人为漏画**（改后读法）：

- 背景图永不画：36c:67 红（R 期望 68.7，实测 38.0）。
- 判定之后中心白点不再画：19f:214 ×2 都红（J+0…J+60 比例 0.000）。
- 另记一条：「中心白点从来不画」时 19f:214 是绿的。这条用例量的是相对判定前一帧的比例，前后都没有就看不出来，这是用例本来的覆盖面，与本票读法无关。

## 5. 检查与回归

- `npm run check`：退出 0。并入 `57aa905f` 后 9712 / 9712；再并入 `86003880` 后 9718 / 9718（`c-frames/check-tail.txt`）。
- 远端回归：读像素经 `shoot` / `readVerified` 的 12 份 spec（36c、19f ×5、19h-anchor、36b、37b、37c、39d、47s），见 `159-regression-remote.txt`。
  - 最终提交 `e7e9b26f`（并入 `86003880`）：**89 / 89 全绿**。
  - 早先的 `f74e13cc` 与 `2187cce4` 都是 87 过 2 败。两败是 37b:690 / :706（间奏减弱，截图 192 对读回 120 / 60），即 160 号票的基线同红，c-flake2 修掉后不再出现，不是本票引入。
- 本机 `--gpu`（并入后重建）：`node tools/local/e2e.mjs c-frames 42932 --gpu tests/19f-hit-state.spec.ts tests/36c-gameplay-framebuffer.spec.ts`，19 过 2 败。两败是 19f:105 / :321 的 30 s 用例超时。trace 显示超时前已在开局前的菜单操作上花了约 28 s（单次点击 1.4–2 s，本机当时有多段排队），第一次截图在 28.5 s，还没走到新加的同步。两条单独重跑 2 / 2 过。

临时提交留在 `refs/tmp/c-frames-probe`（四个探针）、`refs/tmp/c-frames-aa0`（产品临时 `antialias:false`）、`refs/tmp/c-frames-mut`（两种人为漏画的变异）。

## 旁支（交 leader）

1. **`antialias:false` 能在产品侧消掉这两种症状**：整帧黑 0 / 69806（开 12 / 104383），缺白点 0 / 1960（同批开 8 / 1960）。官方主交换链也不带多重采样：`osu.Framework/Platform/SDL2/SDL2GraphicsSurface.cs:35-40` 只设 RGB8 / depth 16 / stencil 8，`osu.Framework/Graphics/Veldrid/VeldridDevice.cs:106-123` 的 swapchain 不设 sample count。没有改，代价是：
   - 滑条体是 `Graphics` 经 `AlphaFilter({ antialias: 'inherit' })` 画的（`src/modes/osu/OsuPlayfieldRenderer.ts:1245-1246`）。关掉 MSAA，圆头会出锯齿，这是早先视觉验证里见过的问题。官方滑条体靠路径纹理的渐变边缘做平滑，要照官方，得先把滑条体的边缘平滑做进纹理或着色器。
   - 所有 `Graphics` 边缘（catch 回落圆盘、mania / taiko 的几何形）都会受影响，像素用例的边缘读数也会变。
   - 141（c-pixi）正在改 `PixiApp.ts` 的应用生命周期。

   **建议**：先不动产品；等有真实显示器的 Linux + NVIDIA 读数，或决定照官方去掉 MSAA 时，与滑条体边缘平滑一起开票。
2. **真实 Linux + NVIDIA 桌面上是否可见，没法在本环境定**：远端是 headless ozone，屏录本身又不可靠。能定的做法是有头的 Linux NVIDIA 机器上，用本目录的 v2 探针跑 ≥ 3 万帧。
3. **19f:214 抓不到「中心白点从来不画」**：见 §4。`tests/19f-argon-pixels.spec.ts:95` 也用 `excludeRadiusPx: 13` 把中心排除在外，所以像素层面没有一条用例对中心白点做正期望（钩子层面的部件清单另算）。是否在 19f 的像素用例里补一条「判定前帧中心 = 白」，由 leader 定。

# 36c 报告：游玩背景与故事板画进同一个不透明帧缓冲（D64、D185–D189；D20 从结构上解决；D196）

**状态**：✅ 2026-10-16 关闭。
- 核销 D64、D185、D186、D187、D188、D189。D20 的现状栏改写为「由 36c 从结构上解决」。
- 新登记 D196 并在本票核销：mania 重开一局后布局退回 960×540，是 HEAD 上既有的缺陷。
- 实现用 sonnet xhigh，同一个实现方分四段：
  1. 第一阶段：只读设计；
  2. 1b：方案 (b) 的只读设计；
  3. 2a：在 HEAD 副本里做纯函数模块；
  4. 2b：接线与验证，起点 `724f988`。

**证据**：[`36c-evidence/`](36c-evidence/)。
- 设计：`phase1-design.md`、`phase1b-design.md`。
- 2a 报告：`phase2a-report.md`。
- 2b 实现方报告原文：`2b/phase2b-report.md`。
- 红绿：`2b/newspec/per-case-table.txt`，逐条列出 HEAD 状态、终稿 ×3 结果和被哪些变异打红；原始 JSON 与日志在同目录。
- 变异：`2b/mut/m*.summary.json`。
- 回归：`2b/reg/`。
- 性能：`2b/perf/`。
- 视觉：`2b/visual/`。预测在 `visual-predictions.txt`，先于截图落盘，含第 2 轮订正。
- leader 的复跑与核对：`leader/`。

**裁定**：见票面「裁定（审第一阶段报告后）」和「裁定（审 1b 后）」两节，本报告不重述。

## 结论

### 方向 (b) 落地

- **画布不透明**：WebGL 上下文是 `alpha: false`（`src/engine/PixiApp.ts`）。
- **场景树**：由 `src/engine/storyboardStage/GameplayScene.ts` 装配，从下到上依次是：
  1. 背景：背景图或兜底渐变，含 dim 与模糊（`src/engine/backdrop/`）；
  2. 故事板除 Overlay 外的图层；
  3. 游玩根 `playfieldRoot`；
  4. 故事板的 Overlay 层。
- **仍在 DOM 的部分**：HUD、暂停菜单等都是普通混合，盖在不透明画布上，结果与官方相同。

### 逐条核销的直接证据

- **D64（catch 的加法发光对背景不是加法）**：
  - 19e 去掉了「隐藏 DOM 背衬」，改为前提断言：背景真的画出来、不是纯黑，即 `TOL.backdropMin` = 3。
  - leader 复跑的读数（`leader/19e-slopes.txt`，原始数据在 `leader/19e-measurements/`）：
    - 9 处 faint 单层斜率 0.9882–0.9971，截距 −0.065 到 −0.027；
    - 39 帧的背景值都是 8；
    - 阈值 `calibrationSlope: 0.04` 没动。
  - **对照**：D64 登记时，r1 在可见的 DOM 背衬上（约 9–12）量到 0.944–0.950。
  - 实现方报告还有一组 HEAD 对照（0.928–0.955），证据文件里没有它的原始读数，本报告不引用。
- **D185（故事板的加法精灵加不到背景上）**：
  - 用例 2 在 HEAD 上读到 R = 53.0，官方 `bg + ΔC` 的期望是 68.7 ± 3（`2b/newspec/head-new1.log.txt:44`）；终稿 ×3 绿。
  - 这条是 1b §4.1 的预测。第二阶段第一步就在 HEAD 上跑，预测成立，没有改写。
- **D186（alpha 超过 1 时取模）**：用例 9b，HEAD 红，m8 打红。
- **D187（普通层裁到故事板画布，Video 层不裁）**：用例 9c，HEAD 红，m9 打红。
- **D188（翻转与负缩放时原点镜像）**：用例 9a，HEAD 红，m7 打红。
- **D189（官方模糊）**：
  - 移植 `Blur.KernelSize`、`sh_Blur.fs` 与 `Background.calculateBlurDownscale`，见 `src/engine/backdrop/officialBlur.ts`，头部注明出处与版本。
  - 用例 7 在 DPR 1 和 2 下比对舞台中线的阶跃剖面。σ = 5、15、25 时，对官方管线仿真 RMS ≤ 0.25，最大偏差 ≤ 0.9。
  - 有效 σ（DPR 1）实测 4.59、13.97、23.15，参照 4.60、13.96、23.15。
  - m3（σ 用名义值，不乘降采样比例）打红。
- **加载期背景**：
  - Pixi 与场景在 `Gameplay.svelte` 的第一个 `await` 之前创建，加载期由 `loadingRaf` 驱动渲染。
  - 用例 11 断言加载期每一帧都看得到背景，没有纯黑帧。
  - 用例 11b 断言加载中途离开时场景同步销毁，晚到的解码结果不留泄漏。
- **D196（mania 重开后的布局）**：
  - 怎么查出的：2b 把 `ResizeObserver` 提前之后，一档回归里 9 条 mania 用例翻红。
  - 根因是 HEAD 上既有的缺陷：
    - `ManiaPlayfieldRenderer` 的 `render()` 每帧按 `layoutCanvasSize` 重建布局；
    - 这个字段初值 960×540，只有 `resize()` 会更新；
    - 首局靠 `ResizeObserver` 的首次回调补上一次 `resize()`，`requestRestart()` 重建渲染器时没有人补。
  - leader 裁定修在源头：构造函数按构造参数记下画布尺寸，与另外三个模式一致。
  - 新用例 12 在 HEAD 上只红在重开那一局，终稿 ×3 绿。m12 撤掉这一行，打红 10 条。
- **D20**：原裁定「不在透明画布上输出 RGB>A 的预乘像素」继续成立，本票也遵守它。画布不透明以后，加法内容直接加在同一个帧缓冲里的背景上，合法且确定。

## 改动文件

### 新增

- `src/engine/backdrop/`：官方模糊的移植与滤镜、dim 过渡、背景图与兜底渐变纹理、布局、资源计数、状态钩子，各配单测。
- `src/engine/storyboardStage/`，各配单测：
  - 故事板的 Pixi 渲染器 `StoryboardStage`；
  - 场景装配 `GameplayScene`；
  - 纯函数 `math`：原点、alpha、层遮罩；
  - 纹理缓存与钩子；
  - `fixtures.ts`，只给单测用。
- `src/storyboard/evaluate.into.test.mts`。
- 测试：
  - `tests/36c-gameplay-framebuffer.spec.ts`，共 17 条：15 个用例，其中用例 7 按 DPR 1、2 参数化；
  - `tests/helpers/framebuffer36c.ts`、`tests/helpers/pngTools.ts`。

### 修改

- `src/storyboard/evaluate.ts`：只加不改（+128/−0）。新增写入式的 `evaluateElementInto`，语义与 `evaluateElementAt` 逐字段相同。
- `src/storyboard/index.ts`：去掉 `StoryboardView` 的导出。
- `src/engine/PixiApp.ts`：
  - 加 `preference: 'webgl'`；
  - 初始化后断言 `renderer.type` 是 WebGL，不是就销毁并抛 `WebGLUnavailableError`；
  - 没有加 `powerPreference`。
- `src/modes/registry.ts`：`createModeRenderer` 改收 `playfieldRoot`。
- `src/screens/Gameplay.svelte`：
  - 接线，见「结论」；
  - 新增测试钩子 `__owGameplayQuit`，走暂停菜单「退出」同一条 `onQuit` 路径，卸载时摘掉。用例 11b 要用它，因为加载期界面上没有退出入口。
- `src/screens/background/backgroundVisuals.ts` 及其单测：删除没有生产调用方的 `guessImageMimeType`。视频漂移校正的纯函数保留，留给 37b。
- `src/modes/mania/ManiaPlayfieldRenderer.ts`：构造函数加一行 `rememberCanvasSize`（D196）。
- `src/modes/catch/CatchPlayfieldRenderer.ts`：只改注释。
- `tests/36b-storyboard-gameplay.spec.ts`：7 条里 5 条从读 DOM 改为读 `__owStoryboardState` 与画布像素，另 2 条只改注释。
- `tests/19e-hit-lighting.spec.ts`、`tests/helpers/catch19e-analysis.ts`：见「结论」的 D64。

### 删除

- `src/screens/background/BackgroundLayer.svelte`
- `src/storyboard/StoryboardView.svelte`

## 偏离与有意差异

1. **模糊核在 CPU 侧算好，作为 uniform 交给着色器。** 算术与 `sh_Blur.fs` 逐项相同，好处是核能在 node 里单测（`src/engine/backdrop/officialBlur.ts:12-15`）。
2. **线性采样对数上限是 24**（`MAX_BLUR_PAIRS`）。官方没有上限，但官方自己在 σ ≳ 143 时降采样取整为 0，已经退化。游玩里 σ 的范围是 0–25，碰不到这个上限（`officialBlur.ts:32-38`）。
3. **`guessImageMime` 对未知扩展名按 `image/png` 交给解码器判断**，旧函数返回 `null`。见 `src/engine/backdrop/imageTexture.ts`，有 2 条单测。
4. **视频只留空槽，不接线。** 接口是 `StoryboardStage.videoSlot` 与 `getCanvasRect()`。背景视频从来没接进游玩（D99：`videoBytes` 默认 `null`，`showVideo` 恒假），所以删 `BackgroundLayer` 不构成回归。
5. **「新用例 1」没有单独加，leader 认可。**
   - 票面要的是「去掉隐藏后，faint 单层斜率回到 1」。19e 现在就在背景值 8 上直接量这个斜率并断言，再加一条只会重复同一个测量。
   - 旧结构下的偏差，以 D64 登记时 r1 的实测为准：0.944–0.950。
6. **兜底渐变纹理在 `Backdrop.setImage(非 null)` 之后立即释放。** 这是 2a 新代码里的泄漏，DPR 2 的 1080p 约 33 MB，不是 HEAD 的行为。实现方在用例 10 里读资源计数时查出。

## 用例与红绿

- **新 spec 17 条**，逐条见 `2b/newspec/per-case-table.txt`：
  - HEAD 上红：用例 2、6、8a、8b、9a、9b、9c、10、11b、12，以及用例 7 的两条；
  - 对照用例（HEAD 绿，终稿仍绿）：3、4、5、11 与兜底渐变；
  - 终稿 `--repeat-each 3`：51/51。
- **单测**：2a 新增 142 条，2b 补 2 条。终稿 `npm run check` 2756/2756；leader 复跑同样 2756/2756，退出 0（`leader/npm-check.log.txt`）。

## 变异

- **端到端变异 13 个**（票面要求 6 个，另加 7 个），都在 `mut-copy` 副本里做。
  - 每个变异至少打红一条目标用例；每条新用例至少被一个变异打红，兜底渐变由 m13 打红。
  - 逐个见 `2b/mut/m*.summary.json`。

  | 变异 | 改了什么 | 打红条数 |
  | --- | --- | --- |
  | m1 | dim 不作用于故事板 | 10 |
  | m2 | 故事板的加法改成普通混合 | 1（用例 2） |
  | m3 | 模糊 σ 用名义值 | 3 |
  | m4 | 关掉模糊缓存 | 2 |
  | m5 | Overlay 挪到 playfield 之前 | 4 |
  | m6 | 画布恢复透明 | 2 |
  | m7 | 不做 AdjustOrigin | 1 |
  | m8 | alpha 夹到 1 | 1 |
  | m9 | 关掉层遮罩 | 1 |
  | m10 | 卸载时不销毁场景 | 2 |
  | m11 | 加载期不启动渲染循环 | 1 |
  | m12 | 撤掉 mania 修复 | 10 |
  | m13 | 兜底渐变两端对调 | 1 |

- **m6 只打红用例 6 和 36b 的画布用例，用例 2 在这个变异下仍绿。** 背景现在画在同一个帧缓冲里，alpha 恒为 1，画布透不透明不再影响加法结果。这正是方向 (b) 要的性质。
- **单测变异 394 个**（2a）：367 红，27 存活。存活的三类理由见 `phase2a-report.md` §3。

## 回归

### 范围

- 会进入游玩画面的既有 spec 共 48 份，全部在 2b 的两档清单里：一档 14 份，二档 34 份。
- leader 用脚本核过：判据是 spec 本身或它引用的 helper 里出现游玩屏的 testid。脚本与输出见 `leader/gameplay-spec-scope.*`。
- 被改动的共享模块（`registry.ts`、`backgroundVisuals.ts`、`storyboard/index.ts`、`PixiApp.ts`）只有 `Gameplay.svelte` 引用。

### 实现方的结果（`2b/reg/summary.json`）

- **一档**：
  - 基线 109/109；
  - 终稿第一次跑翻红 9 条，全是 mania，即 D196；
  - 修复后 109/109。
  - 实现方报告里「一档重跑 100 条全绿」是笔误，`fin-t1.log.txt` 记的是 109 passed。
- **二档**：
  - 基线 206 绿、2 红，终稿相同。
  - 二档里会进 mania 游玩的 7 份在修复后重跑，65 条与基线逐条一致。

### leader 复跑（新构建、终稿工作树，`leader/`）

- **A 段：新 spec + 一档 14 份，126/126**，16.5 分钟。一档部分与实现方基线逐文件一致，新 spec 17/17。
- **补上的缺口**：实现方二档的终稿早于 mania 修复，修复后只重跑了 7 份。这次是在终稿上把二档全部重跑了一遍。
- 详情见 `leader/README.md`。

## 性能

- **环境**：D3D11 硬件渲染（RTX 4060 Laptop），`--gpu`。本机 rAF 约 32 fps，31 ms 即满帧。
- **数据**：表见 `2b/phase2b-report.md`，原始数据在 `2b/perf/`。
- **5000 元素、2 万元素错开出现**：终稿平均 31.3、31.2 ms，满帧；HEAD（DOM）分别为 31.2、81.0 ms。
- **5000 元素同时在场（最坏）**：终稿平均 39.5 ms，9 帧超过 50 ms；HEAD 149.5 ms，34 帧超过 50 ms。
- **结论**：每个夹具都不比 HEAD 差，所以没有改成 1b 判据里的「活跃集合加池」。

## 视觉

### 循环与读数

- 共 3 轮，预测先于截图落盘（`visual-predictions.txt`）。
- 第 2 轮第一次的夹具有缺陷：方块每 1000 ms 正好转 90 度，截图看不出转动。实现方自己看出来，改了夹具重截，订正追加在预测文件末尾。
- 数值读数与预测一致，见 `2b/visual/*/r*-readings.json`。

### leader 读图后的两处订正

leader 亲自看了 7 张 PNG：第 1 轮 2 张，第 2 轮订正后 2 张，第 3 轮 3 张。

1. **第 3 轮预测 5「σ = 25 时四边没有黑框或亮框」被截图证伪。** 左缘和上缘明显发白，实现方报告只写了「没有黑框」。
   - **原因在夹具**：网格线的判据是 `x % 80 < 2 || y % 80 < 2`（`2b/scripts/vis-round3.mjs.txt:11`）。x = 0、1 两列和 y = 0、1 两行正好是白线，边缘夹紧把白线向外复制。右缘 x = 1279 和下缘 y = 719 不在线上（1279 % 80 = 79，719 % 80 = 79），所以截图里右缘和下缘不发白。
   - **数值核对**：leader 写了一个不引用产品代码的仿真（`leader/r3-edge-sim.mjs.txt`），按官方 `sh_Blur.fs` 的算法跑整条管线：
     1. 把原图双线性画进 0.4 倍的帧缓冲；
     2. 横竖两趟模糊，σ 10 纹素、半径 21，取自 `r3-readings.json` 的 plan；
     3. 放大回屏幕，乘 0.7。

     越界的处理分两种假设各跑一遍：

     | 点 | 越界夹紧 | 越界取透明黑 | 实测 |
     | --- | --- | --- | --- |
     | 左下 (6,700) | (169.3,100.7,94.2) | (77.4,22.8,17.7) | (170,101,94.5) |
     | 右上 (1274,6) | (168.1,106.1,146.9) | (56.4,20.3,45.3) | (168.6,106,147.4) |
     | 白圆中心 (640,360) | 178.5 | 178.5 | 179 |

     夹紧假设与实测相差都在 0.7 以内。左下点的核伸出下缘和左缘，右上点的核伸出上缘和右缘，所以四个边都是夹紧。
   - **官方同样是夹紧**：
     - GL 路径是 `ClampToEdge`（`osu.Framework/Graphics/OpenGL/Textures/GLTexture.cs:427-428`）；
     - Veldrid 路径是 `SamplerAddressMode.Clamp`（`osu.Framework/Graphics/Veldrid/Textures/VeldridTexture.cs:440-442`）；
     - `sh_Blur.fs` 在着色器里不处理越界。
     - 本仓用的是 Pixi 默认的 `clamp-to-edge`（`node_modules/pixi.js/lib/rendering/renderers/shared/texture/TextureStyle.mjs:109`）。
   - **结论**：同一张图在官方也会发白边，不是产品缺陷。实现方列为「未实测」的风险「边缘夹紧与官方路径的差」，现在越界处理已核为一致：三个点的仿真吻合，不是整幅图的逐像素对比。
2. **第 3 轮的数值预测「σ = 25 时白圆中心低于 σ = 0 的 178.5」不成立。**
   - 实测 179，与 σ = 0 相同，仿真也是 178.5。
   - 原因：每一趟模糊在屏幕上的支撑约 ±55 px（降采样后半径 21 纹素，最后一对采样落在 21.5 纹素，再除以 0.4）。两趟合起来的方块角点离圆心 78 px，整个落在半径 100 px 的白圆里，所以中心读数不变。
   - 是预测错了，不是产品缺陷。

### 其他

- **Overlay 画在命中圈之前**：截图里看不出来，因为两轮的圆环都没有和命中物件重叠。这一点由用例 5 与 36b「修复轮 3」的像素读数直接证明。
- **第 1 轮左侧光晕在 x = 160 处被切开**：这是 4:3 故事板画布的遮罩（D187），符合预期。

## 没有直接证明的

- **大故事板的纹理显存**：故事板纹理没有逐出策略。2 万元素的夹具只有 4 张纹理，没有压到显存。
- **遮罩边缘的亚像素行为**：没有测。
- **界面缩放 ≠ 1 的情况**：官方的 σ 以物理像素计，这里假设背景不在 UI 缩放容器之内，没有逐条核实（`officialBlur.ts:17-20`）。
- **别的渲染后端**：帧时间只在 D3D11 + RTX 4060 上量过。
- **DPR 2 的截图**：视觉循环只截了 DPR 1。DPR 2 下的模糊由用例 7 在数值上覆盖。
- **缩小滤波**：leader 读码核对，两边一致；没有做像素对照。
  - 官方游玩背景取自 `LargeTextureStore`（`osu.Game/Beatmaps/WorkingBeatmapCache.cs:65,198`）。它的 `manualMipmaps` 默认为真（`osu.Framework/Graphics/Textures/LargeTextureStore.cs:27-28`），只上传第 0 级（`TextureStore.cs:123-124`），GL 路径的缩小滤波因此是线性、不用 mipmap（`GLTexture.cs:424`）。
  - 本仓 `Texture.from(img)` 用 Pixi 默认值：不生成 mipmap（`sources/TextureSource.mjs:352`），线性（`TextureStyle.mjs:110`）。
  - 被删掉的 DOM `<img>` 由浏览器高质量缩放，那条路径反而与官方不同。

## 交出去的

- **D99（背景视频）仍归 37b。** 接入点已追加到 37b 票面「接入点」一节：
  - 视频接在 `StoryboardStage.videoSlot` 和 `getCanvasRect()` 上；
  - dim 与模糊的设置项接 `Backdrop.setTargets`；
  - 37b 开工先核对：只有视频、没有故事板元素的谱面，能不能建出视频槽。
- **19f（catch 的 Argon 外观）**：不再被本票阻塞，在本票的提交上开工。
- **43o 的 2b**：在本票提交后放行。

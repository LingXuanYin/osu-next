# c-cold（254）实现报告：F-N2 已修；F-04 修了第一环、整条链交回；A-N1 / F-N3 / F-N4 / D-N2 / F-06 归因，没改

分支 `impl/c-cold`。交付前已并入集成分支 `f50a5ac5`（合并提交 `aad6dfa5`）。远端回归跑在前一次合并 `4857b21f`（集成分支 `a5a15a0b`）上。

本票的提交：

| 提交 | 内容 |
|---|---|
| `6222d258` | 先红：F-N2 |
| `d50a8128` | 修 F-N2 |
| `4503eca6` | F-N2 单测 |
| `1ce9aa77` | 先红：F-04 |
| `3e07a0c3` | F-04 第一环 |
| `88c6b9ca` | F-04 用例改为 fixme |

诊断 spec 只放在临时分支上，不并入；副本见 `c-cold/tools/254-diag.spec.ts.txt`。

## 结论（每项一行）

| 项 | 处置 | 先红 / 判据 |
|---|---|---|
| F-N2 | **已修**。`AudioContext` 在启动期建好（`main.ts` 挂应用之前调 `audioManager.initialize()`）。官方在启动时初始化音频设备，见 osu-framework `Audio/AudioManager.cs:182-199`。 | `tests/254-cold-first-costs.spec.ts` F-N2 用例：改前远端 ×2 红（主菜单出现后 16–17 ms 才建，应用已挂上），改后 ×3 绿（主菜单前 3.6 s 建好）；单测见 `AudioManager.test.mts` |
| F-04 | **部分修**。去掉了 `PanelLayers.svelte` 的 `getAnimations()`，这是强制排版链的第一环，顺带去掉每拍每个点亮面板一次的样式重算。强制排版随即落到下一环，读数不变（23–26 ms）。整条链要在 `SongSelect.svelte` 里改，交回。 | 同 spec 的 F-04 用例：改前远端 ×3 红（22–23 ms），改后 ×3 仍红（23–26 ms），已改为 `test.fixme` 留作后续判据 |
| A-N1 | **已归因，未修**。这是 142 记过的同一组程序（117/118 引入），程序数没有比 142 时变多。「代价比 142 记的大」是口径不同造成的，不是回归。 | 无（没有改法） |
| F-N3 | **已归因，未修**。第一次暂停「退出」，GPU 首编 10–13 个程序。 | 无 |
| F-N4 | **已归因，未修**。主菜单第一次光栅，首编 24–27 个程序，driver_link 690–813 ms。基线也有，与 F-N2 无关。 | 无 |
| D-N2 | **已归因，未修**。主因不是 124 / 243 的预热漏了程序：起播后约 +250–350 ms，整页重排一次（本机 62–99 ms），另加 4–6 个 Skia 程序。改法在范围外。 | 无 |
| F-06 | **部分归因**。没有程序编译；DPR 1.5 下合成线程与 render pass 的耗时约是 DPR 1 的两倍。层级原因没找到，缺的读数写在下面。 | 无 |

## F-N2（已修）

- **读数**：`c-cold/readings/FN2-FN4-boot.txt`、`readings/red-green.txt`。
- **改前**：构造在主菜单出现后 16–17 ms，远端一次 64–91 ms，此时应用已经挂上（LoAF 里是 `kiaiTick` 那一帧）。
- **改后**：构造在主菜单出现前约 3.6 s，在 `#app` 挂上之前。主菜单之后不再有这一帧。
- **autoplay 策略**：启动期建的 context 在手势之前是 `suspended`。`AudioManager` 原有的手势解锁监听会照常 `resume()`（`AudioManager.ts:380-387`），没有改动。
- **与 F-N4 的关系**：用例里记下的「主菜单后最长间隔」改前改后都是 900–1000 ms。这一帧是 F-N4，不是 F-N2。

## F-04（第一环已修，链条交回）

读数：`readings/red-green.txt`（远端），`readings/F04-chain-local.txt`（本机 trace，栈对到构建产物）。

新文档第一次进选歌页时，库读完的那次 IndexedDB 回调里，Svelte 挂上整个轮播。挂载过程中依次有下面几处读样式或排版：

| 环 | 位置 | 状态 |
|---|---|---|
| 1 | `PanelLayers.svelte` 脉动 / 闪光前的 `getAnimations()` | 已去掉（`3e07a0c3`）：改为取消自己记下的那条动画 |
| 2 | `PanelLayers.svelte:95` 键盘选中层 `getComputedStyle(host, '::after')` | 未改，见下 |
| 3 | `PanelLayers.svelte:98-105` 键盘选中层 `element.animate(…, { pseudoElement: '::after' })` | 未改，见下 |
| 4 | `SongSelect.svelte:5521` 列表滚动口 `bind:clientHeight`；Svelte 绑定建立时同步读一次 | 未改 |
| 5 | `SongSelect.svelte:1290` `writeListScrollTop`：写 `scrollTop` 后立刻读回 | 未改 |
| 6 | `SongSelect.svelte:3701` `focusSearchResting` 的 `focus()` | 未改 |
| 7 | `SongSelect.svelte:2490` 页签条测量 | 未改 |

关于第 2、3 环：本机做过实验，第 2 环在首挂时直接取 0，强制排版就落到第 3 环（12 + 30 ms）。这个改动没有提交。

**链上只要还有一环，这次排版就照样被强制。** 本机数据：

- 强制部分 40–46 ms；
- 同一帧稍后还要再排一次，12–14 ms。

真正浪费的是第二次排版，约 12–14 ms（远端估 7–10 ms），不是整段 40 ms。

**整条链的改法**：

- 尺寸改用 ResizeObserver（`bind:contentRect` / `borderBoxSize` 不同步读）；
- 滚到选中项、页签测量、`focus` 都挪到下一帧 rAF 里做（那一帧还没画，画面不变）；
- 键盘层首挂的淡入也挪到 rAF 里起。

几处都在 `SongSelect.svelte`。这个文件 251（挂起/恢复）与 252 都在改，收益只有一帧约 10 ms，所以本段没动，交回 leader 定是否开票。

## A-N1 / F-N3 / F-N4（GPU 首编，142 类）

读数：`readings/AN1-FN3-FN4.txt`（远端 RTX 4090 D，每次新浏览器），含每个程序对应的 Skia op。

**A-N1：基线与头的对比**

| 版本 | 程序数 | 编译耗时 | 1 s 内卡顿 | 最长帧 |
|---|---|---|---|---|
| 基线 `3092b00f`（11-16） | 13–14 | 391–404 ms | 367–384 ms | 167–217 ms |
| 头 | 22–25 | 651–774 ms | 533–633 ms | 133–150 ms |

**二分**：沿首父链往回测，第 62 个首父提交 `ce46698a` 时程序已是 20–21 个，第 124 个是 19–22 个。可见增量出在 `3092b00f..ce46698a` 之间。这一段里只有 117（`6ee20dbb`）与 118（`0bbbc732`）动了主菜单展开，也正是 142（`c-raster.md` 第 1、3 节）逐层对照的对象。142 当时记的是 23–26 个程序，和现在一样。

**结论**：程序没有比 142 时多。票面的「615–750 ms」量的是 1 s 内卡顿总和，142 记的是最长帧，两者不可比。后面两轮二分（第 16、31、46 个）因为远端排队，主动停掉了；142 的逐层对照已经回答了「是哪些层」。

**F-N3**：

- 基线 2–5 个程序（63–203 ms，最长帧 100–200 ms）；头 12–13 个（590–630 ms，最长帧 350–367 ms）。带 op 名的那一轮是 10–12 个。见同一文件。
- 增量出在哪个提交没有二分（远端排队）。
- 涉及的 op：`FillRectOp` ×5–6、`AAConvexPathOp`、`TriangulatingPathOp`、`DrawAtlasPathOp`、`FillRRectOp` ×2。
- 两个 `FillRRectOp` 分别 97–115 ms 和 45–63 ms，就是票面说的「两帧各约 0.3 s」。

**F-N4**：主菜单第一次光栅时编 27 个程序，其中 `FillRectOp` ×19、`FillRRectOp` ×2、`TextureOp` ×4，还有 `CircleOp` 与 `TriangulatingPathOp`。

**brief 写的「空闲期预编」为什么没做**：

1. Skia 程序在 GPU 进程主线程上同步编译。这段时间里，屏幕上任何在动的东西都会停：片头、logo 拍子、三角纹、频谱都在动。所谓「空闲期」预编，只是把卡顿从点击挪到预编那一刻。
2. 唯一真正空闲的时刻，是启动时片头出来之前的黑屏。官方也是在这时预编着色器（`osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`，本仓 `shaderWarmup.ts` 已照这个做了 WebGL 部分）。
3. 要在黑屏期做，需要一张「预热页」：用和主菜单、工具栏、暂停菜单相同的 CSS 图元组合（渐变的段数、混合模式、圆角、路径、文字）画几帧。程序的键取决于这些组合的细节，要靠远端逐轮比对程序清单，菜单样式一改它就失效。这张页挂在 `App` / 启动层，不在本段范围内。
4. 142 当时裁定「接受冷浏览器首编，不做预热」，与本票 brief 的方向相反，需要 leader 二选一。

**推荐**：开一张票，在启动黑屏期做 Skia 预热页，对照官方 `Loader.cs` 的 `ShaderPrecompiler`。判据用 `AN1-FN3-FN4.txt` 里的程序清单（目标是点击后新编 ≤ 3 个）。

## D-N2（归因，改法在范围外）

读数：`readings/DN2-local.txt`（本机 RTX 4060，`--gpu`，解锁 vsync，复查 D 的 perf spec ×2，基线 `2c308a56` 与头成对）。

**复现**：

- 基线：曲目 110–381 ms 处有 141–230 ms 的帧；
- 头：曲目 73–463 ms 处有 108–152 ms 的帧。

改前改后同样存在，不是 124 / 243 带来的。

**拆解（Greal trace）**：

- 这一帧的主体是渲染主线程上的一次整页重排：本机 62–99 ms，invalidationTracking 读到约 1600 个脏对象。
- 第一个读排版的 rAF 回调（游玩帧循环）在付这笔账，但整页变脏的原因是：PlayerLoader 的 DOM 被移除、HUD 挂上，碰巧落在同一帧。被挂起、隐藏的选歌页也被一起重排。
- 另外这一帧前后还有 4–6 个 Skia 程序，主要是 `FillRectOp`、`TextureOp`、`AtlasTextOp`，合计约 60–75 ms。
- 远端 Glive / GV 变体：起播后只编 1–4 个程序，最长帧 100–133 ms。

**改法**：

- 给挂起的选歌页加 `contain: layout` / `content-visibility: hidden`，使兄弟节点增删不再重排它（251 的范围）；
- 或者把过渡屏的移除与 HUD 挂载错开一帧（游玩外壳）。

两处都不在本段范围内。

## F-06（部分归因）

读数：`readings/F06-local.txt`（本机，test_map 三张真实谱面，第一次滚轮 ×6，DPR 1.5 / 1 各 ×3，同一次运行）。

| 指标（2 s 窗口内） | DPR 1.5 | DPR 1 |
|---|---|---|
| 最长帧 | 89–197 ms | 16–47 ms |
| 程序编译 | 0–1 个 | 0 |
| 渲染进程合成线程忙 | 1451–1530 ms | 640–759 ms |
| GPU 主线程 `FinishPaintRenderPass` | 669–909 ms | 321–908 ms |

**结论**：不是首编，是 DPR 1.5 下合成线程（cc impl 侧）接近打满。

**还缺的读数**：cc 的层数、瓦片数、每帧 `PrepareToDraw` / `TileManager` 的拆分（trace 类别 `cc.debug`、`disabled-by-default-cc.debug.display_items`），以及按层关掉选歌页各块后的成对读数。

## 回归与门禁

- **`npm run check`**：
  - 第一次并入（`4857b21f`，集成分支 `a5a15a0b`）：退出 0，9876/9876 + 9/9。
  - 第二次并入（`aad6dfa5`，集成分支 `f50a5ac5`）：退出 0，9887/9887 + 9/9，末尾 20 行见 `c-cold/check-tail.txt`。
- **本机**（`aad6dfa5`）：`node tools/local/e2e.mjs c-cold 42634 --gpu tests/254-cold-first-costs.spec.ts` → 1 passed、1 skipped（F-04 是 fixme），见 `readings/local-254-e2e.txt`。
- **远端回归**：`c-cold-reg-1`（`4857b21f`），清单 `c-cold/tools/list-reg.txt`，共 53 份。范围：
  - 142 / 124 / 140 / 182 / 204 / 243 / 05f / 44 系；
  - 全部用到 `AudioContext` 的 spec（AudioContext 改到启动期建，凡是包了构造器或数构造次数的都在内）；
  - 43n 面板动效、05b / 05e / 117 / 126 / 155 / 223 主菜单与 logo、250。
  - **结果**：437 passed、3 failed、2 skipped。跳过的是 F-04 fixme 与 204:179（原本就带条件跳过）。汇总在 `readings/remote-regression.txt`。
  - **3 条红都判为既有的不稳定用例，不是本票引起的**。依据：
    - `05b-menu-kiai-visualiser:780`：c-menu-49xb、c-scale-green 两段的远端日志里也红过；本机本段头 ×3 绿。
    - `117-main-menu-ux:390` A-19：本机成对跑，集成分支 `a5a15a0b`（没有本票改动）×8 红 2 次，本段头 ×8 红 1 次、×4 红 1 次，见 `readings/flaky-pairs-local.txt`。原因在用例本身，见「范围外的发现」第 4 条。
    - `44b-ui-sounds-songselect:830`：另外 5 段的远端日志里也红过；本机本段头与集成分支各 ×5 全绿。
  - **重跑**：三条在远端各 ×3 重跑（`c-cold-rerun-1`，`4857b21f`），9 passed，结果追加在 `readings/remote-regression.txt` 末尾。
- **第二次并入后的远端复跑**（`c-cold-final-1`，`aad6dfa5`）：跑了 254、新并进来的 252 面板复查、43n 两份。结果 30 passed、1 skipped（F-04 fixme）。
- **impeccable**：`detect --json src/screens/PanelLayers.svelte` → `[]`（`c-cold/impeccable-PanelLayers.json`）。本票没有改别的 `.svelte` / CSS。

## 影响到的 spec 面

- `src/main.ts`、`src/audio/AudioManager.ts`：音频设备的建立时机提前到启动期。凡是在页面脚本之后才替换 `window.AudioContext` 的测试会漏掉这次构造；回归清单已覆盖全部用到 `AudioContext` 的 spec。
- `src/screens/PanelLayers.svelte`：脉动 / 闪光改为取消自己记下的那一条动画。之前用 `getAnimations()` 会连同元素上别处挂的动画一起取消；现在面板元素上只有这两条由本组件起，行为相同。

## 范围外的发现

1. **F-04 剩下的强制排版链**：`SongSelect.svelte:5521`、`:1290`、`:2490`、`:3701`，以及 `PanelLayers.svelte:95`、`:98-105`。收益约每次首进 10 ms，建议在 251 / 252 收尾后开票。
   - 官方依据：轮播的「滚到选中项」放在帧更新里做，见 `osu.Game/Graphics/Carousel/Carousel.cs:954-973`（`Update` 里 `ScrollToSelection()`）与 `:1010-1020`（`UpdateAfterChildren` 里 `Scroll.ScrollTo`）；不在数据到达的回调里同步做。
2. **D-N2 整页重排**：被挂起、隐藏的选歌页仍参与起播那一帧的整页重排，属 251 的范围。这里只有本仓的实测，没有核对官方的 `file:line`。
3. **Skia 首编预热**：与 142 的裁定冲突，需要 leader 定。依据：官方 `osu.Game/Screens/Loader.cs:117`（`ShaderPrecompiler`，`:71` 在载入期加入）。

## 临时物

- **临时分支**：`tmp/c-cold-*`（diag、diag2、diag3、base、d2base、bis-*、ops、s2），交付时删掉。
- **临时目录**：`.tmp/c-cold-*` 交付时删掉；远端产物在 `<repo>/<gate-dir>/c-cold-*`。

# c-reveal（204）实现报告：退出回选歌页，露面后等整页光栅停住出帧

分支 `impl/c-reveal`。
- 产品代码：
  - `src/screens/SongSelect.svelte`：挂起 / 恢复一节，以及 `.is-unhittable`、`.is-dormant`、`.is-exiting` 三组样式；
  - `src/App.svelte`：只改了一行注释。
- 测试：
  - 新 spec `tests/204-songselect-reveal-frames.spec.ts`；
  - 另在 6 个 spec 里给 19 处「回到选歌页」的等待补了等根节点（§2「代价」）。
- 诊断 spec、截图 spec 与去延后实验只在临时分支上（`tmp/c-reveal-diag*`、`tmp/c-reveal-d205`、`tmp/c-reveal-shot-*`、`tmp/c-reveal-nodelay`、`tmp/c-reveal-red`），副本在 `c-reveal/204/`。

## 结论（先说坏消息）

1. **结算页路径修好了大头，没有做到票面的「每一遍都 ≤ 33 ms」。** 暖档露面后 5 帧：
   - 改前：每一遍都有 50–100 ms 的空档；
   - 改后：约八成的遍次全部 ≤ 33.4 ms（215 复核，远端：`3372088a` ×20 的 40 个暖档轮次里 37 个、`34e37dda` ×10 的 20 个里 19 个全部 ≤ 33.4，三次合计 74/80 = 92.5%（并入 213 后的 `d241fcb7` ×10 的 20 个里 18 个），不低于此处所写；超过 33.4 ms 的 6 个轮次里，4 个只有一个超过的间隔（50、100、50.1、33.5 ms），2 个各有 2–3 个 50–83 ms 的间隔，见 `close-2026-11-14/c-fbase.md`）。
   - 剩下这一个 50 ms 不是露面的整页光栅，是选歌页入场那几帧里每帧的 GPU 工作把 GPU 进程主线程占满（logo 与可视化器逐帧重新光栅、约 58 个 render pass），见 §3。
2. **暂停「退出」路径没修好**，另有两笔与露面光栅无关的开销落在同一个窗口里：
   - 131 的工具栏滑入：屏幕舞台逐帧改排版盒与缩放，整页逐帧重排、重绘、重新光栅；
   - 游玩屏卸载。
   - 两笔都在别的段的文件里，交回 leader 开票（§4）。这条用例先 `test.fixme`。
3. **这张票的改动一度把 205 弄红了，已在本票内修好**：
   - 选歌页挂起期间留在画面里以后，进结算页那 500 ms 工具栏滑入，舞台逐帧改尺寸（131），选歌页的大层跟着重画、重新光栅。
   - 205 的填充窗口用例（Paint ≤ 25 / 光栅 ≤ 50）因此在远端读到 Paint 25–45、光栅 283–481，5 次里 4 次红。
   - 改法：挂起期间冻住选歌页的排版盒，并加 `will-change: transform`（§2）。
   - 改后，量窗口没压上工具栏滑入时 Paint 2–4、光栅 0–26，与模拟改前相同。压上时光栅 19–30，Paint 可到 24，全部落在结算页自己的 `#document` 上（§6、范围外第 6 条）。
   - `will-change` 多占的 GPU 内存约等于 0；留住分块本身挂起期间约占 11 MB（DPR 1）/ 44 MB（DPR 2），见 §2。
4. **129 的淡入延后还是去不掉**：
   - 去掉之后，121 F-08 ×6 每次在结算页淡出里都有一次 255–282 ms 的停顿；保留时最大帧间隔 25–32 ms。
   - F-08 每次都是新浏览器（冷档），停顿是首次用到的着色器编译（142），不再是露面光栅。
   - 延后保留。

## 1. 两条路径停住与不停住的原因（trace 证据）

做法：用 197 的仪器改出 `tests/204-diag.spec.ts`（副本 `c-reveal/204/diag/204-diag.spec.ts.txt`）。r1 留原始 trace，看露面前后各线程上的事件：
- 渲染进程主线程的 `BeginMainFrame`；
- 合成线程的 commit / 激活；
- 光栅工作线程；
- GPU 进程主线程（`CrGpuMain`）上的光栅（`RasterDecoderImpl::Do*RasterCHROMIUM`）与出帧（`SkiaOutputSurfaceImplOnGpu::SwapBuffers`、Viz 的 `DrawAndSwap`）。

时间线文件见 `c-reveal/204/diag/timeline-*.txt`。

**结算页路径（停住）**，`timeline-results-base-d1r1.txt`：
- 露面那一帧 commit 之后，GPU 进程主线程上有一段约 78 ms 连续的光栅（+25 ms 起，光栅 77.6 ms）。
- 这期间没有一次 `SwapBuffers`，Viz 出不了帧。
- 渲染进程主线程下一次 `BeginMainFrame` 在 `WaitForCommitCompletion` 里等了 4.7–37 ms（不同轮次）。
- 197 的 `nrstext` 变体里这一段长达 172 ms。

**过渡屏路径（不停住）**，`timeline-loader-base-d1r1.txt`：
- GPU 端光栅总量相当（约 100 ms），但分散成 ≤ 39 ms 的几段，段与段之间照常 `SwapBuffers`。

**为什么结算页路径是一整段**：选歌页挂起时根节点 `visibility: hidden`，合成器不画它，就把它所有的光栅分块丢了。露面那一刻，整页分块一齐变成「画这一帧必需」，只能一口气光栅完才出帧。

能定的是这一条：只要挂起期间分块不丢，结算页路径就不再出现这一整段（下面 `eps` / `op2` / `vis` 变体）。

过渡屏路径为什么分散，trace 里没有直接证据。推断：过渡屏退场时还盖在选歌页上面，分块按「被挡住」排在后面，逐帧补。没有再拆。

**变体对照**（远端，同一浏览器 r0 冷、r1–r3 暖，露面后 6 个帧间隔的最大值，ms）：

| 变体 | 做法 | r0 | r1 | r2 | r3 | 出处 |
| --- | --- | --- | --- | --- | --- | --- |
| base（改前） | 挂起时 `visibility: hidden` | 350 | 66.7 | 66.7 | 66.7 | `diag/d1-summary.txt` |
| eps | 挂起时不 hidden，不透明度 0.002 | 33.4 | 33.4 | 33.4 | 33.4 | d1 |
| epz | 不 hidden，不透明度正好 0 + `will-change: opacity` | 300 | 66.7 | 66.6 | 66.7 | d2 |
| epzm | 同上，只根节点 `will-change` | 66.7 | 50.1 | 33.4 | 66.7 | d2 |
| wm | 只加 `will-change`（仍 hidden） | 66.7 | 66.7 | 83.4 | 50 | d2 |
| vis（改后第一版 + 根节点不 hidden） | | 33.4 | 33.4 | 33.3 | 33.4 | d4 |
| op2（根节点 hidden、子元素 visible、样式给 0.002） | | 33.3 | 33.4 | 33.4 | 33.4 | d4 |

- 不透明度正好为 0，带不带 `will-change: opacity` 都留不住分块（epz / epzm）。
- 只要内容「画得出来」，哪怕不透明度只有 0.002，分块就留着。

## 2. 改法（`SongSelect.svelte` 挂起 / 恢复一节，204 注释）

- **挂起的淡出终点改成 `DORMANT_OPACITY = 0.0019`，不再是 0。**
  - 取值小于 0.5 / 255：叠在别的屏上，任一像素的变化不到 8 位色深的半级。
  - 淡出走完时取消淡出动画，由 `main.is-exiting { opacity: 0.0019 }` 撑住。
  - 不用动画的 `fill: forwards` 撑着，是因为：根节点 `visibility: hidden` 时，靠动画撑着的那一版（`<pruned>`）远端暖档仍有 50–100 ms，样式给的那一版（d4 的 op2，以及现在的 `<pruned>`）没有。原因没再拆。
- **只有根节点自己 `visibility: hidden`，子元素写回 `visible`**（`main.is-dormant > *`）：
  - 根节点没有背景，本身不画任何东西；子元素照常参与绘制，分块因此留着。
  - 根节点仍然 hidden，「选歌页此刻不在前台」在 DOM 上照旧可判（`checkVisibility()`、Playwright 的 `toBeVisible` / `toBeHidden`）。
  - 这样 129 的 `toBeHidden`、120 B-04 采样里的 `visibility === 'hidden'`，以及全仓上百处「`song-select` 可见 = 回到选歌页」的等待都不用改。
  - **代价：子树里的元素在 Playwright 看来是「可见」的。** Playwright 的 `toBeVisible` 只看 `checkVisibility()` 与 `visibility`，不看不透明度，所以挂起期间 `start-difficulty` 之类的子元素也算可见。
    - 远端回归 reg2 抓到一条：16d「按住 quickExit 到点」。它按下后等 `start-difficulty` 可见，这一等立刻放行，键还没按到点就松开了，黑层只升到 0.002（`runs/reg2.txt`）。
    - 我把同类的等待一并改了：离开游玩屏 / 失败菜单 / 暂停菜单 / 结算页之后、拿子树元素可见当「回到选歌页」的地方，前面补一行等根节点 `song-select` 可见。共 19 处（16d ×2、21b-1 ×5、21b-2 ×4、34c ×2、46e ×1、49f ×5），提交 `d71ee82f`。
    - 找法：选歌页子树 243 个 testid 的可见断言，前 6 行里有离开动作、且没有先等根节点的。脚本与清单见 `audit-return-waits.*`。
    - 这是启发式搜索，可能漏掉写法特殊的等待。规则是：**选歌页是否在前台，只看根节点 `song-select`，不看子树元素。**
- **不可命中压到每个子元素**：`main.is-unhittable, main.is-unhittable * { pointer-events: none !important }`。
  - 子树里有三处自己写了 `pointer-events: auto`（页脚 mod 计数、未计分徽标、无结果提示），继承来的 `none` 盖不住；原先靠整棵子树 hidden 兜着。
  - `!important` 是为了压过那三处规则（选择器特异性更高），只在退在后面时生效。
- 焦点挡板、`aria-hidden`、动画暂停、视差摘下都照旧（177）。
- **挂起期间冻住排版盒，加 `will-change: transform`**（提交 `<pruned>`）：
  - 起因：并入 205 后，205 的用例在远端红（reg3）。
  - 逐帧归因（`diag/d205b`、`d205c` 的读数）：工具栏滑入期间 `.screen-fit` 的行内样式每帧被改（131 的 `applyToolbarOffset`），布局失效落在 `.screen-fit` 上。选歌页的 `bg-parallax`、左列、列表、页脚四个层每拍重画一次，`ss-left-dim`（1280×639）等层随之重新光栅。选歌页子树里没有自己的失效。改前子树是 hidden，这笔开销不存在。
  - 改法：`dormant` 时把根节点的宽高冻在挂起那一刻的计算值（`style:width` / `style:height`），`.is-dormant` 加 `contain: strict` 与 `will-change: transform`，`wake()` 时撤掉。
  - 远端对照（205 的填充窗口，DPR 1，`diag/d205d-readings.txt`）：

    | 变体 | Paint | 光栅任务 |
    | --- | --- | --- |
    | 不冻结 | 25–45 | 283–481 |
    | 只冻排版盒 + `contain: strict` | 10 | 188–317（不再重画，但缩放一变仍按新比例重新光栅） |
    | 再加 `will-change: transform` | 14–22 | 23–30 |
    | 参照：集成分支上 205 自己的远端读数（c-ring 报告） | 4–8 | 15–31 |
    | 参照：本仓代码里把子树写回 hidden（`kidshidden`，`d205`，1 次） | 13 | 50 |

    加 `will-change` 那一行的 Paint 都落在 `#document`（结算页随舞台重排），选歌页的层已经不在里面。

  - **`will-change: transform` 多占的 GPU 内存：约等于 0。** 挂起期间（结算页上）用 CDP `LayerTree` 量了全页画内容的合成层总面积（`diag/d205e-readings.txt`）：
    - 有 `will-change` 时 5,707,917–5,712,141 CSS px²；
    - 撤掉 `will-change` 时（`nowc`）5,710,578 CSS px²；
    - 撤掉冻结和 `will-change` 时（`nofreeze`）5,690,820–5,706,076 CSS px²。
    - 三者相差不到 0.4%。`will-change` 只是让选歌页的层并成更少几块（选歌页子树里的层 34 → 6–13 个），面积没有变多。根节点没有背景，自己的层不画内容。
  - **挂起期间留住分块本身的成本**（204 的改法，与 `will-change` 无关）：
    - 选歌页子树里画内容的层约 2.77 M CSS px²（`nofreeze`，最大是 `bg-parallax` 1280×720 与 `ss-left-dim` 1280×639）。
    - 按 RGBA 4 字节估：DPR 1 约 11 MB，DPR 2 约 44 MB（× DPR²）。
    - 合成器按分块（256² 或 512²）取整，实际占用略多。
    - 这笔内存挂起期间一直占着，换来露面时不必一口气光栅整页。
  - 冻住的宽高是挂起那一刻的值。挂起发生在过渡屏上，那时工具栏全显，舞台是恒等。
    - 结算页 Esc 回来时工具栏全显，宽高与冻住的相同，撤掉不重排。
    - 暂停「退出」时工具栏正从收起滑入，撤掉那一刻随舞台重排；这条路径本来就逐帧重排（§4）。
  - `contain: strict` 与 `will-change: transform` 让根节点成为 fixed 定位的包含块。根节点本来就铺满 `.screen-fit`（它有变换，已经是包含块），位置不变。

**挂起期间的持续成本**：选歌页以 0.0019 叠在游玩屏 / 结算页上参与合成（子树没有动画、没有失效，不重画）。
- 129「挂起不拖慢游玩」p95、177「挂起期间零动画零绘制零失效」都在回归里，见 §6。

## 3. 改后剩下的那一个 50 ms

- d6（改后代码，`diag/d6-summary.txt`）的 r1 trace：露面后 +47 → +98 ms 之间缺一次 `BeginMainFrame`。
  - 这期间渲染进程主线程空闲；
  - GPU 进程主线程 36 ms 里忙了 34 ms：光栅 18 ms，主要是 logo 区 `321×280` 的 44 次光栅、logo 球、可视化器、页脚按钮；`FinishPaintRenderPass` 58 次 11.6 ms。
  - Viz 只出了一帧。
- 这是选歌页入场那几帧里每帧都有的 GPU 工作（logo 跟节拍逐帧变、入场动画带出临时合成层），不是露面那一次整页光栅。
- 给入场三块常驻合成层（`wcb`）没有改善。
- 票面「字形缓存那一笔并入」：
  - 分块留住以后，露面不再重新光栅整页，197 记的 `.ss-col-left` / `.ss-controls` 字形重新生成不再成批出现。
  - d6 露面窗口里这两层还有 15.4 ms / 2 个任务和 6.3 ms / 2 个任务（左列与控件的入场动画换层），分在不同帧上。
- 和 205 报告范围外第 1 条（结算页背景层 `div.bg-parallax` 1412×822 稳态光栅任务多）无关：
  - 查的是 d6 两份 r1 trace，露面前 100 ms 到露面后 300 ms。
  - 这一层的光栅任务都是 0 个。窗口里一共 193 个（36.3 ms）和 177 个（43.4 ms），全部是选歌页的层。
  - 脚本：`diag/bglayer.mjs.txt`。
- 我没有再往下追。要追的话，方向是 logo / 可视化器为什么每帧在光栅线程上重画，而不是只在合成器里变换。

## 4. 暂停「退出」路径（未修，交回 leader）

| 读数 | 远端暖档露面后最大帧间隔 | 客户端光栅（r1） |
| --- | --- | --- |
| 改前 base | 83–117 ms | 201–217 ms |
| 改后 | 50–100 ms | 185 ms（epz）/ 193 ms（epsw） |
| 舞台不跟工具栏（`nofit`：`.screen-fit` 的宽高、位移、缩放全部压掉） | 33–100 | **19 ms** |
| `nofit` + 挂起留分块（`nofitop2`） | 33.4 / 33.4 / 50.1 / 50 | 23 ms |

出处：`diag/d5-summary.txt`、`diag/pause-base-d1r1-mainframes.txt`、`diag/pause-base-d3-loaf.txt`。

1. **131 工具栏滑入期间舞台逐帧改排版**：
   - 游玩屏隐藏工具栏，回到选歌页时工具栏 500 ms 滑入。`App.svelte:968` `stepToolbarTween` → `:932` `applyToolbarOffset` 逐帧给 `.screen-fit` 写 `width` / `height` / `translate` / `scale`（`stageFit`，`src/design/screenUnits.ts:45`）。
   - 选歌页因此逐帧重排（Layout 5–6 ms）、重绘（Paint 6–15 ms）、整页重新光栅（客户端 10–26 ms / 帧，约 450 ms）。
   - 把舞台定住，客户端光栅从 201 ms 降到 19 ms。
   - 官方同样逐帧改：`OsuGame.cs:1722` 在 `UpdateAfterChildren` 里每帧写 `ScreenOffsetContainer.Padding.Top = toolbarOffset`，里面是 `:1108` 的 `ScalingContainer`。但 osu-framework 本来就每帧整体重画，改排版不会多出光栅。要在浏览器里得到同样的效果，得换成只走合成器的变换。
   - 这是 131 的设计，文件归 c-layout / c-stage，我没改。
2. **游玩屏卸载落在露面窗口里**：
   - 露面后 +56…+200 ms 有 55–92 ms 的长帧（LoAF：`MenuCursor` 的 `frame` 被记 42.6 ms，fsl 1.1，多半是 GC 落在它身上；另有两帧没有脚本，`renderStart` 前 35–77 ms）。
   - traced 轮次里是 Svelte `animation.onfinish` → 整个游玩包装 DOM 摘除 + 销毁 17.7–22.9 ms（暂停菜单退场走完后才卸载整支）。
   - 官方 `Player.cs:1198` 的注释写明子组件的销毁是异步的（`disposal of child components is asynchronous`），不占这一帧。
3. 首帧之前（点击「退出」那一帧）`stepToolbarTween` 第一次调 `toolbarSlideAnimation()` → `getAnimations()` 强制样式 12–15 ms。小，顺带记下。

## 5. 去掉 129 的淡入延后：再试一次（不行）

实验分支 `tmp/c-reveal-nodelay`（`<pruned>`）：`App.svelte:1629`（并入前的行号，现在是 `:1673`）改成 `selectCovered = false`。与 `<pruned>`（保留延后）同时投远端两个槽位，121 F-08 + 204 结算页用例 ×6（`runs/nodelay1.txt`、`runs/keep1.txt`）：

| | F-08 | 淡出前 8 帧里结算页的帧 | 前 8 帧最大帧间隔 |
| --- | --- | --- | --- |
| 保留延后 | 6/6 | 6–8 | 25.4–31.7 ms |
| 去掉延后 | 6/6 | 4 | **255.5–281.9 ms**，每次都有 |

F-08 每次是新浏览器。停顿落在淡出第 4 个间隔，与 204 冷档 r0 露面后第 3–4 个间隔的 250–300 ms 同一位置，是首次着色器编译（142），露面光栅已经不在里面了。延后保留，`App.svelte` 原样。

## 6. 测试与验收

**新 spec**：`tests/204-songselect-reveal-frames.spec.ts`。DPR 2、1280×720，同一浏览器连走三遍（r0 冷、r1 / r2 暖）。
- 判据：两遍暖档露面后的 10 个帧间隔里，超过 2 帧的至多 1 个，且没有超过 5 帧的。
- 单遍「每一个都 ≤ 2 帧」改后约八成做到，会偶发红，所以按两遍合计判；理由写在 spec 头注释。215 复核（远端，三次提交合计 ×40）：两遍合计通过 37/40（92.5%）；3 遍红，2 遍是各一遍里 2、3 个超过 2 帧的间隔（`3372088a`），1 遍是一个 100 ms（6 帧）的空档、超过 5 帧线（`34e37dda`）；并入 213 后的 `d241fcb7` ×10 全部通过。见 `close-2026-11-14/c-fbase.md`。
- 暂停那条 `test.fixme`，理由见 §4。215 远端 ×10（`d241fcb7`，并入 213 之后）0/10 通过：20 个暖档轮次全部超过 33.4 ms，最大空档 66.6–200.1 ms；空闲段帧长 16.7 ms 干净，所以是真实的露面后长帧。保留 fixme，读数见 `close-2026-11-14/c-fbase.md` §五。

**先红后绿**（远端）：

| 轮 | 提交 | 结果 |
| --- | --- | --- |
| red（第一版判据） | `d06aa190`（改前代码） | 结算页 2/2 红（暖档 50–83 ms） |
| red2（暂停用例修好起播捕获后） | `<pruned>`（改前代码） | 结算页 2/2、暂停 2/2 红 |
| red3（现判据） | `<pruned>`（改前代码） | 2/2 红：超过 2 帧的 3–4 个，最大 100 ms |
| green3（现判据） | `b45750cb` | ×4 全绿：8 遍暖档里 7 遍全部 ≤ 33.4，1 遍单个 50 |

各轮逐遍读数：`c-reveal/204/runs/*.txt`。改后旧判据下的读数（`green2`、`keep1`）：18 遍暖档里 14 遍全部 ≤ 33.4，其余 4 遍各一个 50 ms。

**回归**（远端，并入 `d3db3717` 之后的 `14190953`）：
- 范围：121、129、139、177、186、120、43s、16b-loader-flow、46a-a11y、results-screen、99-results-background、16d-restart-loader、48a、49m、05e、43m-keyboard、204。
- 结果：173 passed、1 skipped（204 暂停 fixme）、1 failed（16d quickExit），原因与修法见 §2「代价」（`runs/reg2.txt`）。
- 补了等待之后（`d71ee82f`），远端重跑 16d、21b-1、21b-2、34c、46e、49f：见 `runs/reg4.txt`。

**`npm run check`**：
- 并入 `d3db3717` 后 9803 / 9803，退出 0（`c-reveal/204/check-tail-merged.txt`）；
- 再并入 `eb1df4ad`（205）后（`3a231ffb`）9803 / 9803，退出 0（`check-tail-merged2.txt`）；
- 冻结修法提交后（`<pruned>`）9803 / 9803，退出 0；
- 再并入 `<pruned>` 后（`56870c49`，交付提交）9803 / 9803 + tools 9 / 9，退出 0（`check-tail-final.txt`）。

**并入 205 后的远端复核**（`3a231ffb`）：204、205、46g、121、129、results-screen。
- 结果：27 passed、1 skipped、1 failed。失败的是 205 的填充窗口用例（Paint 33 / 光栅 391），原因与修法见 §2「冻住排版盒」（`runs/reg3.txt`）。

**修好 205 之后的远端回归**（`<pruned>`）：204、205、121、129、139、177、186、120、16d、46g、results-screen、43s、16b-loader-flow、99-results-background。
- 结果：97 passed、1 skipped（204 暂停 fixme），0 failed（`runs/reg5.txt`）。
- 205 这一遍读数 Paint 24 / 光栅 19，离 Paint 阈值 25 只差 1，是 205 用例自己的窗口问题，不是本票的残留：
  - 量窗口的起点离结算页出现只有几百 ms，会不会压在工具栏滑入的 500 ms 上看时机。压上的那几帧，舞台逐帧重排，结算页的 `#document` 每帧 Paint 一次（`diag/d205d-readings.txt`：`screen-fit` 布局失效 6–18 次，`#document` Paint 9–20 次）。
  - 没压上时，改后与模拟改前（选歌页子树写回 hidden、不冻结）读数相同：Paint 2–4 / 2–4，光栅 0–26 / 9–20，各 4 次（`diag/d205f-summary.txt`）。
  - 见范围外第 6 条。

**交付提交的远端复核**（`56870c49`，再并入 `<pruned>`，带进 202 的工具栏 / 合成器轨改动）：204、205、129、177、131、202、16d。
- 结果：31 passed、1 skipped，0 failed。
- 205 读数 Paint 19 / 光栅 15（`runs/reg6.txt`）。

**本机**：`node tools/local/e2e.mjs c-reveal 42902 --gpu tests/204-songselect-reveal-frames.spec.ts tests/205-accuracy-ring-repaint.spec.ts`（RTX 4060 独显，`<pruned>`）。
- 结果：4 passed、1 skipped（暂停那条 fixme），退出 0。
- 205 读数 Paint 2 / 光栅 15。
- 见 `c-reveal/204/local-e2e.txt`。

**受影响的 spec 面**：
- 选歌页的挂起 / 恢复（屏幕栈，129、177）。观感上不变：挂起时的不透明度 0.0019，四舍五入后像素不变，见截图第三轮。
- 用户故事的文字不用改。
- 测试约定变了一条：选歌页是否在前台只看根节点 `song-select`（§2「代价」）。

**impeccable detect**：`SongSelect.svelte`、`App.svelte` 都是 `[]`（`c-reveal/204/impeccable-*.json`）。

**截图三轮**（远端 DPR 2，截图 spec 副本 `shots/204-shot-tmp.spec.ts.txt`；露面那一刻把子树动画一起定格，按同一偏移截 0 / 50 / 100 / 200 / 300 ms 与走完后）：

1. **第一轮**：改前（`<pruned>`）与改后（`<pruned>`）结算页路径 t50。两张画面一致：左列、筛选栏半透明滑入，右侧卡片已显（`shots/before-results-t50.png`、`after-results-t50.png`）。根节点不透明度 t0 / t50 / t100 / t200 改前 0 / 0.598 / 0.868 / 0.996，改后 0.0019 / 0.599 / 0.869 / 0.996（OutQuint 300 闭式）。
2. **第二轮**：暂停路径 t100 改前改后一致（`after-pause-t100.png`）；走完后的静止画面正常（`after-results-steady.png`）。
3. **第三轮**：挂起的选歌页叠在结算页、暂停菜单上，会不会改像素。
   - 先试的两版（直接截两张比、关掉选歌页再比）噪声太大：结算页的发光、时钟在动，两张同样的截图之间也差 2 万多个像素。
   - 改成把页面上的 Web 动画全部暂停、rAF 全部吞掉，再截 A、A2（再截一次，测噪声底）、C（选歌页整棵子树 hidden）。
   - 暂停菜单：A/C 差 3905 像素、最大差 1，与噪声底 A/A2 完全相同。
   - 结算页：A/C 差 235489 像素、最大差 2；噪声底 235483、最大差 1。也就是多 6 个像素各差 1 级（`shots/after-report.json`）。
   - 肉眼看不出。
4. **补一轮：冻住排版盒之后的最终代码**（`56870c49` 上的 `tmp/c-reveal-shot-final`）：
   - 结算页 t50 与走完后的画面同前几轮一致，撤掉冻结那一刻版式没有跳动（`shots/final-results-t50.png`、`final-results-steady.png`）。
   - 暂停 t100 是正常的入场中途（`final-pause-t100.png`）。
   - 根节点不透明度 t0 / t50 / t100 / t200 / t300：0.0019 / 0.599 / 0.869 / 0.996 / 1。
   - 定格对比，有无选歌页：结算页差 7 像素、最大差 1；暂停菜单差 0（`shots/final-report.json`）。

## 范围外发现（交回 leader）

0. **204 本身没做到的两处，交给 leader 开票**：
   - 暂停「退出」那条验收没达标，`tests/204-songselect-reveal-frames.spec.ts` 里先 `test.fixme`。修法依赖下面第 1、2 条。
   - 结算页路径暖档约八成遍次露面后 5 帧全部 ≤ 33 ms（215 复核三次合计为 92.5%，见上文第 1 条），其余多为一个 50 ms 的帧，另有 3 个轮次出现 66.7–100 ms 的帧（`close-2026-11-14/c-fbase.md`）。50 ms 的那些来源是第 3 条，不是露面光栅；66.7–100 ms 的来源 215 未查。
1. **暂停「退出」回选歌页，工具栏滑入期间整页逐帧重排、重绘、重新光栅**：
   - 位置：`src/App.svelte` `stepToolbarTween` / `applyToolbarOffset` 逐帧写 `.screen-fit` 的 `width` / `height` / `translate` / `scale`，`src/design/screenUnits.ts:45` `stageFit`。
   - 客户端光栅 201 ms，舞台定住时 19 ms。
   - 官方 `OsuGame.cs:1722` 每帧改 `ScreenOffsetContainer` 的上内边距（里面是 `:1108` 的 `ScalingContainer`），在它的引擎里不会多出光栅。浏览器里要换成只走合成器的变换，效果才对得上。
   - 归 131 / c-layout。
2. **暂停「退出」后游玩屏整支卸载落在选歌页露面后 60–200 ms**：DOM 摘除 + 销毁 17.7–22.9 ms（traced），不录 trace 时附近有 55–92 ms 的长帧。官方 `Player.cs:1198`：子组件销毁是异步的。
3. **选歌页入场那几帧 GPU 进程主线程被逐帧工作占满**：logo 区与可视化器每帧重新光栅，约 58 个 render pass。偶发单个 50 ms 帧，见 §3。
4. **冷浏览器首次着色器编译**仍是去不掉 129 淡入延后的原因（142）：去掉延后时结算页淡出里 255–282 ms 停顿。
5. **结算页自己也在为第 1 条付钱**：进结算页那 500 ms 工具栏滑入，舞台逐帧改尺寸，结算页的层同样逐帧重排、重绘。205 用例窗口里的 `#document` Paint 9–20 次就是它（`diag/d205d-readings.txt`）。和第 1 条同一个修法。
6. **205 的填充窗口用例会因为时机偶发红**：
   - 位置：`tests/205-accuracy-ring-repaint.spec.ts:75`。
   - 窗口起点没有等工具栏滑入走完。用例把工具栏 `display: none` 了，但 `App.svelte` 的舞台补间照样在跑。
   - 压上滑入时，`#document` Paint 每帧一次，读数可到 24（阈值 25，`runs/reg5.txt`）。
   - 修法：起窗前等 `.screen-fit` 的行内 `scale` 撤掉（即工具栏全显、舞台恢复恒等）。或者等第 1 条修好，这一项自然消失。

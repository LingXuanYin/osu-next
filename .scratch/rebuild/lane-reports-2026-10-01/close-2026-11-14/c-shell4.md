# c-shell4 收尾报告：162、163

分支 `impl/c-shell4`（基于集成分支 a7bba3bb，已并入 db9c6fb3）。远端读数来自 RTX 4090 D 槽位，截图在本机。

## 162 站点图标：做了

- 核对：`public/favicon.svg` 确是 Vite 模板的闪电（路径起点 `M25.946 44.938`，紫蓝渐变），`index.html:5` 引用它。生成主菜单 logo 的是 `MenuLogo.svelte`（CSS 球 + 三角纹），不是 SVG 生成模块，所以按它的结构手绘了 64x64 的简化版。
- 新图标：竖向渐变球（`#ff66ab` → `#cc5289`，官方 `OsuLogo.cs:187-192` 写在 C# 里的值，可抄）+ 三枚半透明白三角（对应球面三角纹）+ 白环。无滤镜、蒙版、模糊，760 B，纯 ASCII，没有取 osu-resources 的任何东西。
- 先红：`src/faviconRaster.test.mts` 新增两条（无 Vite 模板的路径与色值特征；用主菜单球的渐变色）。改前的 favicon 上这两条红，改后绿（node --test 4/4）。
- 截图三轮（`c-shell4/162/`，亲眼看过）：第 1 轮白环偏细，16 px 下像一个小点，三角几乎看不见；第 2 轮环加粗到 r13 / 描边 8.5、三角 `.22`，16 / 32 / 64 px 在亮色（#f1f3f4）与暗色（#202124）标签栏背景下都认得出是粉球白环；第 3 轮复看 32 px DPR 1 的小图，同样清楚。
- 验收里的「155、05d 在远端全绿」：155、05d 在远端 ×1 绿（163 的回归清单里，见下）；它们不读 favicon 图形，只读帧时间。

## 163 工具栏第一次出现的强制布局：没有达成验收，已撤回，停下等裁定

结论放前面：brief 的做法（把读几何、读计算样式挪走）试过了，强制读确实能降到 0，但那一帧没有变短，因为同一份脏样式的重算被后面的第一次读接了过去。源码改动已全部撤回，留下的只有测量仪器（spec）和诊断。

### 核对 brief 的两个说法

- 点击处理 58–88 ms、与 `handleActivateLogo` 里的 `buttonEls[1]?.focus()` 有关：**不成立**。仪器把读接口（`getComputedStyle`、`getAnimations`、`getBoundingClientRect`、`focus`、`scrollIntoView`、offset/client 几何）包了一层、记耗时与调用栈。点击窗口内 `focus()` 只有 0.5 ms，点击处理（派发到 Svelte 刷新完）暖档 13–32 ms、冷档 18–31 ms，12 次里 11 次已在 ≤ 30 ms。58–88 ms 那三次读数，在这个量法下没有复现。没有改。
- 200 ms 后那一帧强制样式与布局：**成立**。改前 ×6 冷 / ×6 暖：`App.svelte` 的 `applyToolbarStep` 之后，`Toolbar.svelte` 起位移动画时 `animateProp` 读 `getComputedStyle(el).getPropertyValue('translate')`，第一次读 11–32 ms（把刚挂上的工具栏子树样式重算同步做掉）；`NotificationTray.svelte:433` 的 `top` 补间起点读计算样式 17–20 ms（在同一帧里，第一个读的付钱）；`App.svelte` 的 `toolbarSlideAnimation()` 的 `getAnimations()` 每次刷样式。

### 做过的改动与读数（同一份 spec，远端 ×6 冷 + ×6 暖）

改动：`animateProp/tweenTo` 新增调用方给的起始值（工具栏出现给收起姿态，托盘 `top` 给上一次目标）；`App` 改从动画原语的登记表取位移动画。

| | 窗口内工具栏自己读的 `showForced` | 共享 logo 读几何 `logoReads` | 合计 | 点击后 150–450 ms 最大帧间隔 `maxGap` |
|---|---|---|---|---|
| 改前 暖 | 19–22 | 22–25 | 43–48 | 33 ms x5、67 ms x1 |
| 改后 暖 | 0–0.5 | 27–42 | 27–43 | 33 ms x6 |
| 改前 冷 | 21–35 | 5–39 | 29–65 | 50–117 |
| 改后 冷 | 0–0.7 | 34–66 | 34–67 | 67–133 |

`showForced` 从 20 ms 降到 0，但 `logoReads` 等量涨上去：SharedLogo 在 rAF 里每帧读 `getBoundingClientRect`，工具栏子树与舞台重排留下的脏样式，谁先读谁付。合计与 `maxGap` 没有改善（冷档略差，在噪声内），所以这些改动没有价值，撤回了（`git checkout a7bba3bb -- App.svelte Toolbar.svelte overlayMotion.ts NotificationTray.svelte`）。

回归（改动在时的版本，远端）：117、118、05d（两个 spec）、155、131 共 32 条，30 过 2 红；红的是 118:48 与 131:102，同一对用例在改前提交上 ×3 也是 1 次红（改前 118「PopIn 透明度最大误差 0.979」、131「滑动中途的采样数」；改后 118「起点偏移 -30 ms」、131 同款），属存量偶发，与本改动无关。改动撤回后 src 里没有 163 的改动，最终树不需要再跑这些。

### 要真正降这一帧，可选的方向（不在本票范围，交 leader）

- 预先挂上工具栏（隐藏态）：把新子树的样式与布局放到空闲时做。代价：`tests/05b-*`、`16d-restart-loader`、`46c-scaling-chain`、`48m-results-retry-restart` 等十几条用例断言收起时 `toolbar` 的 `toHaveCount(0)`，要先改契约。
- 同一帧里 `App.stepToolbarTween` 写舞台的 `width/height/scale`（131）排在 SharedLogo 读几何之后，会让布局在同一帧里算两遍；调换 rAF 顺序能省一遍，并让 logo 与舞台同一帧对齐，但触及 131 / 05e 的逐帧采样判据，需要单开一张票。

## spec

`tests/163-toolbar-first-show-layout.spec.ts`（新增，仪器）：cold / warm 各一条，读 `click`、`showForced`、`logoReads`、`maxGap` 与调用栈（写进 annotation `163` 与 `OW_ARTIFACT_DIR`）。判据只拦粗的回归（点击 < 80 ms，窗口内强制读合计 < 150 ms），不是对 brief 的 ≤ 10 ms 的验收。

## 文件

- 证据：`c-shell4/162/`（截图）、`c-shell4/163/`（base / after 读数 JSON、`*-readings.txt`）、`c-shell4/check-tail.txt`。
- impeccable detect：`Toolbar.svelte`、`NotificationTray.svelte`、`App.svelte` 均 `[]`（改动已撤回前后都跑过）。

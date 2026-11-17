# c-layout：191 / 192 / 193 报告

分支 `impl/c-layout`（并入集成分支 `446d4e82` 之后）。证据在同名子目录 `c-layout/`。

## 提交

| 提交 | 票 | 内容 |
| --- | --- | --- |
| 3bd0084f | 191 | `frameLayoutTrace`：页面文档 = 第一个 `FireAnimationFrame` 所在 frame，`Layout` / `UpdateLayoutTree` 只数页面文档（不含 favicon 图像文档） |
| c79b7266、467032bd | 193 | `overlayMotion.animateProp` 起点：有内联值用内联值；有在跑的数值轨道用 `trackValueAt` 模型；其余才读计算样式 |
| e932e5cf | 191 | 182 量法：窗口从页面收到 click 的 mark 起，窗口里没有 Playwright 轮询 |
| 2375c935、5eb06b70 | 192 | 131 滑入用例拆冷 / 暖两档；拟合起点搜索半宽加合成器起步预算 |
| 3a58659f | 191 | `.mm-area { isolation: isolate }` |
| <pruned> | 191 | `App.svelte` 工具栏显隐的定时器到点后在下一帧 rAF 里落状态 |
| 5eb06b70 | 191 | `ToolbarClock` 每 100 ms 的检查只排 rAF，整秒的写入落在 rAF 回调里 |
| 9b9f789d、b73f9bfe | 191 | 182 判据与帧数下限 |

## 191：点 logo 展开主菜单后的第二遍布局

### 来源（逐个第二遍 Layout 归因，见 `191-second-layout-stacks-before.txt`、`191-diag-trace.spec.ts.txt`、`an10.mjs.txt`）

用 `devtools.timeline` + `...timeline.stack` + `disabled-by-default-devtools.timeline.invalidationTracking` 录 trace，按 `BeginMainThreadFrame` 切帧，每个第二遍 `Layout` 附上它之前的 `LayoutInvalidationTracking` 与脚本栈。五类，前两类是测量的假象，后三类是产品里真有的第二遍：

1. **favicon 图像文档**（测量假象）：页面里的 favicon SVG 是单独的图像文档（7 个对象，512x512），标记后 142–149 ms 左右自己布局两遍，`frameLayoutTrace` 当成页面布局数进来，窗口里恒多 2 次。修：只数页面文档。
2. **测试自己的轮询**（测量假象）：`locator.click()` 的可操作性检查每帧在 rAF 里读包围盒，`expect(...).toHaveCSS` 每 100 / 250 / 500 ms 读计算样式；页面上样式脏时这些读把布局提前算掉，之后的写入再弄脏，帧末又一遍。trace 里栈在 `computeBox` / `isElementVisible` / `expect`。修：窗口里不放轮询，展开完成与否在窗口结束后再断言。
3. **`.mm-area` 淡入过渡结束时失去层叠上下文**（产品）：opacity 动画结束 `<1 -> 1`，定位元素没有 `isolation`，层叠上下文消失，是影响布局的样式变化；`SharedLogo.readFrameInput` 在第一个 rAF 里 `getBoundingClientRect`（压缩后 `ce`，`index js 499:350059`）把它提前算掉，rAF 写入后帧末再算一遍。修：`.mm-area { isolation: isolate }`（3a58659f）。
4. **工具栏显示在定时器任务里写 DOM**（产品）：`App.svelte applyToolbarStep` 的 200 ms `setTimeout` 直接写 DOM，两帧之间 DOM 变脏，下一帧开头处理悬停（`HitTest`，trace 里这一遍 Layout 没有脚本栈）先把脏布局算掉，rAF 写入后帧末再算一遍。修：定时器到点只排一个 rAF，写入落在 rAF 回调里（<pruned>）。官方是帧驱动的 `Scheduler`（`ButtonSystem.cs:498`），这样更贴近。
5. **`ToolbarClock` 整秒的写入在 100 ms `setInterval` 任务里**（产品）：同上机理，整秒落进 650 ms 窗口的那几次多一遍。修：定时器里只排 rAF（5eb06b70）。

### 判据

182 判据：票面要求收紧到 1.1，**实际取 1.03**。依据：修后远端 x20 暖档每次平均每帧恰好 1.000；把三处产品改动（3、4、5）撤回的变体是 1.06–1.12（`182-warm-x20-summary.txt` 的 `[mut]`），x20 里只有 1 次超过 1.1，1.1 拦不住，1.03 能拦。帧数下限降到 `> 8`，只防空 trace：全新远端槽位的第一遍偶发 199 ms 长帧，窗口只剩 10 帧。

### 验收

- 远端 182 x20：`[final]`（b73f9bfe）20/20 通过，平均每帧布局 min = p50 = p90 = max = 1.000。基线 `[base]` p50 1.067、max 1.111。
- 主菜单相关 spec 远端：reg1（118、182-toolbar-clock、117、05b x3、05d、05e、05f、148）104 passed；reg3（46a、46j、49u、49x、50h、05b-confirm、05b-marquee、32c、155）69 passed；reg2（163、169、170、183、131、182、187、44e、shell-toolbar-jukebox）63 passed。三批在 9b9f789d 上跑（`gate-log-tails.txt`）。
- 本机 `tests/131 + tests/182` 8 passed（`local-131-182.txt`）。
- `npm run check`：见文末。

## 192：131:102「滑动中途采样数 ≥ 3」远端基线即红

### 机理

冷 / 暖两种读数，不是采样器的问题：

- **冷**（新浏览器第一次）：首次用到的 GPU 着色器编译让主线程出现 167–267 ms 的长帧，窗口里 `mid`（滑动中途采到的样本数）= 1（x10 里 9 次为 1、1 次为 2），`max` 帧间隔 166–350 ms，`over25` 9–12 帧。滑动本身（500 ms OutQuint）在这段停顿里走完。
- **暖**（同一浏览器第二个上下文）：`mid` 8–13，帧数 58–72，间隔 p50 16.7 ms。
- 另有一个暖档独立问题：`stageMaxError` 偶发 0.074 / 0.098（基线 x10 里 2 次）。原因是拟合起点的搜索上界（66 ms）小于真实起步延迟（55–75 ms，含合成器起步约 3 帧），不是曲线错。

### 修

- 131:105 拆冷 / 暖两档（做法同 142 / 164）：冷档只记录读数，断言只留 `unitErr` 与停下后恒等；暖档断言 `mid >= 3`、`stageFit.maxError <= 0.05`、`|舞台起点 - 工具栏起点| <= 20 ms`，**暖档没放宽**。
- `fitCurve` 的搜索半宽加 `startSlackMs = ceil(startLateMs + stallMs + 90)`（90 = `TOOLBAR_COMPOSITOR_START_MS`）；只扩搜索窗口，断言阈值不动。

### 验收

- 远端 `--repeat-each=10`：`131-new` 10/10 通过；C3（含 191 的产品改动）10/10 通过（`131-*-x10-annotations.txt`）。基线 9/10 红（`131-base-x10-annotations.txt`）。
- 变异（`applyToolbarOffset` 里 `true ||`，工具栏不带动舞台）：x3 全红，`mid` = 0、暖档 `stageMaxError` = 1（`131-mutant-x3-annotations.txt`）。
- 本机 131 通过。

## 193：工具栏显示的可见性写入后同步读样式

### 原因

`Toolbar.svelte:134-137` 写继承的 `visibility`，随后 `overlayMotion.ts` 的 `animateProp` 同步读计算样式取动画起点，强制样式重算（`showForced`），169:94 的 8 ms 阈值因此偶发红。

### 修

`animateProp` / `setProp` 起点：没有在跑的轨道且有内联值 -> 用内联值；有在跑的数值轨道（`opacity` / `translate` / `scale` / `rotate`）-> 用 `animation.currentTime` 与轨道分段算（纯函数 `trackValueAt`）；只有宽高与多分量 `translate` 等才回退读计算样式。`overlayMotion.test.mts` 11 条。

### 先红后绿

- 单测先红：对 c79b7266 的产品代码 2 条失败（`193-unit-red.txt`），模型实现后通过。
- 169 `showForced` 远端 x20：基线冷 6–16 ms、暖最高 18.6 ms，40 次里 9 次 >= 8 ms；仅内联值修法后仍有尾巴（冷 9.7 ms，来自指针 rotate 补间在途时的计算样式读，`169-showForced-after-x20.txt`）；数值轨道模型后冷最大 1.4 ms、暖最大 1.6 ms（`169-showForced-final-x20.txt`），8 ms 阈值没动。
- 本机 x20 40 passed。

### 回归

169 / 170 / 182 / 131 远端全绿（reg2、`final` 60 passed）。

### 视觉

工具栏出现的三轮截图（收起 / 出现中 150 ms / 出现后）：版式、位置、文字与改前一致，没有闪烁或跳位；工具栏从上滑入，logo 与按钮行同步让位。

## impeccable

对改过的 `MainMenu.svelte`、`App.svelte`、`ToolbarClock.svelte` 跑 `detect --json`：`[]`，零发现（`impeccable.json`）。静态模式只覆盖一部分规则。

## 副作用与范围外发现

- 工具栏显示现在落在 200 ms 定时器之后的下一帧 rAF（官方 `Scheduler` 帧驱动，`ButtonSystem.cs:498`、`Toolbar.cs:287-298`），131 暖档绝对起步延迟从 55–72 ms 变为 57–107 ms；131 只断言舞台与工具栏起点之差与曲线形状，不受影响。
- 合成器起步约 3 帧的绝对延迟（工具栏第一次显示）与官方 `Show` 的时序有差，见 131 读数；范围外。
- `animateProp` 打断多分量 `translate` 与 `width` / `height` 时仍读计算样式（`overlayMotion.ts` 的 `startValue` 回退分支）；目前没有一处在热路径上。
- `ToolbarClock` 的整秒检查改成 rAF 驱动，隐藏标签页里不再跑（时钟本身只在工具栏显示时 active）。
- 本机 169 x10 曾有一次 `browserContext.close` 30 s 超时（断言都过），harness 偶发，不复现。

## npm run check

见 `c-layout/check-tail.txt`（最后 20 行，退出码 0）。

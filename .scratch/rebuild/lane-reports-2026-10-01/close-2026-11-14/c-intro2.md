# c-intro2：票 125（片头 lazer logo 层次、长度乘 u、GameWideFlash）+ 126（片头长帧）

分支 `impl/c-intro2`，基于集成分支 45b4bde7。提交：`9861ae69`（125 先红，只含 spec）→ `4dbc8ddb`（126 先红，只含 spec）→ `f77ed97d`（实现）→ `3ab35b64`（闪光卸载判据、注释照实测）。
诊断用的临时 spec 在分支 `tmp/c-intro2-diag`（`dc1320e1`、`93b6cf9e`），不并入；内容抄在 `c-intro2/126/126-diag.spec.ts.txt`。

## 125

### 核对（对官方 `osu.Game/Screens/Menu/IntroTriangles.cs`，pinned-b11b274d）

| 票面说法 | 核对 |
|---|---|
| 本仓片头结束时没有 GameWideFlash；审计 A7 的 `flash` 字段是 null | **不成立**。`src/App.svelte` 自 05b 修复轮 4 起就有：`handleIntroComplete` → `triggerGameWideFlash()`，`.game-wide-flash` 白色、`mix-blend-mode: plus-lighter`、`z-index: 300`、`1000ms var(--ease-out-quad)` 从 1 淡到 0，1000 ms 计时器卸载。审计 JSON `.tmp/audit-2026-11-16/A/remote1/A7-intro.json` 里有 58 帧 `flash` 有值（1 → 0.0016），`run1/A7-intro.json` 32 帧；null 的只是闪光卸载之后的那些行（例如最后一行）。照官方逐项再核：`Colour = White`、`Blending = Additive`、`RelativeSizeAxes = Both`（:264-273）、`FadeOutFromOne(1000, Easing.Out)`（:278；Easing.Out 即 OutQuad，取补后不透明度 = (1 − x)²）、加在 `game` 最外层（:256）。都对得上，**产品不改**；新 spec 只加守护（曲线、出现帧、卸载、样式）。 |
| lazer logo 照官方 LazerLogo 的层次：底层、高光、逐笔画出的进度和发光 | 部分成立。官方（:282-320）是两层 `LogoAnimation`：`InternalChildren` 先 `highlight`（`Colour = Color4.White`）、后 `background`（`Colour = OsuColour.Gray(0.6f)`），后加的画在上；两层同一个 `Progress`。**官方没有单独的「发光」层**，亮的只是下层的白色 highlight 从灰色 background 周围露出来。本仓原来是「暗的品牌色底环 + 亮的品牌色细环」叠在上面，顺序与颜色都反了。 |
| 欢迎字（`Intro.svelte:222`）、图标行（`:248`）写死 px | 成立，另外还有：字号 42、下内边距 10、图标行间距 200/30/10、图标槽 30 与形状盒 34.8/40/43.5、故障三角边长 (rand+0.2)×80 与只描边的线宽。官方 `TrianglesIntroSequence` 整个在 `ScalingContainer` 里，这些都是屏幕单位。 |

### 做法

- `src/screens/menu/Intro.svelte`
  - lazer logo 两层照官方顺序与颜色：`highlight` #fff 在下（描边 22 个单位），`background` rgb(153 153 153) = Gray(0.6) 在上（16 个单位），半径相同，两侧各露 3 个单位白边；外径 250/960 不变，收尾仍与主菜单球径 200u 对上。颜色是 `.cs` 里的值（可抄），无彩色。贴图属于资源包，形状仍是自绘环。
  - 长度全部乘 `--u`：欢迎字字号、字距、右侧负边距、下内边距；图标行间距、30 单位的槽与形状盒。
  - 故障三角：边长乘 u；只描边的那种照官方 `OutlineTriangle`（外三角上居中盖一个边长 size − 5 的黑三角、`Blending = None`）改成外三角挖掉同心内三角（`evenodd` 填充），此前是以三角边为中线描 2.5 px 的线（一半画在三角外）。
- `src/screens/menu/introGlitch.ts`：新增纯函数 `glitchTriangleShape(t, box, unit)` 给出外 / 内三角的屏幕坐标。
- 闪光：不改（见核对）。

### 先红 → 改后

- 单测先红：`introGlitch.test.mts` 新用例，实现前 `does not provide an export named 'glitchTriangleShape'`（`125/red-unit-introGlitch.txt`），实现后 3/3。
- e2e 先红：`9861ae69`（只有 spec）远端 `c-intro2-125-red-1`：3 failed 3 passed（`125/red-remote-4cc4904f.log.txt`）。
  - `119-intro-rhythm` 真实时钟采样：字距 0.557 px 对不上「单位 × u」（1280×720，u = 0.8887）。三个视口的截图用例在旧代码上照样绿，它们不量这几个长度。
  - `125` 层次用例：没有 `data-layer` 两层。
  - `125` 闪光用例在旧代码上也红了，但**红的是量法不是产品**：按 rAF 逐帧采，片头交接给主菜单那一帧主线程卡 40–80 ms，只采到 3 帧。改成出现那一帧在同一个任务里暂停动画、按 currentTime 逐点读计算样式，用 MutationObserver 记卸载时刻。按核对结论，这条是守护，不算先红。
- 改后：`f77ed97d` 远端 `c-intro2-green-1`（×2）12/14，红的 2 条都是闪光的「寿命 > 950 ms」（实测 948.5 / 939.5）。原因：卸载计时器在片头最后一帧的回调里起，探针从下一帧（隔着主菜单挂载那一帧）起算，所以量出来短一帧。判据改成「卸载前已淡到 1% 以下」（> 900 ms，(1 − 0.9)² = 0.01），产品不改。`3ab35b64` 远端 ×3：见下「回归」。
- 判据：
  - 层次：DOM 顺序 highlight → background，计算样式 stroke 分别是 rgb(255,255,255)、rgb(153,153,153)，两层 dashoffset 相同。DPR 2 下沿 3 点钟方向半径读一行像素：色度 ≤ 6，环体中段 153 ± 12，内外两侧各有 ≥ 235 的白边。实测这一行是 `0… 59,255×7,183,153×40,212,255×6,240,0…`（`125/shots/125-logo-radius-strip.json`）。
  - 长度：每帧字号 = 42u、字距 = welcomeSpacing·u（< 0.02 px）、图标行间距 = spacing·u（< 0.01 px）、槽宽 30u。
  - 闪光：出现前一帧片头还在、出现那一帧片头已卸载、不透明度 > 0.95；动画时长 1000；21 个点的曲线与 (1 − x)² 最大误差 < 0.02（实测 `1.0000 0.9026 0.8103 … 0.0016 0.0000`，x = 0.05 时 0.9025）；白色、plus-lighter、z ≥ 300、整屏。

### 视觉三轮（远端 DPR 2 元件截图，`125/shots/`，亲眼看过）

1. `125-logo-t2400.png`（1280×720，2400 ms）：灰环两侧各一道细白边，逐笔画到约 4 点钟，无彩色。层次读得出「白在下、灰在上」。
2. `119-1280x720-t1300-intro-welcome-text.png`：故障三角里只描边的那种现在是细边挖空（官方的 2.5 个单位边），实心的照旧；`119-1280x720-t2990-intro-lazer-logo.png`：收尾的环，缺口在 12 点，两侧白边仍可见（0.4 倍时约 1 px）。
3. `119-1920x1080-t1500-intro-rulesets.png`、`119-1024x768-t1900-intro-rulesets.png`：图标行随 u 缩放，三个视口都不出界（119 的截图用例本身断言左右缘在视口内）。

只有 所有者 的眼睛能定的：官方 logo 是 osu! 字形的剪影，这里仍是环；白边宽 3 个单位是我选的（官方高光贴图的具体粗细不可见）。

### impeccable

`125/impeccable-detect-Intro.json`：`[]`。只看了静态模式，没跑渲染态的 `--cdp`。

## 126

### 根因

远端冷启动 trace（`126/trace-cold-0-excerpt.txt`，分析脚本 `126/trace-an.mjs`）：长帧期间渲染进程是空的，卡在 **GPU 进程主线程（CrGpuMain）现编着色器程序**：

- lazer logo 出现后约 16 ms：Skia `ButtCappedDashedCircleOp` → `GrGLProgramBuilder::finalize` → `cache_miss` → `driver_link_program` 95 ms。画的是环的虚线进度（`stroke-dasharray`）。第二份 trace 同样是 95 ms。
- text_glitch（1060 ms）后约 70 ms：`StrokeTessellateOp` → `driver_link_program` 约 200 ms。画的是故障层 GPU 画布的三角描边。119 的报告没提到这一处，它在 119 的远端采样里没出现，原因见下一条。

佐证：

- **同一个浏览器进程里只有第一次放片头会卡**。诊断 1 在一个浏览器里连开 3 个上下文：第 1 个有 200 ms 与 78 ms 的长帧，第 2、3 个都没有（`126/diag-warm/`）。程序编好就进了 GPU 进程的缓存。119 的采样用例在它那次运行里不一定是第一条，所以只抓到了 logo 那一下。
- 冷启动（每轮新浏览器）各变体 ×3（`126/diag-cold/`）：
  - 去掉虚线（`nodash`）或整个 logo 不可见（`hidden`）：2117 的长帧 3/3 消失。
  - 去掉任一层（`nohi` / `nobg`）、缩小到 240 px（`small`）：照样有。所以和 960 见方的面积无关，119 的推测不成立。
  - 去掉故障画布（`noglitch`）：1060 那一下变短，没有消失，同期还有文字等别的首次绘制。

### 修法

- lazer logo：从片头第一帧起画一个同结构的预热环（同样的 `<circle>`、描边、`stroke-dasharray`，240 px、黑色画在黑底上），logo 出现时卸掉。编译挪到开场欢迎字段，那里画面静止。
- 故障层：画布改 CPU（`getContext('2d', { willReadFrequently: true })`），不再走 Skia 的 GPU 描边程序；画布只盖官方容器（0.4 × 0.16 屏幕）加右下 96 个单位的出界余量；只在上一帧画过东西时清屏；品牌色相只读一次。

### 先红 → 改后（远端 60 Hz，冷启动）

判据 `tests/126-intro-cold-frames.spec.ts`：两轮各起一个新浏览器。text_glitch 段（1040–1450）与 logo_1 段（2060–2400）里，每个帧间隔 ≤ max(50 ms, 3 × 本轮中位数)。

| | 运行 | 长帧（el 起→止，ms） |
|---|---|---|
| 先红 `4dbc8ddb`（旧代码） | `c-intro2-126-red-1` | 367→450 87.7；**1267→1483 225.8**；1517→1533 30.7；**2117→2217 103.1** → 红（`126/red-remote-be56dc08.log.txt`、`126/red-cold-run0.json`） |
| 改后 `f77ed97d` 第 0 轮 | `c-intro2-green-1` | 317→400 84.5；417→450 45.5 |
| 改后 `f77ed97d` 第 1 轮 | 同上 | 300→367 69.9；383→417 45.6 |

整段帧统计（远端 60 Hz、冷浏览器，119 的采样用例，都是该次运行的第一条）：

| | p50 | p95 | 最大 | > 25 ms 帧数 |
|---|---|---|---|---|
| 改前 `9861ae69` | 16.7 | 19.0 | 97.7 | 3 |
| 改后 `f77ed97d` | 16.6 | 19.7 | 86.7 | 2 |
| 126 用例改后两轮 | 16.6 / 16.7 | 17.6 / 17.4 | 84.5 / 69.9 | 2 / 2 |

**没有消掉的**：着色器总要编一次。现在这次编译落在 el 300–450，画面上只有静止的「wel」，400 ms 换成「welcome」最多晚一帧，没有连续动画可卡。原来落在 logo 缩放和三角闪烁的正中间。真实用户的浏览器会把 GPU 程序缓存到磁盘，第二次启动起这一下也会消失；测试每轮都是新 profile，量的是最坏情况。p95 改前 19.0、改后 19.7，差 0.7 ms，落在同负载重复运行的波动里（126 用例两轮 17.6 / 17.4）。

## 回归

- 本段 spec 远端 ×3（`3ab35b64`，`c-intro2-green-2`）：21/21 绿（`c-intro2/green-remote-x3-5b411846.log.txt`）。×3 里 126 用例的冷启动两轮：最大 81.3 / 86.5，都在 el 317–450。
- 本机 `--gpu`：`node tools/local/e2e.mjs c-intro2 42681 --gpu tests/119-intro-rhythm.spec.ts tests/125-intro-logo-flash.spec.ts tests/126-intro-cold-frames.spec.ts`，7/7（`c-intro2/local-e2e-gpu.txt`）。本机 rAF 32 Hz，126 的判据按本轮中位数放宽到 3 × 31 ms。
- 受影响的存量 spec 远端（`3ab35b64`，`c-intro2-regress-1`）：`05b-main-menu-routing`、`05b-r11-blend-additive`、`05b-r11-d28-arms`、`05e-shared-logo-handoff`、`117-main-menu-ux`、`118-shell-overlays`、`17e-menu-cursor`、`38h-import-progress`、`41-first-run`、`43j-logo-fade-additive`、`46f-icon-fonts`，共 107/107 绿（`c-intro2/regress-remote-5b411846.log.txt`）。挑法：`git grep` 片头 testid、`game-wide-flash`、`__owIntroMountCount`。
- `npm run check` 退出 0，单测 9531/9531（`c-intro2/check-tail20.txt`）。
- 交互：片头不可跳过（官方无跳过处理），本段没有新增输入路径。

## 范围外发现

- 票 125 的「本仓没有 GameWideFlash、审计 `flash` 字段是 null」不成立（见 125 核对）。审计 A7 里 `flash` 有 58 帧值。若审计 A 的汇总把它记成缺失，那份汇总也要更正。
- 片头开场 el 300–450 仍有一帧 70–90 ms：这是浏览器 GPU 进程首次编译着色器的固有成本，本段把它从动画段挪到了静止段。若要连这一下也消掉，只能把预热提前到片头挂载之前（例如 `index.html` 里加载阶段就画同样的元素）。那会碰 `App.svelte` 与加载屏，不在本段范围，值不值得做交 leader 定。

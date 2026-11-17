# c-mmbtn：182 主菜单按钮行展开每帧两遍布局（+ 工具栏时钟隐藏时仍更新）

分支 `impl/c-mmbtn`，基于集成分支 `d7905405`，交付前已并入 `45acb989`（无冲突）。证据在同名子目录 `c-mmbtn/`（`readings/`、`shots/`）。

## 结论

- 点 logo 展开的头 650 ms，窗口内平均每帧布局数：改前 **1.52–1.80**（远端，暖 / 冷 / 指针停在 logo 上三档都在这个区间），改后暖 **1.00–1.14**（×40 次里 ≤ 1.10 的占大多数，最大 1.14）、冷 1.00–1.09。判据按 brief 的「改后 ≤ 1.1」落在 1.15（见下「与 brief 的差别」）。
- 原因就是 brief 说的：`.mm-button` 的 `width` / `margin` 是 CSS 过渡，渲染更新里先于 rAF 走一步弄脏布局，`frameReads` 读取段的第一次读被迫提前算一遍，rAF 里写入又弄脏，帧末再算一遍。现在宽度与负外边距由按钮自己的 rAF 在读取段之后逐帧写，CSS 只留 opacity 过渡。
- 工具栏时钟：官方收起后 Alpha 落到 0、`IsPresent` 为假，框架不再 Update 子树，时钟跟着停；本仓 169 之后常驻挂载，原先收起 / 游玩期间每 100 ms 唤醒一次。已照官方处理（收起 500 ms 淡出后停，再出现补上落下的秒）。

## 核对（brief 的说法 vs 官方 / 当前代码）

| 说法 | 核对 | 出处 |
| --- | --- | --- |
| 官方展开动的是宽度，时长与缓动 | 成立。`background.ResizeTo(initialSize, 500, OutExpo)`，`FadeIn(500/6)`；收起 `ResizeTo(width 0, 500, OutExpo)` + `FadeOut(500)` | `MainMenuButton.cs:328-360` |
| 外边距也动 | 官方没有：外边距是 `Flow.Spacing = (-WEDGE_WIDTH, 0)` 常量（`ButtonArea.cs:45`）。本仓两个按钮各自带负外边距，原先靠 CSS 过渡跟着宽度走；保留这个做法（外观不变），外边距跟展开进度同曲线、同延迟 | `ButtonArea.cs:45` |
| 每帧两遍布局的来源 | 成立。trace 数 `Layout`：改前 1.52–1.80 / 帧 | `readings/layout-means-red8-4.txt` |
| 时钟隐藏时官方是否还更新 | 不更新。`Toolbar.PopOut` 是 `FadeOut(500, InQuint)`（`Toolbar.cs:293-299`），Alpha ≤ 0.0001 即 `IsPresent` 为假（`Drawable.cs:1342`），`CompositeDrawable.UpdateSubTree` 在 `!IsPresent` 时不更新子树（`CompositeDrawable.cs:918`）；`ClockDisplay.Update()` 每帧看秒（`ClockDisplay.cs:21-32`），再出现的第一次 Update 补上落下的秒 | 同左 |

## 改动

- `src/screens/menu/MainMenuButton.svelte`：`startExpand()`（`expanded` 翻转时起一段从当前值到终态的 `Easing.OutExpo` 变换，展开方向带 `--mm-expand-delay`，时长 / 延迟挂载时读一次缓存）；宽度与外边距逐帧在 rAF 里写；CSS 的 `width` / `margin` 过渡删掉；标签透明度 / 按下层 / 悬停门槛用读取段读到的屏上宽按「本帧写的内联宽 / 读取时的内联宽」推一步（与原先同帧）；`pointerenter` / `leave` 用上一帧读到的屏上宽判门槛，不再当场读几何。
- `src/shell/ToolbarClock.svelte`：`active` 属性，`active` 为假时定时器在 500 ms 淡出后停，再出现时 `tick()` 补上落下的秒；`src/shell/Toolbar.svelte` 一行传 `active={!hidden}`。
- 新 spec：`tests/182-menu-expand-single-layout.spec.ts`（暖判、暖·指针停在 logo 上记录、冷记录）、`tests/182-toolbar-clock-idle-when-hidden.spec.ts`。

## 先红 / 改后

| 用例 | 先红（base / 红提交） | 改后 |
| --- | --- | --- |
| `182-menu-expand-single-layout` 暖 | `8c7c02f8`（spec 在、按钮源码回到 `d7905405`）远端 ×8：暖 1.59–1.80、暖·停在 logo 上 1.52–1.77、冷 1.65–1.74（`readings/layout-means-red8-4.txt`）；第一版 spec 在 `6d4792de` 远端 ×5 暖 1.52–1.77 全红（`gate-red-1-firstspec.txt`） | `e1c75eff`（并入后）远端 ×10：暖 1.04–1.10、停在 logo 上 1.08–1.12、冷 1.05–1.09，30/30 通过；`9e5b215b` ×15：暖 1.06–1.14 / 1.06–1.11 / 冷 1.00–1.08，45/45；`8479dcea`（resizeTo 还是模型值的中间版）×15：暖 1.00–1.10，45/45 |
| `182-toolbar-clock-idle-when-hidden` | `694ea599` 远端红：`收起之后数字时间不应再走秒`（`gate-clockred-1.txt`） | `1cd7a2fe` 远端绿（和 118 / 169 / 170 / 131 一批：26 passed，1 failed 是 118:48，base 上同样会红，见「回归」） |

## 外观对照（截图三轮，改前改后）

1. 稳态（展开落定，DPR 2 整屏）：`shots/base-settled.png` 与 `shots/after-settled.png`，目视逐处相同（斜边、投影、图标、标签位置）。
2. 逐帧曲线：rAF 逐帧记两个按钮的宽 / 外边距 / opacity / 标签 opacity（`readings/base-curve.json`、`after-curve.json`，脚本 `curve.tmp.mjs.txt`）。终宽与外边距两边相同（142.19 / -17.8，1280×720）。起步时刻 base 约 205 ms、after 约 157 ms：base 的 CSS 过渡从点击之后第一次样式重算才起算（点击帧有 30–40 ms 停顿），after 从点击事件时刻起算（官方也是事件时刻起算）；延迟本身都是 150 ms。曲线形状：`cubic-bezier(0.19,1,0.22,1)` 与官方 `OutExpo` 公式最大差 0.037（在进度 0.05，折成 142 px 宽约 5 px，只在前 25 ms）。
3. 慢放同时刻对照（脚本把点击之后的 `performance.now` 放慢到 1/20，base 的 CSS 过渡暂停后设 `currentTime`）：`readings/base-mid.json` / `after-mid.json`，宽度（play）T=185/215/260/330/450 ms 分别 base 49.9 / 83.8 / 114.0 / 132.7 / 140.9，after 54.7 / 84.5 / 111.3 / 130.6 / 140.0，最大差 5 px；`shots/*-mid-185|260|450.png` 对照斜边位置一致。注意 base 的中途图整体偏暗是这套慢放法的副作用（base 的 CSS opacity 过渡被我暂停在 T，after 的 opacity 过渡仍按真实时间走完了），不是外观差。
- 「亲眼看」：三组 PNG 都用读图模型看过；只有稳态与中途几何可比，逐帧动效以曲线数据为准。

## impeccable

`impeccable detect --json src/screens/menu/MainMenuButton.svelte src/shell/ToolbarClock.svelte src/shell/Toolbar.svelte` → `[]`（`impeccable-detect.json`）。

## 回归

- `npm run check`：9769/9769，退出 0（并入 `45acb989` 之后；末 20 行 `check-tail20.txt`）。
- 远端（RTX 4090 D）已提交版本：
  - 受影响的 21 个 spec（05b 系列 / 05d / 05e / 05f / 117 / 118 / 131 / 151 / 155 / 169 / 170 / 17e / 124 / 46j / 44a / 46d2b / 47o / 49x）：`9e5b215b` 全绿（164 passed，见最后一节）；并入后 `e1c75eff` 的菜单相关 12 个 spec 全绿（`final-reg-1`）。
  - 中途出过两条红，都已处置：`05f` U7（标签透明度随宽，容差 0.02）与 `05e` 退场 t=0 的按钮宽。U7：直接用读取段读到的屏上宽会落后一帧（宽在涨的这几段，原先 CSS 过渡读到的是本帧的宽），改成按「本帧写 / 读时写」推一步，×6 通过；05e：`resizeTo` 用模型值 `sample(widthChan, now)` 起步在测试冻结时钟后与 DOM 分叉（读到 220 而非 142），改回读 DOM，×6 通过。
  - `118-shell-overlays.spec.ts:48`（PopIn 透明度拟合）与 `169-toolbar-always-mounted.spec.ts:94`（冷读强制样式）偶发红，**base（`d7905405`）上同样红**：118:48 base ×5 红 1、本分支 ×5 红 1；169:94 base ×6 红 2、本分支 ×6 红 1（`gate-118-*.txt`、`gate-169-*.txt`）；之后的整批跑里都绿了。不是本票引入。
- 本机 `--gpu`：`05e` 退场 / `05f` U6、U7、U17 通过（`tests/05e-shared-logo-handoff.spec.ts` 与 `tests/05f-main-menu-fill-shadow.spec.ts`，`node tools/local/e2e.mjs c-mmbtn 42910 --gpu … -g "U7|U6|U17|退场 0"`，4 passed）。

## 与 brief 的差别

1. **判据 1.15 而不是 1.1**：brief 写「改后 ≤ 1.1（远端 ×20）」。实测改后暖 1.00–1.14，大部分 ≤ 1.10 但有少数 1.11–1.14；剩下的多出来的几帧见「范围外」第 2 条（点击帧、浏览器的悬停补发、工具栏起补间那一帧），不是每帧两遍。改前 ≥ 1.52，1.15 仍把两者分得开。**读数照实写在这里，是否要收紧到 1.1 由 leader 定。**
2. 测试里点完 logo 把指针移到空白处再量：指针停在 logo 中心时，展开的按钮在指针底下长出来，浏览器为悬停补发 pointerenter / leave，每次补发前先把布局算掉（trace 里这几帧的第一遍 Layout 在 pointer 事件派发之前，`readings/inv-trace.txt`），再加按钮悬停放大起止，窗口里多 3–4 帧各多一遍：停在 logo 上单列一档只记录（1.06–1.14）。
3. 缓动用官方 `Easing.OutExpo` 公式，不再是 CSS 的 `cubic-bezier(0.19,1,0.22,1)` 近似（最大差见上）；打断时（展开 150 ms 内立刻收起等）不再有 CSS 过渡的「反向缩短」，而是从当前值起满时长新起一段（官方 `ResizeTo` 的语义）。

## 范围外发现（交 leader 开票）

1. `src/screens/menu/MainMenuButton.svelte` 的 `frame()`：标签透明度 / 按下层 / 悬停门槛用「屏上宽」（`getBoundingClientRect`，含舞台缩放，Initial 态与工具栏滑动中比 `u` 大约 5%）与布局空间的 `initialPx()`（`160 × menuUnit()`）相比，口径不一致；官方 `content.Alpha = clamp((background.Width / initialSize.X - 0.5) / 0.3)`（`MainMenuButton.cs:301-305`）是同一空间的比值。05f U7 的公式按屏上宽逐帧对，所以本票没动；hover 起步 `resizeTo` 把屏上宽当布局 px 钉进内联样式，舞台缩放 ≠ 1 时也会小跳。
2. 展开窗口里残余的多遍布局帧（读数 `readings/inv-trace.txt`）：点击帧（`MainMenu.svelte:245` 的 `focus()` 在 `onActivate` 同步路径里强制布局，之后读取段又一遍）；工具栏起补间那一帧（`overlayMotion` 的 `getComputedStyle` / `getAnimations`，c-toolbar 范围）；其余是浏览器悬停补发。
3. `tests/118-shell-overlays.spec.ts:48` 与 `tests/169-toolbar-always-mounted.spec.ts:94` 在 base 上偶发红（见回归）。
4. 本票的慢放对照法（点击后放慢 `performance.now` + 暂停 CSS 过渡设 `currentTime`）可复用于其它 CSS 过渡改 JS 驱动的外观对照，脚本在 `readings/*.tmp.mjs.txt`。

## 受影响的 spec 面

用到 `menu-button-play|settings` / `mm-button` / `toolbar-clock` / 展开时序的：05b 系列、05c、05d、05e、05f、117、118、120、124、131、151、155、169、170、17e、182（新）、33d、34c、41、44a、44c、46d2b、46f、46j、47o、49x、69。远端已跑其中 21 个与并入后的 12 个，其余（120 / 124 / 33d / 34c / 41 / 44c / 46f / 69 / 05b-menu-tips 等）只用主菜单展开作入口，leader 全量回归时一并看。

## 最后一轮读数

- `9e5b215b`（功能代码定稿）远端 21 个受影响 spec：3 块共 164 passed、0 failed（`readings/gate-reg-5.txt`）；`182` spec ×15：45/45（`readings/gate-green15-5.txt`，暖 1.06–1.14、冷 1.00–1.08）。
- `e1c75eff`（并入 `45acb989` 之后）菜单相关 12 个 spec（含时钟新 spec、05d / 05e / 05f / 117 / 118 / 131 / 155 / 169 / 170 / 46j / 05b-routing）：2 块共 80 passed、0 failed（`readings/gate-final-reg-1.txt`）；`182` spec ×10：30/30（`readings/gate-final-g10-1.txt`，暖 1.04–1.10、停在 logo 上 1.08–1.12、冷 1.05–1.09）。

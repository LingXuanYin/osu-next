# c-toolbar 收尾报告：169、170

分支 `impl/c-toolbar`（基于集成分支 284fa5ee，交付前已并入 46a3bdef）。远端读数来自 RTX 4090 D 槽位，截图在本机（DPR 2，亲眼看过）。证据在 `c-toolbar/`。

## 169 工具栏常驻挂载、隐藏态切换：做了

- 核对：`Toolbar.svelte` 原来用 `present` 控制 `{#if}`，每次出现新挂整棵子树；官方 `Toolbar` 常驻、`Show()` / `Hide()` 走 `PopIn` / `PopOut`，说法成立。
- 改法：去掉 `present` 与 `{#if}`，工具栏根节点常驻；起始姿态 `translate: 0 -100%; opacity: 0; visibility: hidden`；出现时先写 `visibility: visible` 再起两条位移 / 透明度轨，收起动画走完才写回 `hidden`；`inert` 照旧随 `hidden`。动画、时机、曲线不变。收起态 = 滑出 + 透明 + `visibility: hidden` + `inert`：不可见、不可聚焦、不吃指针、对辅助技术隐藏。
- 契约换成 `tests/helpers/toolbarHidden.ts` 的 `expectToolbarHidden`：挂着、`data-shown=false`、`toBeHidden`、`inert`，并在页面里现场验后果（每个按钮 `focus()` 之后焦点没落上去；按钮 / 说明中心与顶边一行采样点的 `elementFromPoint` 不在工具栏里）。14 处 `toHaveCount(0)` 已换（05b-main-menu-overlay-gating 3、05b-main-menu-routing 1、16d-restart-loader 5、46c-scaling-chain 2、48m-results-retry-restart 3）。`toBeHidden` / `not.toBeVisible` / `data-shown` 那几处（32c、41、43l、118、151）本来就对隐藏态成立，没改。
- 自检（新 spec C）：人为去掉 `inert` / 把 `visibility` 改回可见 / 收起姿态失效并摘掉 inert 与 visibility / 从 DOM 撤掉，四种缺陷下 `expectToolbarHidden` 都红。
- 163 的仪器抽成 `tests/helpers/toolbarShowProbe.ts`，163、169 共用。

### 先红 → 改后（远端 ×6 冷 + ×6 暖，`169-*-readings.txt`）

| `showForced`（出现窗口内工具栏自己触发的强制样式 / 布局） | 改前 | 改后 |
|---|---|---|
| 冷 | 14.6–34.1 ms | 2.2–4.7 ms |
| 暖 | 19.4–21.3 ms | 3.0–4.9 ms |

先红用例：`tests/169-toolbar-always-mounted.spec.ts` A / B / C / D 冷 / D 暖共 30 条在改前提交（0936145e）上 30/30 红；改后 30/30 绿。判据留 8 ms 的余量（改后最大 4.9，brief 的 5 ms 目标在 12 次读数里全部达成，但 5.0 / 5.1 在改 170 之前的一轮里出现过，所以 spec 不拿 5 做硬线，改前最小值 14.6 仍拦得住）。

`logoReads`（共享 logo 读几何）仍是 15–29 ms：它不是工具栏的，原因见下面 170 的核对。

### 回归（远端，已提交版本 25b45fc6 与 5d4999af 各一遍）

清单 25 个 spec：05b×3（confirm-dialog-stacking / overlay-gating / routing）、05d×2、05e、117、118、131、151、155、16d、32c、33a、38b、38f、38g、38h、41、43l、46c、46e、48m、shell-toolbar-jukebox、163。25b45fc6：281 passed 2 skipped 0 failed；5d4999af（含 170 的改动）：281 passed 2 skipped 0 failed（`169-reg-remote.txt`、`170-reg-remote.txt`）。本机（并入集成分支 46a3bdef 之后）169 + 170 + 163 共 11 条全绿，`npm run check` 9752/9752 退出 0。

## 170 工具栏滑动每帧布局算两遍：做了，但 brief 的因果与一条验收不成立，已改读

### 核对 brief 的说法

- 「`App.stepToolbarTween` 写舞台尺寸，`SharedLogo` 在同一个 rAF 里先写后读」：**不成立**。共享 logo、主菜单按钮宽、视差容器的读都在 `frameReads` 读取段（`main.ts` 挂载前起的第一个 rAF），排在本帧所有写入之前。
- 真实原因（trace 里一帧一帧看到的）：滑动期间通知托盘的 `top` 是 WAAPI 补间（`NotificationTray.svelte` 原 `tweenTo(el, 'top', …, 500)`，点唱机浮层开着时同样）。`top` 要走主线程布局，WAAPI 在渲染更新里排在 rAF 回调之前走一步，把布局弄脏；读取段里第一次读几何就得把布局算一遍（强制，约 13 个脏对象）；随后 `App.stepToolbarTween` 写舞台 `width` / `height`、抽屉 `top`，帧末再算一遍（约 26 个脏对象）。所以每帧 2 遍。
- 改法：托盘与点唱机浮层的 `top` 不再各起一条 WAAPI 补间，改由新文件 `src/shell/toolbarFollow.ts` 订阅 `App.svelte` 每帧写的 `toolbarShownFraction`（与抽屉的顶边同一来源、同一个 rAF），曲线与时长就是工具栏自己的 500 ms OutQuint；官方也是每帧按工具栏位置写 `overlayOffsetContainer` 的上内边距（`OsuGame.cs:1720-1723`）。`NotificationTray` / `JukeboxPopover` 的 `toolbarHidden` 属性随之删除，`overlayMotion.ts` 的 `MotionProp` 去掉 `top`。

### 度量与读数

`tests/170-toolbar-slide-single-layout.spec.ts`（trace：`devtools.timeline` 里每帧的 `Layout` 事件，`helpers/frameLayoutTrace.ts`）。判的是菜单静止时的两条滑动：Ctrl+T 收起、Ctrl+T 再出现；窗口 520 ms；一帧布局超过一遍的帧不超过 10%。

| 远端 | 帧数 | 布局超过一遍的帧 | 每帧布局 | 窗口内脚本 + 布局合计（并集，均值） |
|---|---|---|---|---|
| 收起 改前 ×6 | 26–30 | 23–27 | 1.79 | 151.9 ms |
| 收起 改后 ×20 | 19–30 | 0–1 | 0.90 | 139.1 ms |
| 再出现 改前 ×6 | 27–31 | 24–27 | 1.78 | 153.1 ms |
| 再出现 改后 ×20 | 29–31 | 0–1 | 0.92 | 138.6 ms |

先红：改前（临时分支 1f570832 = 基线代码 + 度量）hide / show 12/12 红；改后（30e3e6b7）80/80 绿（hide、show、点 logo 暖 / 冷各 ×20，后两者只记录）。每帧最大布局数改后 1–2（偶发 1 帧）。合计耗时下降约 9%，没有 brief 想象的大幅，因为剩下的主要是脚本本身。

### 不成立 / 没达成的一条

- 「远端成对 ×20：滑入 500 ms 内每帧强制布局次数 ≤ 1」：**Ctrl+T 的两条滑动达成；点 logo 展开那一条没有，且不是工具栏造成的**。点 logo 后前约 400 ms 主菜单按钮行自己在跑 `width` / `marginLeft` / `marginRight` 的主线程 WAAPI（`mm-button`，`document.getAnimations()` 实测，设置 / 开始游玩两颗按钮），它同样在 rAF 之前弄脏布局，读取段的读 + 后面的写 = 每帧两遍，与工具栏无关（改前改后读数都是 2.0 遍/帧，`click-warm` / `click-cold`）。这是「读取段在任何布局动画之后读」的结构性后果，不动主菜单按钮的动画实现解不掉，已列入下面的范围外发现。

## 截图（`c-toolbar/shot-*.png`，DPR 2，三轮）

1 收起态（主菜单 Initial，无工具栏）；3 展开后；5 点唱机开着时 Ctrl+T 收起，浮层顶边跟着上到离视口顶边 10 个单位。三轮亲眼看过：工具栏、按钮行、浮层位置与改前一致（浮层展开时在工具栏下方 10 单位处，收起后贴到顶边 10 单位，与此前行为相同），没有发现闪烁或错位。

## impeccable detect

`Toolbar.svelte`、`NotificationTray.svelte`、`JukeboxPopover.svelte`、`App.svelte`：均 `[]`。

## 范围外发现

1. 主菜单按钮行展开用主线程 WAAPI 动 `width` / `margin`（`src/screens/menu/MainMenuButton.svelte`，`document.getAnimations()` 列出 `mm-button` 的 `marginRight` / `marginLeft` / `width`），展开头 400 ms 内每帧布局两遍、`SharedLogo` 读几何每帧约 1 ms（共 20–30 ms，也是 163 / 169 里 `logoReads` 的来源）。可能的做法（未验证，也没核官方 `MainMenuButton.cs` 的写法）：改为在读取段之后的 rAF 里按同一条曲线逐帧写宽 / 外边距，让它们和舞台写入合进帧末那一遍布局，则点 logo 展开也能每帧一遍。
2. `ToolbarClock.svelte` 现在常驻挂载，隐藏时仍每 100 ms 看一次秒、每秒转一次指针（`rotate` WAAPI）、整分改文字。官方同样一直走；本仓游玩期间这是额外的每秒几次 DOM 写。量级很小（元素 < 10 个、不触发布局），没有做暂停，需要时可在 `blocked` 期间停掉。

## 文件

- 产品：`src/shell/Toolbar.svelte`、`src/shell/toolbarFollow.ts`（新）、`src/shell/NotificationTray.svelte`、`src/shell/JukeboxPopover.svelte`、`src/shell/overlayMotion.ts`、`src/App.svelte`（两处注释 / 挂载的一行）。
- 测试：`tests/169-toolbar-always-mounted.spec.ts`、`tests/170-toolbar-slide-single-layout.spec.ts`、`tests/helpers/{toolbarHidden,toolbarShowProbe,frameLayoutTrace}.ts`、`src/shell/toolbarFollow.test.mts`；163 改为引用 helper；14 处 `toHaveCount(0)` 换成 `expectToolbarHidden`。
- 证据：`c-toolbar/169-{red,after}-readings.txt`、`170-{red,after}-readings.txt`、`check-tail.txt`、`shot-*.png`。远端日志在 `<gate-dir>/c-toolbar-*`。

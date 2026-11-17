# c-scale（131 → 134 → 135）实现报告

分支 `impl/c-scale`，起点集成分支 `2e9eadbc`，中途并入 `434f8f21`，再并入 `8e4aa19d`（`92142162`），再并入 `e5d2b986`（`f198723e`，含 143 的 `Dropdown.svelte`），交付前并入 `1fa6bd49`（`a98e390a`，含 133 / 137 / 138）。几次合并都无冲突，也不碰本段文件。
证据在同名目录 `c-scale/`：先红（`*-red-unit.txt`、`*-red-e2e-remote-*.txt`）、impeccable（`*-impeccable.json`）、`check-tail.txt`（合并后 `npm run check` 末 20 行）、`regress/`（远端回归日志与采样读数）、`local/`（本机 `--gpu` 读数）、`shots/`（截图节选）。

## 结论一览

| 票 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 131 屏幕舞台与设置抽屉跟随工具栏实时偏移 | 做了，brief 成立 | 单测 `stageFit` 不存在（`131-red-unit.txt`）；e2e 5/5 红（远端 `40bdd40a`） | 本机 `--gpu` 5/5，曲线误差 0.002，舞台与工具栏同一帧起步（+29 ms） |
| 134 logo 基准直径 432.4 与命中区 | 做了，brief 成立（460 代用值见下） | 单测 3/5 红；e2e 2/3 红（第 3 条是冻结变换的对照，本就该绿） | 本机 3/3 |
| 135 默认背景返回时 −50 → 0 | 做了，brief 成立 | 单测 2/8 红（`135-red-unit.txt`） | 本机 1/1，OutExpo 误差 0.000，静止缩放 1 + 100u/W |

提交：`40bdd40a`（131 先红）、`ad6bd8db`（131）、`14f57e95`（131 跟改存量 spec）、`a81ebbdf`（134）、`f45a2e94`（135）、`34998b2c`（131 远端回归跟进）、`0ab99d39`（134 跟改存量 spec）、`88f9100b`（05e D310 等工具栏滑完）、`3450458b`（131 / 135 与绘制同一条时间轴），合并 `dce9e648`、`92142162`、`f198723e`。

## 131

核对：成立。官方 `OsuGame.cs:183` `toolbarOffset = Toolbar.Position.Y + DrawHeight`，每帧写成 `ScreenOffsetContainer` 与 `overlayOffsetContainer` 的 `Padding.Top`（`:1722-1723`）；屏幕层 `ScalingContainer` 在剩下的 W × (H − T) 里按 1024×768 等比缩放，单位 = min(W/1024, (H − T)/768)；工具栏 `MoveToY` 500 ms OutQuint（`Toolbar.cs:287-298`）。

做法：
- `screenUnits.ts`：纯函数 `stageFit(W, H, T)` 给出排版盒（宽 W/k、高 40·s1 + (H − T)/k）与变换（`translate(0, T − 40·s1·k) scale(k)`，k = 单位(T)/u）。本仓的屏按「工具栏全显」排，这个映射把工具栏以下那块区域精确地放到工具栏此刻让出之后的区域上，贴边的元素（跑马灯、侧翼闪光、喷泉）也是精确的；代价是滑动的 500 ms 里每帧排版一次。工具栏全显时不写任何样式（恒等，没有包含块、没有层叠上下文）。
- `App.svelte`：所有屏外面包一层 `.screen-fit`，每帧读工具栏位移动画（WAAPI）此刻的进度，换成「工具栏显示比例」，写舞台的宽高 / `translate` / `scale` 与设置抽屉的 `top`。这对应官方每帧读 `Toolbar.Position.Y`（`OsuGame.cs:183`）。不另起一个钟：工具栏动画在长帧之后要到就绪那一刻才定起点，另起的钟会早一两帧（远端回归后改的，见下）。游玩屏与片头不进这套映射（本来就按工具栏收起排）。共享 logo 留在舞台外（它的 `plus-lighter` 与视口坐标不受影响），按 `liveMenuUnit()` 换算。
- `MainMenu.svelte`：Initial 态 logo 中心取内容区域中心；`.mm-content` 是工具栏以下的屏幕区域。远端回归后背景 `.mm-background` 也挪进屏幕区域（官方背景屏幕栈在 `OsuScreenStack` 里，整个屏幕栈在 `ScreenOffsetContainer` 里，`OsuGame.cs:1103-1115`），此前它铺满整个舞台，工具栏收起时被映射到视口上方 40·s1·k，视差容器的中心与尺寸都偏了。
- `Intro.svelte`：片头单位 s1（片头工具栏恒收起）。

截图三轮（DPR 2，1280×720 / 1920×1080 / 900×1000，亲眼看过）：r1 Initial / TopLevel / Ctrl+T / 设置抽屉 + Ctrl+T；r2 同组（134 之后）；r3 返回主菜单 60 / 250 / 900 ms（背景挪进屏幕区域之后）。节选在 `shots/`：Initial logo 在整屏中心；Ctrl+T 收起后舞台单位回到 s1、抽屉顶到 0；工具栏全显时背景从工具栏底开始，工具栏不透明，看不出接缝。

## 134

核对：成立。球 = logo 贴图 × 0.94（`OsuLogo.cs:42`、`:177`）；贴图边长用本仓代用值 460（`IntroSequence.cs:21` 的 `logo_size`，选歌页与过渡屏用的是同一个数）⇒ Initial（scale 1，`ButtonSystem.cs:474`）432.4 个单位，TopLevel（0.5，`:514`）216.2 个。`SizeForFlow` = 460，按钮行偏移 40 − (140 + 460/4) = −215。命中区交给 logoContainer（`OsuLogo.cs:89`），随悬停、按下、振幅、节拍、拖动缩放。
做法：`menuLogoLayout.ts` 的直径常量改 432.4；`MenuLogo.svelte` 按钮本身不接指针，命中区是 `.menu-logo-visual` 里的圆形 `.menu-logo-hit`（随变换一起缩放）；投影按直径等比。
460 是代用值：官方那行注释写着「this should probably be 480」。本仓选歌页、过渡屏都用 460，为一致没有动。

## 135

核对：成立。`BackgroundScreen.cs:16-18` `x_movement_amount = 50`、`TRANSITION_LENGTH = 500`；返回时 `OnResuming` → `MoveToX(0, 500, OutExpo)`（`:83-87`）；平时 `Scale = 1 + 50 / DrawSize.X × 2`（`:49-52`）。第一次到达（片头之后）不播：官方此时没有被挂起过，起点就是 0。
做法：`menuResumeTimeline.ts` 加 `backgroundX` 一段，`MENU_RESUME_MS` 从 364 变 500；`MainMenu.svelte` 新增背景屏层 `.mm-background-screen`（兜底渐变挪到这层），`translate` 由返回进场逐帧写，`scale` 由 ResizeObserver 按 1 + 100·u / 宽算。每一帧左右都盖住视口（本机读数左缘 ≤ 0、右缘 ≥ W）。

## 远端回归与跟进

1. `c-scale-131-aff-1`（`ad6bd8db`，56 份）：前三块的红都是存量 spec 写死了「Initial 单位 = u」「圆心 = 舞台中心」，以及 d28 承托层向上找的步数上限，假时钟下 46j 助手没推过工具栏滑入。已在 `14f57e95` 跟改。第 4 块的 41 C2 是「同一段文字有 2 个元素」的严格模式冲突，本机在合并后的 HEAD 上单跑是绿的，与本段无关（见下面的范围外）。
2. `c-scale-green-1`（`f45a2e94`，10 份）9 红，分三类：
   - 134 让球变大以后，存量 spec 里写死的像素与行偏移不对了：05e D402 取样点、05f U3 环带半径、U4 行偏移、U12（屏心落在「开始游玩」上）、117 A-02（拖到 150/40 后松开仍在球上；官方 `OsuLogo.cs:436` `DragBlocksClick => false`，松开会点到 logo）。已在 `0ab99d39` 跟改，产品不动。
   - 50h P1：等「光标在中心」的那一步时，按钮容器已是工具栏以下的区域（中心低 18.75 px），中心读数一直对不上；6 s 后闲置收回 Initial，舞台变换让背景容器伸到视口外，读到 6.094 / 2.418（官方 6.328 / 2.292）。产品改：背景挪进屏幕区域。spec 改：主菜单视差的预测容器换成屏幕区域。
   - 131 Ctrl+T、135 曲线误差 0.15 / 0.141：是采样的问题，不是产品的问题。`motion118` 在 rAF 回调里读，回调按登记先后跑，采样循环先登记，所以读到的是页面上一帧写的值；遇到 66–83 ms 的卡顿帧，那一帧的滞后就是整段，拟合不出固定起点（`regress/green1-131-select-ctrl-t.json`：每个读数都等于上一帧时刻的官方曲线值）。加了可选的 `afterFrame`：用 ResizeObserver 探针，在本帧 rAF 回调与排版之后、绘制之前读。先试过 MessageChannel，本机实测输入后的第一帧会被插队，读到的是第二帧的值，所以没用。131 / 135 改用它。
3. `c-scale-fin-1`（`92142162`，58 份：131 的 56 份影响面 + green-1 的 10 份 + 05b 皮肤背景，去重）：521 绿 3 红。
   - 05e D310：交接假时钟冻结时，工具栏滑入仍走真实时钟。用例在假时钟推过 1825 ms 后立即量，读到工具栏滑到约九成时的单位（直径 193.21，应为 192.13）。改 spec，等工具栏滑完再量（`88f9100b`）。
   - 131 主菜单展开：两条曲线误差都只有 0.001 / 0.003，但舞台起点 30 ms、工具栏 63 ms。100 ms 的长帧之后，工具栏 WAAPI 就绪晚两帧，舞台自己的钟早了两帧。产品改：舞台读工具栏动画的进度（`3450458b`）。
   - 135：返回进场用 `performance.now()`，主菜单在长帧里挂上，比帧时刻晚 30 ms 左右，第一帧已走了一截、之后又整段落后（误差 0.116）。产品改：没注入交接时钟时用 rAF 帧时刻、从挂载后第一帧起算；注入时钟时（端到端定格）不变（`3450458b`）。
4. 终跑 `c-scale-fin-2`（`f198723e`，59 份：上面 58 份 + 46i 下拉）：6 块全 rc 0，563/563（75 + 103 + 74 + 146 + 118 + 47，`regress/fin2-f676c9ac-chunk*.txt`）。
   并入 `1fa6bd49` 之后没有再跑远端：合进来的 133 / 137 / 138 不碰本段文件，`npm run check` 与本机三份新 spec 都已在合并后重跑（见下）。

本机（最终合并 `f198723e`，`--gpu`）：`node tools/local/e2e.mjs c-scale 42741 --gpu tests/131-toolbar-offset-follow.spec.ts tests/134-logo-diameter-hit-area.spec.ts tests/135-menu-background-resume.spec.ts tests/46i-dropdown.spec.ts` 23/23（`local/e2e-new-specs-f676c9ac.txt`）。最后并入 `1fa6bd49`（`a98e390a`）之后，同一条命令只跑三份新 spec，9/9（`local/e2e-new-specs-252712cb.txt`）。`3450458b` 之后，对时钟敏感的 131、135、49x、117、05e、50h、05f 本机 55/55（`local/e2e-clock-sensitive-738dec22.txt`）。跟进之后 05e D402、131、135、50h 全文件、05b 皮肤背景本机 12/12；05b 修复轮 9、05f U3 / U4 / U12、117 A-02 本机绿。
`npm run check`：最终合并 `a98e390a` 后 rc 0，9587/9587（`check-tail.txt`）。impeccable `detect --json`：App.svelte、MainMenu.svelte、Intro.svelte、MenuLogo.svelte、SharedLogo.svelte 都是 `[]`。

## 改到的 spec 面

新：`tests/131-toolbar-offset-follow.spec.ts`、`tests/134-logo-diameter-hit-area.spec.ts`、`tests/135-menu-background-resume.spec.ts`。
跟改：05b-menu-kiai-visualiser、05b-r11-d28-arms、05e-shared-logo-handoff、05f-main-menu-fill-shadow、117-main-menu-ux、119-intro-rhythm、43c-songselect-columns、50h-menu-parallax；助手 `screenUnit117.ts`（`initialScreenUnitFor` / `readInitialScreenUnit`）、`reducedMotion46j.ts`、`motion118.ts`（`afterFrame`，可选，缺省行为不变）。

## 与官方仍不同的地方

- 舞台滑动的 500 ms 里共享 logo 比舞台晚一帧：logo 读舞台几何是在同帧写入之前读的。
- 工具栏没挂上就开始滑动时（找不到它的位移动画），舞台按帧时刻自己走同一条曲线兜底。
- 舞台带变换的时候（工具栏收起或滑动中）是一个层叠上下文：舞台里的确认框盖不过工具栏。官方的确认框是 overlay，不在屏幕层里。
- 返回进场的最初几帧，按钮带右端有一条缝：`.mm-band` 跟着 `.mm-area` 一起平移，官方 `ButtonArea` 的底是 X 方向放大 2 倍的（`ButtonArea.cs:102`）。截图在 `shots/r3-900x1000-a-60ms.png`。
- 去选歌页时背景的 `OnSuspending` 滑出（`BackgroundScreen.cs:66-70`，−50，500 ms InOutQuart）没做：不在 135 的 brief 里。

## 范围外发现

- 过渡屏把占位盒边长（460 × 0.15）当成球径，少乘了 0.94：`src/screens/loader/PlayerLoader.svelte:234`、`:570`；官方 `OsuLogo.cs:42`。
- 过渡屏在 Ctrl+T 时不跟工具栏（131 把游玩屏排除在映射外）：第一次进入时工具栏全显，是恒等，没问题；在过渡屏里按 Ctrl+T 收起工具栏，官方屏幕区域会变，本仓不变。
- 选歌页有两处 `max-height` 用 `100dvh` 减工具栏高：`src/screens/SongSelect.svelte:8405`、`:8568`。舞台带变换时（工具栏收起）排版盒的高不是视口高，这两处会偏。
- `motion118` 的缺省采样读的是页面上一帧写的值（见上面第 2 条）。其余用 rAF 逐帧写的动画 spec，在卡顿的远端上也会这样假红；`afterFrame` 可以直接用。
- 41 C2（`tests/41-first-run.spec.ts:239`）远端 `ad6bd8db` 一次严格模式冲突（`getByText('Prefer metadata in original language')` 命中 2 个元素），本机单跑是绿的。看着像是设置页预挂载与首次运行向导撞在同一时刻。

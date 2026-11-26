# c-scale2（151）实现报告

分支 `impl/c-scale2`，起点集成分支 `5c3762c4`，交付前并入 `e77563d8`（`c7529375`，只带进 147 / 149 的测试与票面，不碰 `src/`）。
证据在同名目录 `c-scale2/`：先红（`151-red-unit.txt`、`151-red-e2e-remote-*.txt`、`local/151-footer-red-4f629854dist.txt`）、impeccable（`151-impeccable.txt`）、`check-tail.txt`（并入后 `npm run check` 末 20 行）、`regress/`（远端汇总、采样 JSON、05d 成对 ×10）、`local/`（本机读数）、`shots/`（截图节选与截图脚本）。

## 结论一览

| 条 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 1 过渡屏 logo 球径 ×0.94 | 做了，brief 成立 | 远端 `6f4f0eae`：1280×720 球径 61.32，应为 57.64 | 本机 57.64（= 64.86·u） |
| 2 过渡屏跟随 Ctrl+T | 做了，brief 成立；页脚一并跟随（见下） | 远端 `6f4f0eae`：1920×1080 / 900×1000 内容中心 540 / 500，应在工具栏以下区域中心 568.1 / 517.6；逐帧用例中途 0 个采样。页脚：本机旧构建返回钮 319.9，应为 240·s1 = 337.5 | 本机 9/9；单位与内容中心逐帧 OutQuint，与工具栏同起步 |
| 3 选歌页两处 `max-height` | 做了，brief 成立；连带 `main` 的 `height: 100vh` | 远端 `<pruned>`：900×1000 收起后页脚底 982.4，应为 1000 | 本机绿 |
| 4 对话框挂载点 | **核对不成立，跳过** | 守卫用例在改前就是绿的（远端 `6f4f0eae` 1/1） | — |
| 5 主菜单按钮带 2 倍宽 | 做了，brief 成立 | 远端 `6f4f0eae`：静止宽 1280，应为 2W = 2560 | 本机绿；右缘随按钮行 OutQuint 300 ms，官方盖住视口的帧里本仓缺口 ≤ 0.5 px |
| 6 背景挂起滑出 | 做了，brief 成立 | 单测红（`151-red-unit.txt`）；远端 `6f4f0eae` 区间里背景不动；远端 `<pruned>` 定格 t=125 读到 0，应为 −1.5625 | 本机绿；定格读数逐点相符 |

提交：`6f4f0eae`（先红）、`<pruned>`（先红补：第 3 条夹具带谱面、第 6 条加定格读数）、`5d81cfc1`（实现）、`<pruned>`（第 2 条：页脚）、`5a1d52ea`（第 6 条：退场按帧时刻）、合并 `c7529375`。

## 逐条核对与做法

### 1 过渡屏 logo 球径

核对：成立。占位（官方 `LogoFacade`）边长 = `SizeForFlow × Scale`（`LogoTrackingContainer.cs:94`），`SizeForFlow` 只算贴图（`OsuLogo.cs:76`），不含 0.94；球是贴图 × `SCALE_ADJUST` 0.94（`OsuLogo.cs:42`、`:177`）。本仓把占位边长直接当成 `visualDiameterAtRest`，球大了 1/0.94。
做法：`PlayerLoader.svelte` 的 `geometry()` 返回 `LOGO_BOX_UNITS × 0.94 × 单位`；占位边长（69 单位）不变。05e H2 的直径期望跟改为「占位布局边长 × 0.94」（原来断言直径 = 占位边长，正是这个错）。

### 2 过渡屏跟随 Ctrl+T

核对：成立。官方过渡屏在屏幕栈里，区域 = 工具栏以下（`OsuGame.cs:183`、`:1722`），过渡屏期间工具栏照常可用（`PlayerLoader.cs:59` 首次进入 `hideOverlays` 为假，`OsuGame.cs:1812-1815` `Toolbar.Show()`）。brief 让核对的「游玩屏本身」：`Player` 的 `HideOverlaysOnEnter => true`，游玩中工具栏隐藏且 `OverlayActivation.Disabled` 不收 Ctrl+T（`Toolbar.cs:301-303`），本仓 `toolbarBlocked` 已经这样处理，游玩画面本来就按收起排，所以只做过渡屏。
做法：过渡屏不进舞台映射（与游玩画面同在一个包装里，游玩画面按整屏排），自己换单位：`screenUnits.ts` 加 `subscribeToolbarShownFraction`（`App.svelte` 写比例的同一个 rAF 回调里同步通知，不会晚一帧）；`--loader-u` = min(W/1024, (H − 工具栏此刻的高)/768)、`--loader-toolbar` = 工具栏此刻的高，都由脚本写在根节点 `style` 上（原来是两条 CSS 规则：从选歌页进来 `--u` / 40·s1，重开 `--s1` / 0，正好是比例 1 / 0 两个端点，所以重开的行为不变）；内容层 `inset-top` 让出工具栏，居中在区域里（`PlayerLoader.cs:213-220`）。
页脚：截图第 1 轮看到收起后返回钮没变。官方 `ScreenFooter` 与屏幕栈同在屏幕层的 `ScalingContainer` 里（`OsuGame.cs:1108-1130`），选歌页的页脚在 131 的舞台映射下本来就跟着变；过渡屏的页脚原来用视口的 u。改为与本屏同一个单位（全显时仍与选歌页逐位相同；重开回来的过渡屏页脚因此也从 u 变成 s1，与官方一致）。先红用旧构建在本机跑出（1920×1080 收起后返回钮 319.9，应为 337.5），见 `local/151-footer-red-4f629854dist.txt`。

### 3 选歌页 `max-height`

核对：成立。两处浮层是 `position: fixed`，舞台带变换时包含块是 `.screen-fit` 的排版盒，宽度受限的视口上收起后它比视口高 40·s1，`100dvh` 让浮层顶停在原来工具栏的下面。
做法：两处改成 `100%`（相对包含块；平时包含块是视口，结果不变）。连带：`main` 的 `height: 100vh` 同样问题，收起后页脚浮在视口底之上 17.6 px（远端先红读数），改成 `100%`，同 131 对 `.menu-stage` 的改法。
说明：远端先红是在页脚这一步红的，后面的浮层顶断言没走到。按推算，只修 `main` 不修 `max-height` 时浮层顶会落在 `edge + 35.2`，用例要的是 `edge`，同一条用例能抓到。这一点是推算，没有单独跑出来。

### 4 对话框挂载点：核对不成立

`ConfirmDialog.svelte:138-141` 的 `toBody` 早在 42 第二段就把遮罩挂到 `document.body` 下，不在 `.screen-fit` 里（c-scale 报告里「舞台里的确认框盖不过工具栏」那条是对旧状态的推断）。其余会盖过工具栏的弹层（`ContextMenu`、`Dropdown`、`ModPresetPopover`、`ModPresetColumn` 的提示）也都挂在 body 下。新用例「Ctrl+T 收起后打开确认框：挂在 body 下、铺满视口」在改前就是绿的，留作守卫。`05b-confirm-dialog-stacking` 照旧在回归面里。

### 5 主菜单按钮带

核对：成立。`ButtonAreaBackground` 是 `RelativeSizeAxes = Both`、`Size = (2, 1)`、居中、纯色 `Gray(50)`（`ButtonArea.cs:99-106`）；按钮行从 −800 `MoveTo(0, 300, OutQuint)`（`MainMenu.cs:294`）。
做法：`.mm-band` `left/right: -50%`（2 倍宽、居中）；原来两端 15% 的渐隐在 2 倍宽下本就落在视口外，改成纯色，位移中右端与官方一样是硬边。截图第 1、3 轮：返回 30 ms 时按钮带盖满视口右缘，静止时与改前同样贯通全宽。

### 6 背景挂起滑出

核对：成立。`BackgroundScreen.OnSuspending` → `MoveToX(-50, 500, InOutQuart)`（`BackgroundScreen.cs:16-18`、`:66-70`）。
做法：`menuExitTimeline.ts` 加 `backgroundX`（`MENU_EXIT_MS` 仍是 1000，背景 500 ms 在它之内）；`MainMenu.svelte` 退场循环写 `backgroundX`（135 的返回进场用的是同一个量，轴一致）。
跟进（`5a1d52ea`）：本机实时采样第二次跑出曲线误差 0.083（第一次绿）：退场那几帧选歌页正在挂载，退场循环在 rAF 回调里读 `performance.now()`，回调常在帧里很晚才跑，读数与画出来的那一帧忽前忽后。照 135（`3450458b`）的做法：没注入时钟时按 rAF 帧时刻、从第一帧起算；注入时钟（端到端定格）不变。之后本机 151 + 05e + 49x + 135 共 28/28，151 并入后 9/9。

## 动效采样（motion118 `afterFrame`）

- 第 2 条 1280×720 Ctrl+T：单位与内容中心各一条 OutQuint 500 ms，误差阈 0.05，与工具栏起点差 ≤ 20 ms：本机绿。
- 第 5 条：按钮带右缘换成按钮行位移，比 OutQuint 300 ms，阈 0.05：本机绿。
- 第 6 条：InOutQuart 500 ms，阈 0.05：本机绿；另有交接时钟定格的逐点读数（t = 0 / 125 / 250 / 375 / 500 → 0 / −1.5625 / −25 / −48.4375 / −50 单位，±0.05）。截图脚本读到的 t=250：1280×720 −22.217 px = −25·u、1920×1080 −33.325 px、900×1000 −21.973 px，都等于 −25 个单位。
- 远端读数：先红轮（`6f4f0eae`）的三份 JSON 在 `regress/red1-*.json`；改后在 fin-2 里（见下）。

## 截图三轮（DPR 2，1280×720 / 1920×1080 / 900×1000，亲眼看过）

脚本 `shots/shot151.mjs.txt`。读数 `shots/r3-notes.json`。
- r1：过渡屏全显 / Ctrl+T 收起（内容重新居中、变大，logo 57.6 → 60.8 px）；选歌页收起 + Mods 浮层（900×1000 页脚贴底）；返回主菜单 30 / 500 ms（按钮带盖满右缘）；离开主菜单 250 ms。发现过渡屏页脚不跟随 → 改（`<pruned>`）。
- r2：过渡屏收起后返回钮与页脚条随单位变大；滑动 150 ms 中间帧内容在两态之间。
- r3（并入后的构建）：元件级裁切：页脚全显 / 收起（1920×1080 高 134 → 142 设备 px）、按钮区 30 ms、过渡屏内容栈。
看到的、不在本票内的：900×1000 下过渡屏长标题压到右栏下面，全显、收起两态都一样（单位都是 W/1024），与本票无关。

## impeccable

`PlayerLoader.svelte`、`SongSelect.svelte`、`MainMenu.svelte`：`detect --json` 均为 `[]`（`151-impeccable.txt`）。

## 门禁与回归

- `npm run check`：并入 `e77563d8` 后 rc 0，9589/9589（`check-tail.txt`）。
- 本机 `--gpu`：`node tools/local/e2e.mjs c-scale2 42781 --gpu tests/151-screen-scale-followups.spec.ts` 并入后 9/9（`local/e2e-151-4b9a34a4.txt`）；`5a1d52ea` 上 151 + 05e + 49x + 135 共 28/28。
- 远端 `c-scale2-151-aff-1`（`5d81cfc1`，60 份：131/134/135/117/120/05b 层叠/46c/43c + 用到过渡屏、主菜单、选歌页浮层的 spec）：（结果见下）。唯一的红是 `05d-main-menu-expand-delay:302`（Esc 收起后「开始游玩」开始变窄 66.7 ms，阈 51.1）。成对 ×10：改前 `5c3762c4` 4/10 红、改后 `c7529375` 1/10 红，同一类读数（`regress/05d-302-x10-*.txt`），本机 ×5 5/5：既有的计时假红，与本票无关。
- 远端 `c-scale2-151-fin-2`（`c7529375`，43 份：上面 60 份里去掉选歌页浮层相关的 17 份）：（结果见下）。

## 与官方仍不同的地方

- 过渡屏的单位在 Ctrl+T 时逐帧改 `--loader-u`（整屏子树重算样式），不是舞台那种单个变换；过渡屏子树小，本机采样没有看到掉帧，但没有专门量。
- 窄视口（≤ 720 宽）过渡屏的内容单位仍钉成 1 px、页脚按 u，同 16b2 以来的做法。

## 远端结果与收尾（leader 补记，2026-11-17）

实现方在收尾阶段连续被 API 499 中断，以下由 leader 读结果补记。

- `c-scale2-151-fin-2`（`c7529375`，43 份）：5 块共 455 过 1 败。败的是 `16b-loader-footer-stars.spec.ts:114`（A1 页脚放行下沉）。本票让过渡屏页脚改用本屏单位，工具栏收起时单位从 u 走向 s1，旧用例的期望下沉量是按 u 写的。实现方已在 `b46a371f` 跟改用例（下沉量按页脚此刻的单位比，依据 `OsuGame.cs:1108-1130`）；这一提交的远端读数在 leader 的合并后回归里补。
- `05d-main-menu-expand-delay:302` 的计时假红见上文成对 ×10；`05d:239` 的另一处假红已由 94 号票（c-tests）修掉。
- 末次并入集成分支 `5bf9b922`（`05d2c79a`）。

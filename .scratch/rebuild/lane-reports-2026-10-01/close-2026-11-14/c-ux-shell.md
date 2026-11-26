# c-ux-shell：票 118（外壳浮层）

分支 `impl/c-ux-shell`，最后提交见文末。证据在 `c-ux-shell/`：`red/` 改前读数与先红日志，`after/` 改后读数，`frames/` 量帧，`regression/` 回归，`shots/` 元件级截图（`before-*` 是 16497609，`after-*` 是本分支），`A-06/`、`A-11/`、`E-16/` 是单测先红 / 转绿输出，`impeccable-detect.txt`，`check-tail.txt`。

## 结论

十条发现都对着当前代码与官方源码核过，全部成立，全部按官方改了。有两处与 findings 的转述不同，按官方源码做：

- 托盘「转走」是 600 ms，不是 findings 写的 500 ms：`NotificationOverlay.TRANSITION_LENGTH = 600`（`NotificationOverlay.cs:40`），`NotificationOverlayToastTray.cs:147-148` 用的就是它。
- 卡片顶边离托盘顶 23，不是 20：托盘 `Padding(20)` 加上卡片自己 `DragContainer` 的上内边距 3（`Notification.cs:137-141`）。

**坏消息，先说**：

- 量帧有一处没压下去：通知场景（三张卡进场、点 × 甩掉一张）三轮合计的 >25 ms 帧从 3–4 个变成 6–8 个。p50、p95、max 都没变。多出来的是每轮一个 33–50 ms 的帧，四组对照里都落在同一时刻（约 1800 ms，即点 × 的那一下，甩出动画起步）。改前点 × 是直接撤卡，没有动画。LoAF 只记 ≥50 ms 的帧，抓不到它，归因没做完。确认框场景四组对照是 10–11 → 10、12、14、17，落在改前的波动里。f86c2aaf 试过给 `.dialog`、`.ring-icon`、`.notification-slot` 加常驻合成层，加了反而多 2–4 个，已在 52dd5309 撤掉。数据见「流畅度」与 `frames/frames.md`。
- 118 spec 的 A-11 e2e 用例原来在旧代码上也是绿的（两次远端先红都这样）：`gotoSongSelect` 返回时主菜单还在退场、仍可见，「主菜单可见」读到的是它。<pruned> 改成先等主菜单撤掉再按 Alt+Home，并要求选歌页退场；在 16497609 的副本上本机复跑为红（`A-11/red-e2e-base-local.txt`），本分支绿。单测接缝的先红见 `A-11/red-unit.txt`。
- 回归里抓到本分支引入的问题，都已修掉（见「回归」）。产品上有两处：
  - 收起中的确认框和点唱机浮层仍被选歌页当成「开着」。
  - 关框那一刻把按住进度清零，按满的进度条先跳空再淡出。
- 用例上有两处：
  - 确认框 PopIn 期间按钮在动，按住用例会被动移出按钮。
  - 主菜单 Initial 态工具栏收着，存量用例在主菜单上点工具栏会等到超时。
- 最终状态（并入集成分支 39a88cfe 之后）：远端 118 ×3 36/36，两张回归清单 173/173、146/146；本机 118 12/12；`npm run check` 9520/9520。

## 逐条核对与处置

| 编号 | 核对（本仓 / 官方） | 处置 |
|---|---|---|
| A-03 | `App.svelte` 的 `hidden` 不看主菜单 stage，`Toolbar.svelte` `{#if !hidden}` 直接挂卸。官方：`MainMenu.cs:56` Initial 时隐藏浮层；`ButtonSystem.cs:462-475` 回 Initial 后延迟 `buttonArea.Alpha×150` 收起；`:488-505` 展开 200 ms 后显示；`Toolbar.cs:287-299` PopIn = MoveToY 500 OutQuint + FadeIn 125 OutQuint，PopOut = MoveToY 500 OutQuint + FadeOut 500 InQuint。成立 | 新增 `toolbarVisibility.ts`，纯函数，带单测：主菜单状态到显隐步骤的映射，延迟由 `App.svelte` 计时，Ctrl+T 记 `hiddenByUser`。工具栏显隐改为 WAAPI 轨（`overlayMotion.ts`），收起动画走完才撤 DOM，收起期间 `inert`。修了一处自己引入的缺陷：主菜单每次交互都重报同一个 stage，原来会作废排着的收起（`applyToolbarStep(null)` 改成先返回） |
| A-05 | `ConfirmDialog.svelte` 用 `{#if open}`，遮罩一次到位 0.6，宽 360 px，环 40 px。官方 `PopupDialog.cs:304-334`、`DialogOverlay.cs:54`（宽 500）、`OsuFocusedOverlayContainer.cs:144` → `OsuGame.cs:276-277`（压暗）。成立 | PopIn：内容 0.7 → 1 750 OutElasticHalf + FadeIn 500 OutQuint；环 20 → 100 750 OutQuint；图标延迟 100 后 0 → 1 750 OutQuint。PopOut：0.7 500 Out + FadeOut 500 OutQuint，走完才撤。版式按 s1 缩放：宽 500、上下内边距 60、环 100（边 5）、标题 25、正文 18；第三轮截图后补上按钮高 50、字号 18（`PopupDialogButton.cs:14-16`）。压暗改为登记 `blockingOverlays.ts`，由 `App.svelte` 统一 500 ms OutQuint 压暗屏幕，工具栏不压暗，同官方。选歌页删谱面集、模组预设删除这两处调用方原来用 `{#if}` 包着对话框，收起动画走不完；改成首次打开后常挂、`open` 跟着目标。收起中的框整层 `inert`，撤掉 `role="alertdialog"` 与 `aria-modal`，关的那一刻放掉框里的焦点；按住进度改在打开时清零，按满的进度条满着淡出 |
| A-06 / E-06 | `NotificationTray.svelte` `{#each}` 没有任何过渡。官方 `Notification.cs:257-286`、`NotificationOverlayToastTray.cs:81-82`、`:136-161`，`NotificationOverlay.cs:230-248`。成立 | 每张卡分三层，对应官方 `Notification` / `DragContainer` / `MainContent`。进场：FadeIn 200 线性，卡片从自身宽度 MoveToX 500 OutQuint，加亮层 2000 OutQuart。补位：FLIP，150 OutQuart，中途再变从当下接着走。退场分三种，原因由 `notifications.ts` 的 `takeRemovalReason` 给：左键 FadeOut 100；×/非左键甩出（官方速度、重力、绕左上角旋转、占位按 1 + X/300 收缩、FadeOut 600 In）；到期转走（先拿出 flow，右移 400 + FadeOut，各 600 OutQuint）。托盘开合：横移 320·s1 600 OutQuint + 透明度 300 OutQuint。托盘 `top` 跟着工具栏 500 OutQuint |
| A-07 | 浮层挂在按钮下、宽 288、`{#if}` 卸载。官方 `OsuGame.cs:1240-1244`（TopRight）、`NowPlayingOverlay.cs:38-43`（宽 400、播放器高 130、margin 10）、`:289-300`。成立 | 浮层移到屏幕右上，右 10、工具栏下 10，宽 400·s1，播放器高 130·s1。PopIn：FadeIn 500 OutQuint + 缩放 0.9 → 1 500 OutElasticHalf。PopOut：FadeOut 500 OutQuint + 缩放 → 0.9 500 OutQuint，走完才撤。浮层常驻在工具栏外，工具栏收起时照样能开 |
| A-11 | `globalHandlers.ts` 处理表里没有 `home`。官方 `GlobalActionContainer.cs:99`、`ToolbarHomeButton.cs:16`。成立。单测先红：处理表没有 `home`。e2e 先红：<pruned> 修正用例之后，在 16497609 的副本上本机复跑为红（主菜单不出现，见「坏消息」第二条） | `globalActions.ts` 加 `home`，`globalHandlers.ts` 接到工具栏的 `triggerHome`：等于点一下「主菜单」，按钮照样闪一下；工具栏收起时也处理（`Toolbar.cs:44-45`） |
| A-15 | 左「主菜单、点唱机」，右「设置、通知」；没有时钟、说明、闪光；按下 scale 0.96。官方 `Toolbar.cs:100-180`、`ToolbarButton.cs:124-204`、`ToolbarClock.cs`。成立 | 分组改为左 [设置, 主菜单]、右 [点唱机, 时钟, 通知]。悬停层 FadeIn 300 OutQuint / FadeOut 200 Out。点击闪光 FadeIn 50 后 FadeOutFromOne 800 OutQuint。去掉按下形变。悬停说明有主标题、副标题、热键框，200 OutQuint 淡入、100 Out 淡出；右组右对齐。工具栏下方暗渐变：进入 2500 OutQuint，离开 200 OutQuint。新增时钟 `ToolbarClock.svelte` + `toolbarClock.ts`（带单测）：模拟钟面加数字，下行是运行时长，点击切换三种样式，样式存设置。说明文案照官方的 header title / description |
| A-17 | 点唱机按钮跟着 `attachBeatSync` 脉动。依据是已不存在的「界面不允许彻底静止」。官方 `ToolbarMusicButton.cs:22-135` 只有一根音量条。成立 | 去掉脉动。加音量条：宽 3、高 20，底 25% 白，填充 = 主音量，变化时 200 OutQuint；滚轮调音量时加宽到 6，1 s 后收回，各 500 OutQuint |
| E-07 | 删皮肤 / 删成绩共用 `ConfirmDialog`。成立 | 随 A-05 一起修好；118 spec 的 E-07 用例从设置页删皮肤进 |
| E-16 | 进行中写「正在导入 0/共 1 个」，完成只写「导入完成」。官方 `RealmArchiveModelImporter.cs:116`、`:139`、`:174-183`。成立 | 准备中 →「正在导入谱面：准备中…」；之后 →「正在导入谱面：已完成 k/N」；只有一个谱面集 →「导入完成：艺术家 - 标题 (谱师)」（`BeatmapMetadataInfoExtensions.cs:57-65`）；多个 →「导入完成：N 个谱面集」；可点时末尾加「，点击查看」。部分成功、部分失败的文案保留此前的裁定（R6 / D6），只加「，点击查看」，同官方 `CompletionText +=`。皮肤批同构。en、ja、ko 同步 |

### 与官方不同的取舍（都写在代码头注释里）

- 热键框显示一整串「CONTROL+O」。官方是每个键一个框。沿用本仓 `formatSlot` 的键名，只改了框的样式。
- 通知区最高不超过视口剩余高度，超过时才开纵向滚动。官方没有这条，但卡片堆多了，没有滚动兜底就会看不见。不超高时不开滚动，所以甩出、转走的卡不会被裁掉。
- 确认框焦点在按钮上时，Enter 交给按钮（沿用 43l / D190 的偏离）。

## 先红

- 先红提交 `<pruned>`：基于 16497609，只加 118 spec、采样助手与 `officialEasing` 的缓动函数。
- 远端 c-ux-shell-red-2：11 红 1 绿，绿的是 A-11 e2e。摘要见 `red/red-2-e2e-summary.txt`。
- 第一版先红 c-ux-shell-red-1 也是 11 红 1 绿。
- 红的原因与 findings 的实测一致：
  - A-03：Initial 时工具栏是显示的，展开时没有延迟入场。
  - A-07：浮层一关就卸载。
  - A-05 / E-07 / A-06：采样里根本没有动画中间帧，第一帧就是终态。
  - E-16：文案不同。
- 单测先红：
  - `A-11/red-unit.txt`：处理表没有 `home`。
  - `A-06/red-unit.txt`：`takeRemovalReason` 不存在。
  - `E-16/red-unit.txt`：文案键不存在。

改前的动画读数取自审计证据（`.tmp/audit-2026-11-16/A/remote1/*.json`）：

| 动画 | 官方时长 | 改前读数 | 改前偏差 |
|---|---|---|---|
| 工具栏显隐 | 500 ms | 一帧瞬切 | 时长偏差 −500 ms，曲线最大误差 1.0（阶跃） |
| 确认框 | PopIn 750 / PopOut 500 ms | 一帧出现、一帧消失 | 同上，阶跃 |
| 通知进场 / 补位 / 退场 | 200–600 ms | 第一帧 op 1，旧卡一帧跳 85 px | 同上，阶跃 |
| 点唱机浮层 | 500 ms | 进场 300 ms 位移 8 px，退场一帧卸载 | 进场时长 −200 ms、无缩放；退场为阶跃 |

## 改后（逐帧采样对官方曲线）

拟合方法：
- 名义时长固定，只搜起点（`maxError` 用于断言）。
- 起点和时长都放开拟合一次，得到时长偏差，只写进读数。Out 系缓动的尾巴很平，时长在尾部几乎分辨不出来，不拿来断言。
- 断言阈值：名义时长下最大误差 ≤ 0.05。起点 −20 ms … +max(60, 3 帧 + 15) ms，再加上名义起点前 250 ms 到后 300 ms 之间的主线程卡顿（每个帧间隔超出 2 帧的部分之和，`motion118.ts` 的 `stallMs`）。卡顿期间计时器与动画起点都顺延，官方的 `Scheduler.AddDelayed` 与变换起点同样按卡顿之后的时钟算。远端主菜单展开、刚进选歌页本来就有 150–280 ms 的长帧，改前同样有。
- 确认框的 PopIn 起点从框挂上的那一帧算。远端按键到挂上约 156 ms，是选歌页异步查这份谱面集的本地成绩数，改前同样有，不属于本票。这段另记为 `mountAfterKeyMs`。

本机 `--gpu` 读数（RDP 32 Hz）见 `after/local-fits.md`，远端 60 Hz 读数见 `after/remote-fits.md`。远端汇总：

远端是 85633172 上 `--repeat-each=3`，36/36 通过，共 81 条曲线拟合（`after/remote-fits.md`，原始读数在 `after/remote/`）：

- 名义时长下的最大误差都 ≤ 0.022，阈值 0.05。
- 自由拟合的时长偏差在 −6…+25 ms。
- 每条曲线的动画区间里至少有 2 个采样。
- 起点偏移：没有卡顿的曲线在 0–84 ms。有卡顿的集中在两处：
  - 主菜单展开：名义起点附近卡了 450–466 ms，改前同样有。工具栏 PopIn 的位移晚 84–151 ms。透明度（125 ms FadeIn）晚 293–377 ms，但这条区间里只有 2–3 个采样，起点定不准，和同一次位移的起点对不上。这条在远端只能说明「形状对、没跳」，起点以本机读数为准：本机位移与透明度都是 73 ms，一致。
  - 确认框打开：卡了 50–150 ms，起点晚 33–84 ms。

### 交互边界

用例覆盖：
- 动画中途再按 Ctrl+T，从当下位置接着走，相邻两帧最大位移 10.4 px，工具栏高 37.5。
- 快速连点点唱机三次，最终是开着的，缩放与透明度不跳。
- 确认框收起期间 `inert`，Esc 关掉以后 500 ms 内仍在 DOM。
- 同一 id 的通知在退场途中重新出现，会作废这次退场。
- 托盘收着时来的卡不进场。
- Esc 被浮层吃掉后，主菜单不再跟着收起（这条是回归抓到后修的）。
- 工具栏收着时 Ctrl+T 照样能叫回来。

## 流畅度（远端 60 Hz，同一组交互，三轮合计）

同一份量帧用例（`frames/118-frame-measure.spec.ts.txt`）在 16497609 和本分支上各跑 `--repeat-each=3`。下表是不带 will-change 的那一组（与最终代码的样式一致）。四组对照都在 `frames/frames.md`。

| 场景 | 改前 帧数 | 改前 p50 / p95 / max (ms) | 改前 >25 ms | 改后 帧数 | 改后 p50 / p95 / max (ms) | 改后 >25 ms |
| --- | --- | --- | --- | --- | --- | --- |
| Ctrl+T 收起再叫出 | 330 | 16.7 / 16.8 / 16.8 | 0 | 330 | 16.7 / 16.7 / 16.8 | 0 |
| 确认框开、Esc 关 | 349 | 16.7 / 16.8 / 83.4 | 11 | 348 | 16.7 / 16.8 / 66.7 | 10 |
| 点唱机开关 | 339 | 16.7 / 16.8 / 50.1 | 6 | 337 | 16.7 / 16.8 / 33.4 | 6 |
| 主菜单展开、收回 | 389 | 16.7 / 33.3 / 233.4 | 20 | 370 | 16.7 / 33.3 / 250 | 21 |
| 通知进场三张、× 甩掉一张 | 497 | 16.7 / 16.8 / 66.7 | 3 | 491 | 16.7 / 16.8 / 50 | 6 |

- 主菜单的 150–280 ms 长帧改前就有，不是本票引入的。四组里的 max 是 233–267（改前）对 216–283（改后），同一个量级。
- 通知场景是唯一稳定变差的：多出来的每轮一个 33–50 ms 帧，都在点 × 的时刻（四组改后共 12 轮，每轮都在 1800–1833 ms 有一个；改前三组 9 轮在这一段一个都没有）。甩出那一帧要做三件事：把被甩的卡升成带旋转的合成层，给下面每张卡测位置，再起 150 ms 的补位轨。要压掉它，得在远端抓一次 trace 看是栅格化还是布局。本票没做，记在范围外。
- will-change 的对照：带上以后，确认框是 12–14，通知是 8–10；不带是 10 和 6。没有收益，已撤掉。

## 截图三轮（DPR 2，元件级）

1. 第一轮（三个视口）：版式、说明、浮层、确认框打开中与静止、通知进场中 / 静止 / 甩出中，以及 Initial 主菜单上没有工具栏。没有看出缺陷。
2. 第二轮（1280）：工具栏收起中、托盘收起中 / 展开中、点唱机收起中、确认框收起中。都处在动画中间态，层次正确，收起中的确认框半透明、缩小。
3. 第三轮（三个视口，与 16497609 前后对照）：1920×1080 下看出确认框按钮字比标题小一截。原因是按钮还是固定 1rem，没进 s1。照 `PopupDialogButton.cs:14-16` 改成高 50、字 18 进 s1，重截后比例正常。
   - 前后对照：工具栏分组与时钟、点唱机浮层从左上 288 宽变成右上 400 宽、确认框 360 → 500·s1、环 40 → 100·s1。
   - 卡片顶边下移 3·s1，是 `DragContainer` 的内边距。

## 回归（受影响的存量 spec 面）

所有回归都跑在远端，每张清单不超过 9 个 spec。日志和非通过清单在 `regression/`（`<轮>-gate.txt`、`<轮>-nonpassed.txt`）。

挑选办法：
- R1–R6 是改到的面：工具栏、点唱机、设置抽屉、确认框、通知、导入文案、主菜单、界面音效、i18n、a11y。
- U1–U5 是之后补的：静态扫出所有点工具栏按钮、却没进过 R 清单的 spec，共 38 个。

| 轮 | 提交 | 结果 | 红的原因与处置 |
|---|---|---|---|
| R1 | f1926d31 | 118 过 / 13 红 | 浮层改为常驻挂载以后，被浮层吃掉的 Esc 仍会收起主菜单，这是产品缺陷，e43a16d1 修。其余是存量 spec 没跟上 118 的官方行为：浮层收起时不再立刻卸载，卡片有离场动画。e43a16d1 改了这些用例 |
| R2 | f1926d31 | 94 过 / 18 红 | 导入完成文案要带「，点击查看」；主菜单冷启动时工具栏收着，要先叫出来；卡片滑入期间取位置会落空。31a68bce 修 |
| R3 | f1926d31 | 121 过 / 4 红 | 17e、41、50h 刷新后在 Initial 态点工具栏，等到超时。80074414 先叫出工具栏，复跑（fin-R3，80074414）125/125 |
| R4 | f1926d31 | 37 过 / 2 红 | 05b-menu-bootstrap-pick 要先叫出工具栏；46c 的比例度量改用同组间距。5f2a793e 修 |
| R5 | f1926d31 | 81/81 | — |
| R6 | 31a68bce | 58 过 / 5 红 | 本分支的产品缺陷：收起中的确认框还带着 `role="alertdialog"`，选歌页因此当它开着，Shift+Delete 打不开下一个框，焦点也不回搜索框；关框时焦点留在框里。52dd5309 修。另外按住用例在 PopIn 期间按下，按钮被缩放动画带出指针。52dd5309、04371c23 让这些用例先等 PopIn 走完。K1 见下 |
| fin-R6b | 80074414 | 62 过 / 1 红 | 42 的「按着移出…」：关框那一刻把按住进度清零，按满确认的进度条先跳回空再淡出，是产品上的视觉缺陷。04371c23 改成打开时清零 |
| fin-118x3 | 80074414 | 33 过 / 3 红 | 118 A-03 的透明度拟合三次都读到区间内 0 个采样。起点搜索放宽到卡顿长度后，125 ms 的 FadeIn 整段落进 283 ms 长帧的空档，误差为 0，被当成最优，是退化解。04371c23 让候选起点至少覆盖 2 个采样，复跑（fin2）36/36 |
| fin-U1 | 80074414 | 83 过 / 2 红 | 16d「按住 quickRetry 途中打开设置抽屉」：结算页的工具栏还在 PopIn，点设置会等它停稳，于是点击落到了重开之后。85633172 让它先等滑入走完。18b S6（taiko 鼓卷淡出帧）只走游玩画面，工具栏在游玩中不挂，与本票无关，归为时序抖动 |
| fin-U2 | 80074414 | 104 过 / 1 跳过 | 跳过的是 21b-2 的既有 skip |
| fin2-118x3 | 85633172 | 36/36 | — |
| fin2-U1 | 85633172 | 85/85 | 16d 修好；18b 复跑是绿的 |
| fin2-U3 | 85633172 | 175 过 / 1 红 / 4 跳过 | 39e catch 连击数的 HUD 淡入历时与 300 ms 差 72.8 ms，容差是 53.2。这条只走游玩画面，工具栏不挂。别的段的 10 份门禁日志里同一条也红过，其中包括基线（`c-play3-57-base`、`c-play3-suspect-base`），是存量偶发 |
| fin2-U4 | 85633172 | 37/37 | — |
| fin2-U5 | 85633172 | 7/7 | — |
| fin2-R6b | 85633172 | 60 过 / 3 红 | 44e S2、K1：设置抽屉或键位子面板还在滑入时就取了控件中心（同上面 K1 的诊断）。local-scores：按住确认时确认框的 PopIn 还没走完。<pruned> 让 44e 的悬停先等控件停稳；local-scores、16b-s4、35c、43o-d162 的按住先等 PopIn 停稳 |
| fin3-R7 | <pruned> | 67/67 | 44e、local-scores、16b-s4、35c、43o-d162、42、library-management、05b-confirm-dialog-stacking、49o 全绿 |
| mrg-118x3 | f702d0cd（并入 39a88cfe 后） | 36/36 | 本机同一提交 12/12（`after/local-118-after-merge.txt`） |
| mrg-M1 | f702d0cd | 173/173 | 32c、44e、42、05b-main-menu-overlay-gating、shell-toolbar-jukebox、16d、17e、41、50h |
| mrg-M2 | f702d0cd | 146/146 | 05b-confirm-dialog-stacking、library-management、local-scores、43l、43m-keyboard-traversal、32d、44a、46a、38f |

**K1（44e 改键）**：R6 在远端红过一次，本机在旧构建上红过两次；fin-R6b（远端）和本机 85633172 都是绿的。本机诊断（`regression/K1-local-debug.txt`）发现，取按键槽中心时子面板还在滑入：同一个槽 50 ms 内 x 从 293 变成 346，点击落在左边的动作名上，没有进入录入，随后的 `x` 打进了子面板的搜索框。这个用例原来就有这处时序竞争（只等子面板弹出音，不等滑入停稳），不是本票改出来的产品问题。本票改动让主线程更忙一点，竞争更容易输。修法是用例在取位置前等子面板的动画走完。本票没改这一处，因为它不是本票的回归；记在范围外。

## impeccable

改过的 .svelte 都跑了 `detect --json`：Toolbar、ToolbarClock、JukeboxPopover、NotificationTray、ConfirmDialog、App、MainMenu、SongSelect、ModPresetColumn。全部零发现，输出见 `impeccable-detect.txt`。只跑了静态模式，渲染态的 `--cdp` 没跑。

## check

`npm run check` 在并入集成分支 39a88cfe 之后的 f702d0cd 上跑，带 `set -o pipefail`，TEMP 指向 `.tmp/c-ux-shell-tmp`。退出码 0，9520 个用例全部通过，没有失败。末 20 行见 `check-tail.txt`。并入前在 85633172 上也跑过一次：退出码 0，9499 个用例全部通过。

并入时有一处冲突：`SongSelect.svelte` 的壳层浮层探针。123 改成只认没被 inert 的设置抽屉，本票改成只认 `data-open="true"` 的点唱机浮层。两条都保留了。

## 范围外发现（未改）

- 设置抽屉固定在 `top: var(--toolbar-height)`（`src/App.svelte:1793`，并入 123 之后的行号），不跟着工具栏的显隐走。官方抽屉的上边距跟着工具栏的位置（`OsuGame.cs:1720-1723`）。Ctrl+T 收起工具栏后，抽屉顶上会空出一条。
- 点唱机浮层缺进度条和播放列表开关（官方 `NowPlayingOverlay.cs:46`、`:52`、`:195`、`:205`）。本票只改了位置、尺寸和进出场。
- 选歌页用 DOM 里有没有 `[role="alertdialog"]` 来判断「确认框开着」（`src/screens/SongSelect.svelte:2598`、`:2991`、`:3249`、`:3881`）。本票让收起中的框撤掉 role 绕开了它。但只要别的浮层改成常驻挂载、或者加了别的 alertdialog，同样的问题会再出现。改成读状态（`deleteTarget`、`clearScoreTarget` 和 `blockingOverlays.ts`）更稳，但那几行属于选歌页段。
- 通知 × 甩出起步那一帧 33–50 ms（见「流畅度」），要抓 trace 才能归因。
- `tests/44e-ui-sounds-overlays.spec.ts:495-501`（K1）在键位子面板还在滑入时就取按键槽的中心，点击可能落在动作名上（`regression/K1-local-debug.txt`）。应该先等子面板的进场动画走完。
- 18b S6（`tests/18b-taiko-hit-effects.spec.ts:569`，「应读到淡出中的帧」）在 fin-U1 红过一次，fin2-U1 复跑是绿的。它只走游玩画面，与本票无关，是偶发的。
- 主菜单每次重新赋值 `menuState` 都会把同一个 stage 再报一次（`src/screens/menu/MainMenu.svelte:138-141`）。本票在 `App.svelte` 收到相同 stage 时直接返回，不作废排着的显隐。从源头去重更干净。
- 远端主菜单展开和刚进选歌页有 150–280 ms 的主线程长帧，改前同样有。
- 合并风险：本票改了 `src/screens/SongSelect.svelte`（删除谱面集的框改成常挂，壳层浮层探针）和 `src/screens/ModPresetColumn.svelte`（模组预设删除框改成常挂）。这两个文件属于别的段，并行合并时可能冲突。
- 部分成功、部分失败的导入完成文案仍按此前的裁定（R6 / D6），只在末尾加了「，点击查看」。

## 提交

先红 `<pruned>`，基于 16497609，只含用例，不在本分支上。本分支 `impl/c-ux-shell` 自集成分支 <pruned> 以来的提交（`git log --grep '^118'`）：

- 616552d6 实现：工具栏显隐与结构、点唱机浮层、确认框、通知卡与托盘的动画
- f1926d31 回 Initial 后工具栏不收的修复；存量 spec 跟上；采样与拟合
- 8b1c2e0b 删除谱面集、删除模组预设的确认框常挂
- 5f2a793e R4 跟进
- dbd005d1 并入集成分支
- e43a16d1 R1 跟进：浮层吃掉的 Esc 不再收主菜单
- f86c2aaf 确认框按钮 50 / 18 进 s1（同一提交加的 will-change 后来撤了）
- 31a68bce R2 跟进
- <pruned> A-11 用例改成在旧代码上能红
- 52dd5309 R6 跟进：收起中的确认框撤 role、焦点放掉；撤 will-change；拟合计入卡顿
- 80074414 R3 跟进
- 04371c23 按住进度改在打开时清零；拟合排除退化起点
- 85633172 16d 跟进；`revealToolbar` 在已显示时也等滑入走完
- <pruned> 其余按住用例等 PopIn；44e 悬停前等控件停稳
- f702d0cd 并入集成分支 39a88cfe（含 123 设置抽屉常驻），冲突见「check」
- 之后一个提交只含本报告与证据。

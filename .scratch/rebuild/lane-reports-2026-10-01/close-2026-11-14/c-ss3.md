# c-ss3 收尾批次段报告

分支 `impl/c-ss3`，基于集成分支 `3bcd8816`；交付前三次合入集成分支：`08766ff7`（合并提交 `9fe3df6c`，`SongSelect.svelte` 里只有 80 号票的 9 行和别的段的文件，无冲突，80 号票那几行没动）、`882b37bb`（合并提交 `00bce8d8`，c-menu 的 49x 等，对本段只带来 `SongSelect.svelte` 之外的 `app.css` / `icons.ts` / `tests/helpers/navigation.ts` 等，无冲突）、`25179fd4`（合并提交 `f35b90a8`，57 70 66 72 等，没碰 `SongSelect.svelte` 与本段 spec，无冲突）。七张票都做了，没有核实失败跳过的，没有停下来等裁定的。提交：

| 票 | 提交（先红 spec → 源码 → 修正） |
| --- | --- |
| 49m | spec `0395a756`、`219a4094`；源码 `<pruned>`；spec 修正 `c318ded8`、`dad91450`（合并 57 号票后通知卡不再被进游玩收走，见 49m 一节） |
| 49n | spec `9b1d1bcf`；源码 `<pruned>`；spec 修正 `a3e16923`（间歇红的原因，见「对照与回归」；诊断提交 `6873bf34`、`c884c364` 已在 `a3e16923` 里随诊断 spec 删掉） |
| 49o | spec `<pruned>`；源码 `<pruned>` |
| 49p | spec `02316170`；源码 `<pruned>` |
| 49q | spec `ef0b0c5a`；源码 `<pruned>`；spec 修正 `4d1a388b` |
| 49s | spec + 单测 `a33b0540`；源码 `28910c8d`；spec 修正 `a27912fd`；源码修正 `f83b3576` |
| 59 | spec `553e5923`；源码 `420d98f4`；修正 `<pruned>`；spec 修正 `657de8d6`、`98246689`、`28eda43c`（三次都是计时 / 事件时机类断言对机器负载敏感，见「对照与回归」） |

证据目录：`c-ss3/<票号>/`（远端红 / 绿原始输出），`c-ss3/49n-flake/`（49n 间歇红的五轮读数），`c-ss3/regression/`（check 末 20 行、impeccable、几处对照），`c-ss3/shots/r1..r3/`（截图）。

**终态读数**（源码与 spec 终态 `dad91450`，已含集成分支 `25179fd4`；之后只有报告 / 证据的提交。自 `a3e16923` 之后我只改了 59 和 49m 两份 spec，源码没动）：
- `npm run check` 退出 0，9355 / 9355（`dad91450`，`regression/final4-check-last20.txt`；更早：合并 `25179fd4` 后 `f35b90a8` 上 `final3-check`、`28eda43c` 上 9328 / 9328 `final2-check`、`a3e16923` 上 9328 / 9328 `final-check`、合并 `882b37bb` 后 `00bce8d8` 上 9328 / 9328 `merged2-check`，都在 `regression/*-last20.txt`）。
- 远端 6 槽门禁（终态）：邻近 6 份（43u 43o 43v 43m-c 43y 43s）`dad91450` 上 111 / 111（`regression/end-neigh-e3fc0b93.txt`）；本段 8 份 spec（49m 49n 49o 49p 49q 49s 59 49l）合并 `25179fd4` 之后第一遍 `f35b90a8` 上 28 / 29（`regression/end-own-82b62ac7.txt`，红的是 49m 的通知卡，见 49m 一节），其余 7 份 28 条全绿；49m 修后 `dad91450` 上重复 8 遍 64 / 64（`49m/fixed-remote-8x-e3fc0b93.txt`）；59 `28eda43c` 上重复 6 遍 24 / 24（`59/final-remote-6x-36ca06ff.txt`，之后源码与 59 spec 没再动）。
- 更早的终态参照：`a3e16923` 上本段 8 份 29 / 29（`regression/final-own-f2ca4edd.txt`）、邻近 111 / 111（`regression/final-neigh-f2ca4edd.txt`；43m-c E1 这次绿，是它自己的间歇红，见下）；49n 第一条再跑 8 遍 8 / 8（`49n-flake/5-fix-f2ca4edd-x8.txt`）。对 59-D 做了变异（图标 `color` 过渡 150 ms 改 300 ms，临时提交 `12910037`，已删分支）：59-D 红，信息是「Mods 退出（关闭态的声明）：footer-mods icon color 150 ms，期望 150，读到 300」（`59/mutation-red-59d.txt`）。
- 本机 `--gpu`（读数与远端不一致的两处如实写在下面，两边都报）：
  - 截图脚本三轮（`node tools/local/e2e.mjs c-ss3 42740 --gpu tests/c-ss3-shots.tmp.spec.ts`）8 / 9 / 9 全过（`shots/r*-run-last20.txt`）。
  - 合并 `882b37bb` 后本段 8 份 spec 一遍（`a3e16923`，29 条）：28 过 1 红（`regression/local-final-own-f2ca4edd.txt`），红的是 59-B 的「点关闭到回到关闭态读数 252.4 ms > 250 ms」（旧的逐帧采样断言，远端一直绿）。
  - 59 重复 4 遍（`98246689`，`regression/local-59x4-98246689.txt`）：16 条 14 过 2 红，红在同一遍：59-B 卡在 `tests/helpers/navigation.ts:81`（`gotoSongSelect` 里 `menu-button-play`「not visible」191 次直到 120 s 超时；页面快照 `regression/local-59B-main-menu-hang-error-context.md` 里主菜单已展开、`开始游玩` 按钮在无障碍树里、logo 是 active；这是进选歌页之前的主菜单入口，不在本段范围，见「范围外发现」），59-D 的过渡记录器一条都没读到。
  - 对应的修（`98246689`、`28eda43c`）之后**本机没能再跑**：本机浏览器锁前面排了 7 个槽，我取消了排队（没有占着锁、没有留进程）；这两处修的验证只有远端读数（59 重复 6 遍 24 / 24 + 变异红）。本机与远端在这两处的差别是机器负载下的时机，不是产品行为，见「对照与回归」。

## 49m 恢复刚打的难度只看它是否还在库里，不看筛选

**核实**：成立。`SongSelect.svelte` 的恢复 effect 只在 `sortedRows`（已过筛选）里找刚打的难度，找不到就 return 且不置 `restoredInitialSelection`，补位、导入完成定位都以它为前提；官方 `SongSelect.cs:588-657` 的有效性判据不看筛选，`Carousel.cs:414-418` 筛选完成后选中项可见时重新定位。
**做法**：恢复步骤改在未筛选的全库行里找，库读完就落定并置完成；被筛掉的选中记在 `songSelectCarousel.ts` 的 `rememberAbsentSelection`（brief 只写了「仍是有效选中」，这个函数是我加的，让筛选放开时按官方重新定位、而不是被当成丢了选中）。
**红**：brief 的示例 `played=false` 在这个夹具里读不到「刚打」的状态（`lastPlayedMap` 是异步写的，先红 spec `0395a756` 远端 4 / 4 过，不红，见 `49m/red-1-remote.txt`），换成同一条代码路径的星级范围（从主菜单再进 enter）：`219a4094` 远端 3 红 5 过（`49m/red-2-remote.txt`，红的是「全局选中」「手动选后清筛选不被改回」「点开导入通知」三条）。`played=false` 那组留作回归。
**后**：`49m/green-remote.txt`（9 份 spec 96 条，1 红是 43m-c E1，见下面「对照」）。
**合并 57 号票（`25179fd4`）之后读到的 spec 问题（只改 spec，产品没动）**：合并后远端 49m 重复 6 遍（`f35b90a8`，`49m/prefix-remote-6x-82b62ac7.txt`）7 红：「回来之后点开导入完成通知」6 遍全红，49m-B「筛选结果只剩一个集合」1 遍红。原因同源：57 号票之后进游玩不再收走通知卡、只有进判定才收（推断依据：合并进来的 `tests/38h-import-progress.spec.ts` 里 57 的注释「进判定的这一刻闸关上、卡片被收走」与 `localPlayingState.ts` 的改动，我没有逐行核 57 的实现；本段 spec 不依赖它的细节），首次导入留下的「导入完成」卡一直挂着——数「导入完成」卡时 `toHaveCount(1)` 立刻被这张旧卡满足、随后这一次导入的完成卡又出现，读到两张（strict mode violation）或点到旧卡（选中没变）；右上角的卡片还拦住了按在上界端点上的鼠标（上界读到 10.1，端点没动）。修：导入前 / 拖端点前 `dismissNotifications` 并等卡片数回 0（`c318ded8`、`dad91450`）。修后远端 49m 重复 6 遍 48 / 48（`49m/fixed-remote-6x-10da5e07.txt`），端点那处再加后重复 8 遍 64 / 64（`49m/fixed-remote-8x-e3fc0b93.txt`）。合并 `882b37bb` 时本段 29 / 29，到 `25179fd4` 才出现，所以是 57 号票的有意行为改变暴露了 spec 对旧行为的隐含依赖，不是 57 号票的问题。

## 49n 分组标题右键菜单；色块条悬停的眼睛

**核实**：成立（官方 `PanelGroup.cs:164-175`、`PanelBeatmapSet.SpreadDisplay.cs:69-92,225-237,259-266`）。
**做法**：分组标题 `oncontextmenu` + `data-has-context-menu`，菜单只有一项（展开时「收起」、收起时「展开」，Highlighted，点它 = 点标题）；`PANEL_MENU_LABELS.collapse` 四语；`icons.ts` 加 `eye` 字形（Font Awesome Free 5.15.4 free-solid，逐字取自包内，`icons.test.mts` 核对）；色块条后面 5 单位处 12 单位的眼睛，可点且悬停时 200 ms OutQuint 淡入，点击时先淡出，`display allow-discrete` + `@starting-style` 做出入场。
**我加的两处**：① 菜单条目在打开那一刻快照（`panelMenuItems`，`$state.raw`），三种菜单都走这条；不快照的话点「展开」之后菜单在淡出期间换成「收起」；② 单独成行的难度面板上的色块条（`standalone-spread-eye`）也画眼睛，官方它们是同一个 `SpreadDisplay`。
**红**：`49n/red-remote.txt`（2 红：菜单、眼睛）。**后**：`49n/green-remote-49n-49o.txt`（49n / 49o 与邻近共 9 份 spec 160 条，1 红是 43j OPTIONS-U 的一次 0.09 px 偶发，见「对照与回归」）。第一条用例后来在远端间歇红，原因在 spec 的写法，已修，见「对照与回归」。

## 49o Options 弹层「清空本地成绩」与面板右键菜单清同一批成绩

**核实**：成立。官方 Options 弹层的条目就是面板菜单的同一个列表（`FooterButtonOptions.Popover.cs:71` → `GetForwardActions`，`SoloSongSelect.cs:88` → `BeatmapClearScoresDialog`，`ScoreManager.cs:183-190` 删该谱面全部成绩），与排行榜的 Selected Mods 过滤无关；本仓 Options 的入口原先按过滤后的排行榜分区求目标，开着 Selected Mods 时只清与当前 mod 组合相同的几条。
**做法**：`requestClearSelectedScores` 改成对全局选中的难度调 `requestClearScores`（面板菜单那一条的同一个求法），再收起弹层。
**红**：`49o/red-remote.txt`（1 红：Selected Mods 打开时少清了；另两条本来就绿，留作回归）。**后**：与 49n 同一轮，`49n/green-remote-49n-49o.txt`，终态 `regression/final-own-f2ca4edd.txt`。

## 49p 集合面板里不再嵌套可交互的色块条按钮

**核实**：成立：展开的集合面板（`role="button"`）里嵌着 `<button class="ss-spread">`，axe `nested-interactive`。
**做法**：色块条改成 `<span aria-hidden>`（鼠标路径：悬停、点击进「仅看这一集」，点击 `stopPropagation`）；键盘 / 读屏入口是面板后面紧跟的同名按钮 `set-spread-key`（1×1 px、`clip-path: inset(50%)`、`margin-top: -1px`，不占版面），聚焦时给色块条画焦点环（`.ss-set:has(+ .ss-spread-key:focus-visible) .ss-spread`）。
**红**：`49p/red-remote.txt`（2 红：DOM 嵌套、键盘）。**后**：`49p/green-remote-49p-49q.txt`。**同步改的存量 spec**：43o N1 / N5b、43v 进出该集合那条（色块条现在是 span，入口是 `set-spread-key`）。
**取舍**：没有照「把整条色块条做成 `<button>` 与面板并排」的写法，因为面板是整块可点的 `role="button"`，并排需要改面板的布局与动效；这个做法布局零变化。单独成行的难度面板上的色块条还是 `<button>`（它的外层不是按钮，没有嵌套，不在本票范围）。

## 49q 选歌页内容区左侧渐变压暗层

**核实**：成立：`git grep` 无对应；官方 `SongSelect.cs:182-202`（`mainContent` 最底下一块 `Box`，宽 0.6，黑 0.3 → 0），`:976-978` 按住揭示时整个 `mainContent` 淡出。
**做法**：`.ss-body` 里第一个子元素 `.ss-left-dim`（`aria-hidden`、`pointer-events: none`、宽 60%、`linear-gradient(to right, rgb(0 0 0 / .3), rgb(0 0 0 / 0))`、`z-index: -1`），在背景之上、两列之下，随 `.ss-body` 的揭示变量一起淡出。
**与官方不同的一点**：官方 `mainContent` 的上沿是屏幕顶，本仓的内容区在工具栏之下（brief 写「内容区，不含页脚」），所以压暗层从工具栏下沿起；工具栏那条条本身是不透明的底，看不出差别。
**红**：`49q/red-remote.txt`（4 红）。**后**：`49q/green-remote-49p-49q.txt` 里只有 spec 本身的一个写法问题（滚轮之后中列空轨道的点被弧形轮播面板占了，43q 同款断言本来就在交互之前读），`4d1a388b` 把两条落点断言挪到滚轮之前，之后过（`49s/green-remote-49q-49s-fix1.txt` 里 49q 全过）。

## 49s 星级范围滑块双击端点复位

**核实**：成立：官方 `ShearedSliderBar.cs:102-112`、`ShearedNub.cs:216-221`（端点双击 `Current.SetDefault()`），默认值 `OsuConfigManager.cs:49-50`（0 / 10.1）；另一端经 `ShearedRangeSlider.cs:167-168` 的联动保持。
**做法**：`songSelectStarRange.ts` 加 `resetBound`（纯函数，单测）；`StarRangeSlider.svelte` 轨道上 `ondblclick`：禁用 / 非左键不响应；落点归哪个端点沿用按下时的规则；只在指针落在那个端点的**此刻画出来的**矩形里才复位；走和拖动、键盘同一条 `onchange`，不响刻度音。
**红**：`49s/red-remote.txt`：2 红 1 过，红的是复位用例和禁用用例（禁用用例原先卡在右键集合面板上超时：星级区间筛过之后列表里没有匹配，集合面板不挂载，`a27912fd` 改走页脚「选项 → 删除整份谱面集」）。
**我在远端读到才改的一处**：第一版按「值」算端点位置判断命中，在轨道空处双击时，第一下点按把端点的值立刻跳到指针处，第二下于是被判成双击在端点上，把它复位（官方端点是 drawable 自己收的双击，命中用的是它此刻画出来的位置，端点要 250 ms 才滑到指针下）。`f83b3576` 改读端点元素的屏幕矩形；`49s/green-remote-49q-49s-fix1.txt` 里这条红就是它。
**后**：`f83b3576` 之后的第一轮是合并 `08766ff7` 后的 `regression/final-own-6988b363.txt`（49s 全过，该轮红的只有 49n 第一条与 59-B 悬停，前者见「对照与回归」、后者已由 `<pruned>` 修）；终态 `regression/final-own-f2ca4edd.txt` 29 / 29 全绿。

## 59 页脚三个按钮各自的强调色，以及打开态的配色反转；zh「Selected Mods」补译

**核实**：成立，并补一点：票面说「发光与底色都取同一个 `--accent`」不准确，底色是 surface 令牌，共用 `--accent` 的是图标、底条和（49l 之前的）发光层；官方 `ScreenFooterButton.cs:235-256`（打开态底色 = 强调色，文字 / 图标 / 底条 = `Background6`，悬停 `Lighten(0.2)`，150 ms OutQuint）、`FooterButtonOptions.Popover.cs:98-102`（Options 弹层同样进入打开态）。
**做法**：每个按钮各设 `--ss-footer-accent`（Mods `hsl(86 68% 64%)`、Random `hsl(204 78% 66%)`、Options `hsl(var(--accent-h) 70% 66%)`），图标 / 底条 / 发光层读它；页脚多一个 `--ss-footer-deepest` 角色（默认 `--surface-2`，`.is-overlay-hue` 下 `hsl(140 10% 10%)` = 官方 `Background6` 的 (s 0.1, l 0.1)）；`aria-expanded="true"` 时按钮底色 = 强调色，文字 / 图标 / 底条 = deepest，悬停 = `rgb(from 强调色 min(255, r*1.2) …)`（放 `@supports`），按钮 `color`、图标 `color`、`::after` 底色各自 150 ms OutQuint；去掉页脚级的 `--ss-footer-glow-colour`（43u spec 读发光色的地方改读 Mods 按钮 `::before`）。zh 的 `songSelect.wedge.selected_mods` 译成「已选 Mods」（ja「選択中の Mods」、ko「선택한 Mods」同写法），加单测。
**与 brief 推荐值不同的一处**：Options 的强调色明度取 66%，不是全站 `--accent` 的 62%：打开态里文字落在这个底色上，62% 对页脚最深的背景色只有 4.2:1，达不到验收的 4.5:1，66% 是 5.0:1（Mods 11.8、Random 8.0）；色相仍跟 `--accent-h`，三个都不等于官方 Lime1 / Blue1 / Purple1。
**红**：`59/red-remote.txt`：5 红（59 的四条 + 49l 新增的「三个发光层两两不同」），原因都是预期的：三个底条同一个颜色、打开态底色不是强调色、没有 `color` 过渡。
**后**：`59/green-remote-footer.txt`（59 + 43u + 43j + 43h + 43d + 49h + 49l + 49s，114 条，1 红是下面读到的悬停通道超出 255）；`59/green-remote-neighbours.txt`（46f 46d2b 43n 43f 43j-logo 22m 43c 43i 49m，76 / 76）。
**我在远端读到才改的一处**：悬停的 `calc(r * 1.2)` 在计算值里不夹回 255（读到绿通道 271.2，靠绘制时才被夹），改成显式 `min(255, r * 1.2)`（`<pruned>`），之后 59 + 49l 各跑 3 遍 15 / 15（`59/fix-remote-3x.txt`）。
**交付前读到的 spec 时机问题（只改 spec，产品没动）**：59-B / 59-C 原来逐帧采样「点关闭到回到关闭态读数 ≤ 250 ms」、59-D 原来用 `transitionrun` + `getAnimations()` 读正在跑的过渡参数——这两种读法都把机器负载（帧间隔、主线程停顿）算进去，换到负载高的槽 / 本机（RDP + 核显）就间歇红：本机 252.4 ms、远端槽 2 的 241 ms、59-D 读到 NaN / 空记录。现在 59-B / 59-C 改成检查先后次序（`aria-expanded` 翻成非 true 的那一刻浮层还挂着，出场结束后四个颜色读数回到关闭态），59-D 改读计算出的 `transition` 声明（关闭态读「退出」的、打开态读「进入」的）。远端 59 重复 6 遍 24 / 24，对 59-D 的变异红（见上面「终态读数」）。

## 截图（三轮；每轮的 PNG 都是用读图模型亲眼看过的）

文件在 `c-ss3/shots/r1..r3/`（只留小图与每轮的几张整屏图，其余整屏图体积大，没入库）。脚本是 `tests/c-ss3-shots.tmp.spec.ts`（临时，被 `*.tmp.spec.ts` 忽略，不入库），夹具借 43m / 43q / 34d 的合成谱面，背景图是脚本生成的纯色四象限。

| 轮 | 视口 | 看了什么 / 看出什么 |
| --- | --- | --- |
| r1 | 1280×720（合并前的构建） | 49n 分组标题菜单（展开 / 收起两种）与眼睛；49p 色块条静息 / 悬停 / 键盘焦点；49q 白、彩色、暗三种背景；49s 拖到 3.0 / 6.0、双击下端点、双击上端点；59 页脚全部关闭 / Mods 打开 / Options 打开 / 两种打开态下悬停。**没有要改的**：59 的 Mods 黄绿底上深色字、Options 紫底上深色字都读得清，悬停提亮；49q 白背景左缘最暗、到 60% 处与背景同亮；49p 的焦点环套住整条色块条。 |
| r2 | 1024×768（合并后的构建） | 同一批，另加 49q 按住揭示（压暗层随内容区一起淡没）。**没有要改的**：窄视口下页脚三个按钮间距不变，Options 弹层打开时按钮反转与弹层不打架。 |
| r3 | 1920×1080（合并后的构建，只差 <pruned> 那一行悬停颜色的写法，绘制结果一样） | 同一批。**没有要改的**。 |

观察（不改）：49q 白背景（r1 / r3）下详情区的「排行榜」页签是浅灰字落在浅灰底上，压暗之后对比仍低——brief 明写页签与空态不另加垫底（官方 `BeatmapLeaderboardWedge.cs:181-186` 就是这样），所以不改；这条与 73 号票（选中与键盘光标层的对比度）是相邻的。

## impeccable

`src/screens/SongSelect.svelte`、`StarRangeSlider.svelte` 的 `detect --json`（静态模式）：`[]`（`regression/49n-impeccable.json`、`regression/49p-59-impeccable.json`；终态 `28eda43c` 上再跑一遍也是 `[]`，`regression/final-impeccable.json`）。静态模式只覆盖一部分规则，零发现不等于通过了无障碍检查；对比度另由 59 的 spec 直接读计算颜色断言。

## 对照与回归

**43m-c E1（「按住 ← 走 30 步……」）是它自己的间歇红，与本段无关**：基线 `3bcd8816` 重复 3 遍 2 红 1 过（`regression/e1-baseline-df52920f.txt`），本段 `28910c8d` 3 遍 3 红（`regression/e1-head-98e39d4e.txt`；读到的数在红的两边都在抖：基线 LAF 96 / 50，本段 70 / 119，都不是稳定的差）；合并后的 `9fe3df6c`、`a3e16923` 两轮邻近门禁里它都绿（`regression/final-neigh-*.txt`）。本段没碰按住 ← 的任何路径（`selectRow` / 点唱机 / 防抖），所以没追。

**43j OPTIONS-U @1920×1080 的 0.09 px**：`49n/green-remote-49n-49o.txt` 里那一条红的一次性读数。对照：基线 `3bcd8816` 4 / 4 过（`regression/43j-options-u-baseline-df52920f.txt`），本段 `4d1a388b` 4 / 4 过（`regression/43j-options-u-head-814c782d.txt`），之后各轮 43j 都绿（`59/green-remote-footer.txt`）。

**49n 第一条（右键折叠的 B 组标题）远端间歇红，查到是 spec 的写法，不是产品也不是合并**（`49n-flake/`）：
- 现象：合并前 `<pruned>` 重复 4 遍 2 红（`1-…`）、合并后 `<pruned>` 4 遍 2 红（`2-…`）；红在点 `context-menu-item-expand` 时「菜单被别的元素拦住 / 菜单脱离」。起初我怀疑过是 `08766ff7` 的合并，被 `1-…`（合并前就红）否定。
- 诊断 spec（临时，已删）把窗口上的 scroll / wheel / blur / pointerdown / pointerup / contextmenu 记下来：`pointerup` 后 1 ms 内紧跟两次 `scroll div[beatmap-sets]`，随即菜单的窗口 `scroll` 关闭条件把它关掉（`ContextMenu.svelte`，官方右键菜单同样随滚动收起，43r 的规则）。不右键时列表静置 2.5 s 不滚。
- 原因：`c884c364` 的诊断多记了右键前标题的位置——`fits=false`，1280×720 下 A 组展开后 B 组标题在 y≈925、列表可视区只到 y≈671。`clickAtRest` 对「目标不完整落在可视区」回落到 Playwright 自己的 `click`，它先「滚动到可见」再按右键，滚动事件在下一帧才派发，落在 `pointerup` 之后，把刚弹出的菜单当成「在滚」关掉。真实用户是先滚过去再右键，产品行为没有问题。
- 修：`a3e16923` 在 spec 里加 `rightClickGroupHeader`（先 `scrollIntoViewIfNeeded`，再由 `clickAtRest` 等列表静止、用真实鼠标点），不动共用 helper。修后 8 遍 8 / 8（`49n-flake/5-…`），终态 29 / 29。诊断两遍的读数：`3-…`（`6873bf34`）7 红 1 过、`4-…`（`c884c364`）6 红 10 过，红的全是第一条。

**59 的计时类断言三次修正（本机与远端读数不一致的来源）**：
- 本机合并后跑一遍，59-B「点关闭到第一个回到关闭态读数的帧」252.4 ms，超过 ≤ 250 ms（`regression/local-final-own-f2ca4edd.txt`），远端先前 15 / 15 一直绿。`657de8d6` 改成「最后一个仍没回到的帧 ≤ 200 ms」，远端再跑（`657de8d6`，`59/final-remote-3x-a00c5271.txt`）反而 10 过 2 红：槽 2 一遍里 59-C 最后一个没回到的帧在 212 ms（第一个回到的在 241 ms），59-D 的 Mods 进入读到 background-color 的参数是 NaN。结论：墙钟采样与事件时机对机器负载敏感，换采样口径只是换了个阈值。
- `98246689` 改成先后次序（59-B / 59-C）并让 59-D 的记录器跳过找不到的过渡：远端 24 / 24（`59/final-remote-6x-98246689.txt`），但本机同一份重复 4 遍 14 / 16（59-D 一遍记录器空读、59-B 一遍卡在主菜单入口，见上面「终态读数」）。
- `28eda43c` 59-D 改读计算出的 `transition` 声明（不依赖运行中的过渡，与时机无关）：远端 24 / 24（`59/final-remote-6x-36ca06ff.txt`），变异红（`59/mutation-red-59d.txt`）。本机没能再验（锁排队 7 个槽）。
- 这三次的共同原因：我当初把「150 ms 过渡 / ≤ 200 ms 回到」写成了读运行时间的断言。读声明 + 读次序是这类契约该有的读法。

**49q / 49s spec 修正史**（都是 spec 或 49s 的命中判定在远端读到才改，不是先红 spec 本身错）：49q 的落点断言在滚轮 / 右键之后读到被弧形面板占住的点，挪到交互之前（`4d1a388b`，与 43q 同款断言的读法一致）；49s 禁用用例卡在右键集合面板上（`a27912fd` 改走 Options → 删除整份谱面集）、命中判定从「按值」改「按画出来的端点矩形」（`f83b3576`）。

**49m 的 `played=false` 先红不红**：见上面 49m 一节。

**同步改的存量 spec 都过**：43o（N1 / N5b）、43v、43u、49l 在 `final-neigh-f2ca4edd.txt` / `final-own-f2ca4edd.txt` 里全绿。

**c-menu 的 49x 变更（`882b37bb`）对本段 spec 的影响**：核过，本段新写 / 改的 spec 里没有直接用 `menu-logo` / `menu-button-play` / `data-stage`；49m 的 `leaveAndEnter` 走 `jukeboxFlow.goToMenu` + `enterSongSelectFromMenu`，后者已经改成 `navigation.playFromMainMenu`（按 `data-stage` 决定要不要点 logo），不必再改。50i 的判定色明度调整不涉及本段读数。

## 受影响的 spec 面

- 新增：`49m-restore-filtered-played`、`49n-group-header-menu-and-spread-eye`、`49o-clear-scores-scope`、`49p-set-panel-nested-button`、`49q-songselect-left-dim`、`49s-star-range-double-click-reset`、`59-footer-button-accent-open-state`。
- 改动的存量 spec：`43o`（N1 色块条是 span、面板里没有 button、恰好一个 `set-spread-key`；N5b 探针跳过 `set-spread-key`）、`43v`（进出「仅看这一集」那条）、`43u`（读发光色改读 Mods 按钮 `::before`）、`49l`（补「三个发光层两两不同」）。
- 新增 / 改动的单测：`songSelectCarousel`（`rememberAbsentSelection`）、`songSelectPanelMenu`（`groupPanelMenuEntries`）、`songSelectStarRange`（`resetBound`）、`songSelect.i18n33b`（collapse 四语、zh 的 Selected Mods）、`icons`（eye 字形）、`designTokenUsage`（`--ss-footer-deepest`）。

## 范围外发现（没改，各一行）

- **49q 之后白背景下详情区非活动「排行榜」页签对比度仍低**（浅灰字落在浅灰底）：brief 明写页签与空态不另加垫底（官方 `BeatmapLeaderboardWedge.cs:181-186`），所以不改；与 73 号票（选中与键盘光标层的对比度）相邻，留给那张票看。
- **`tests/helpers/songSelect43v.ts:67-76` 的 `clickAtRest` 在目标不完整落在列表可视区时回落到 Playwright 自己的 `click`**：对右键是个坑——Playwright 先滚动再按键，滚动事件在 `pointerup` 之后才派发，把刚弹出的右键菜单当成「列表在滚」关掉（`ContextMenu.svelte` 对窗口 `scroll` 的关闭条件）。我只在 49n 的 spec 里绕开（先 `scrollIntoViewIfNeeded` 再点），没动共用 helper；别的右键菜单用例若在小视口 / 长列表里出现间歇红，先看这个。
- **主菜单入口偶发卡住（本机一次，未复现）**：`tests/helpers/navigation.ts:81`（`gotoSongSelect` 里点完 logo 再点 `menu-button-play`）在本机 59 重复 4 遍的第 3 遍里 `menu-button-play`「not visible」191 次直到超时（`regression/local-59B-main-menu-hang-error-context.md`：页面快照主菜单已展开、`开始游玩` 在无障碍树里、logo 是 active、工具栏「通知」是 expanded）。远端 6 槽的各轮（每条用例都走同一入口）没出现过，本机其它轮次（合并后一遍 29 条、截图三轮 26 条）也没出现过。入口在 c-menu 的 49w / 49x 刚改过的主菜单状态机里（`src/screens/menu/MainMenu.svelte`），我没碰；这条与集成分支上刚开的 96 号票（`.scratch/rebuild/issues/96-47r-and-gotosongselect-flakes.md` 第 2 项，c-play3 本机 ×10 里也卡死在同一行，远端 20 / 20）是同一个现象，我这边多一份旁证；原因我没查（没有证据，不猜），归 96 号票。
- **无**其它：没有碰到会影响结果的官方偏离或产品 bug。`Dropdown.svelte`、`app.css` 没改（59 的页脚规则全在 `SongSelect.svelte` 的组件样式里，不需要进 `app.css`）。

## 过程中的两处意外（据实写）

- 中途误起过一个名为 `noop` 的子 agent（没有给它布置任务，也没用它的任何输出；工单要求汇报，所以记在这里）。我这个段的所有改动都是我自己提交的，提交范围见下面「受影响的 spec 面」，`git log --first-parent --no-merges` 里没有别人的文件。
- 范围说明：我提交里碰过的文件除工单列的之外，只有 `src/designTokenUsage.test.mts`（59 新增的 `--ss-footer-deepest` 自定义属性要在令牌使用登记里登记，否则 check 红）。`src/app.css` 与 `src/shell/Dropdown.svelte` 没碰过。
- 合并后有一次远端 49n 第一条用例间歇红，我先后怀疑过合并、产品里某处滚动，花了 4 轮诊断才查清是 spec 的写法（见「对照与回归」），产品行为没动。

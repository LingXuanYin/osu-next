# 05f：主菜单按钮的底色与 logo 的阴影照官方（追加票）

**Status:** done

**阻塞**：~~05d~~（同改 `MainMenuButton.svelte`；✅ 2026-10-21 已关。05d 只改了 `.mm-button.is-expanded` 的过渡与标签的延迟，底色规则没动，现在在 `MainMenuButton.svelte:99-107`）。与 05e 同改 `MenuLogo.svelte`，两张票谁先开工，另一张等它入库。**性质**：观感 parity。**起因**：46 号票 B 段渲染态扫描的两条真阳性（`ai-color-palette`、`dark-glow`，[报告](../lane-reports-2026-10-01/46-impeccable/B-seg2-report.md)），DEBTS **D237**。

## 现象

- **本仓**：
  - 「开始游玩」按钮的底色是竖向三段渐变加带色投影（`src/screens/menu/MainMenuButton.svelte:95-98`：`linear-gradient(180deg, hsl(var(--accent-h) 78% 72%), var(--accent) 45%, var(--accent-strong))`，`0 8px 24px hsl(var(--accent-h) 70% 50% / 0.28)`）；「设置」按钮同样是 `--surface-5 → --surface-2` 的竖向渐变（`:99-100`）。
  - 主菜单 logo 外圈是两层零偏移的强调色外发光（`src/screens/menu/MenuLogo.svelte:176-179`：`0 0 40px … / 0.35`、`0 0 90px … / 0.22`，按直径等比）。它上方的注释自己写明官方没有对应的 box-shadow，只是拿贴图自带的阴影作类比。
- **官方**（leader 回源核过，`pinned-b11b274d`）：
  - `MainMenuButton.cs:104-110`：背景容器只有一层 `EdgeEffectType.Shadow`，黑色 0.2，`Roundness = 5`，`Radius = 8`；
  - `MainMenuButton.cs:167-176` `CreateBackground`：底色是一块纯色 `Box`（`Colour = accentColour`），没有渐变；
  - `MainMenuButton.cs:121-129`：悬停层是加法混合的白色 `Box`，平时 `Alpha = 0`；
  - 各按钮的 `accentColour`：设置 `Color4(85, 85, 85)`（`ButtonSystem.cs:112`），开始 `Color4(102, 68, 204)`（`:178`）；
  - `OsuLogo.cs:39-41`：logo 的阴影烘在贴图里（「The osu! logo sprite has a shadow included in its texture」）。那是暗色阴影，不是彩色外发光。

## 要做的

1. 两个按钮的底色改成纯色：开始游玩用 `--accent`（色相是本项目原创的，SPEC §0）；设置用中性灰，现有令牌里取最接近 `#555555` 的一档，没有就照官方值新增一个令牌（`osu.Game/*.cs` 里的 hex 可抄，灰色不受 SPEC §0 蓝系条款约束），两份令牌文件同步。
2. 投影改成官方的黑色 0.2、半径 8、圆角 5；悬停照官方用白色加法层淡入，时长与缓动开工时从 `MainMenuButton.cs` 的悬停处理读出来，写进注释。
3. logo 的彩色外发光改成暗色阴影：几何沿用现有的按直径等比（`--menu-logo-glow-scale`），颜色改成黑色。官方的阴影在贴图里、我们拿不到数值，透明度由实现方在视觉循环里定，注释写明「贴图阴影的类比，无官方数值」。
4. 不改：工具栏点唱机按钮的节拍光晕（`src/shell/Toolbar.svelte:518-520`）。它实现的是 spec 故事 421（装饰元素按真实节拍脉动），减少动效时关闭；46 号票把它判为「不是问题」。

## 验收

1. 规则表逐条带官方 `file:line`。
2. 端到端：两个按钮的 `background-image` 为 `none`、`box-shadow` 为黑色 0.2；logo 的 `box-shadow` 不含彩色分量（R = G = B）；再用渲染像素在 logo 外圈取样，色相不随 `--accent-h` 改变。每条一根拔线，必须红。
3. 视觉循环最少三轮（主菜单初始、展开、悬停在开始游玩上），1280×720 与 1920×1080，预测先落盘。
4. 回归：`tests/05b-*`、`tests/05d-*`（05d 入库后）逐文件记通过数；`npm run check` 退出 0。
5. Impeccable 检测器（交付规则第 3 条）：用 46 号票 B 段的渲染态注入跑法，主菜单两屏的 `ai-color-palette` 与 `dark-glow` 清零（工具栏点唱机那一条除外，理由见上）。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/05f`（分支 `lane/05f`），起点是带这份 brief 的集成分支提交 `8eae408`，[brief](../lane-reports-2026-10-01/05f-evidence/seg1-brief.md)。第二阶段开浏览器：跑新 spec、端到端拔线、渲染态检测器、视觉循环、回归。
- 档位 haiku max（所有者 2026-10-19：派出去的活先用最便宜的档，审查不过再升档）。
- 本票先开工，05e（同改 `MenuLogo.svelte`）等它入库。
- 「现象」里的行号已经挪了：两个按钮的底色现在在 `MainMenuButton.svelte` 的 `.mm-button[data-role=…] .mm-button-fill`（2026-10-28 在 `:110-118`）。
- leader 回源补核（`pinned-b11b274d`）：
  - 按下时，官方让白色悬停层淡到 0.1，松开回 0，各 1000 ms OutQuint（`MainMenuButton.cs:252-261`）；点击时悬停层直接到 0.9，再 800 ms OutExpo 淡出（`:291-293`）。本仓按下是 `filter: brightness(0.92)`（变暗），方向相反，一并照官方改。
  - logo 另有一层拍上的彩色泛光（`MenuLogo.svelte` 的 `.menu-logo-pulse` 带 `kiai` 类时）。票面没提它；第一阶段先读官方 `OsuLogo.cs` 在拍点与 kiai 时做什么，报给 leader 再定。

## 第一阶段中途裁定（2026-10-28，leader）

实现方回源查出：官方悬停不碰白色层（`osu.Game/Screens/Menu/MainMenuButton.cs:218-232`）。leader 复核属实，票面「要做的」2 里「悬停照官方用白色加法层淡入」是写错了，作废。裁定原文发给了实现方，这里是同一份。

1. **白色加法层只用在三处**：
   - 按下：淡到 0.1，1000 ms OutQuint（`:252-256`）；
   - 松开：淡回 0，1000 ms OutQuint（`:258-262`）；
   - 触发：直接到 0.9，再 800 ms OutExpo 淡出（`trigger()`，`:284-294`）。
   - 我方悬停的 `brightness(1.12)`、按下的 `brightness(0.92)` 都去掉。
2. **范围追加：悬停照官方**（本仓三样都没有，同一个组件、同一个文件，并进本票）：
   - 只在展开态响应（`:220`）。
   - 背景横向拉到 1.5 倍宽，500 ms OutElastic（`:229`）；离开时回原宽，同样 500 ms OutElastic（`:241-242`）。OutElastic 复用 `src/storyboard/easing.ts:121-122`，它已逐字对应框架 `DefaultEasingFunction.cs:126-127`。
   - 文字与图标那层的透明度随背景宽度变：`clamp((宽 / 原宽 − 0.5) / 0.3, 0, 1)`（`:301-305`）。
   - 图标随拍点弹跳（`OnNewBeat`，`:197-216`）：
     - 前半拍上移 10、放大到 1.2，后半拍回落、压到 (1.2, 1.08)；
     - 每拍左右摆 ±8°，方向交替；
     - 刚进入悬停的第一下按 `TimeUntilNextBeat` 算（`:222-226`）；
     - 离开时复原（`:236-239`）。
     - 拍点用 `src/shell/beatSync.ts`。
   - 减少动效时不弹跳、不摆，宽度直接到位。
   - **按钮行以 logo 占位为原点排**：官方 `ButtonArea` 的 `Flow` 是 `FlowContainerWithOrigin`，`CentreTarget` 定原点（`osu.Game/Screens/Menu/FlowContainerWithOrigin.cs`）。按钮变宽时只朝远离 logo 的方向长，logo 占位不动。
     - 本仓 `MainMenu.svelte` 的 `.mm-row` 是整行居中，按钮一变宽 logo 占位就会偏，所以放开它的 `.mm-row`、`.mm-logo-facade` 两条样式。
     - 不悬停时，按钮位置与现在逐像素相同。
3. **键盘触发也要闪**：官方 `trigger()` 在点击（`:264-268`）和按热键（`:270-282`）时都会调用。我方热键走 `MainMenu.svelte` 的 `handleStageKeydown` → `handleActivatePlay` / `handleActivateSettings`，不经过按钮的 `onclick`，所以放开 `MainMenu.svelte` 里把「触发」传给按钮的那几行。
4. **悬停音与点击音不在本票**（`:228`、`:248-249`、`:286-287`）：本仓还没有界面音效，登记 D307 → 44。
5. **端到端补用例**，每条写拔线：
   - 悬停时按钮宽度在两三个时刻等于官方公式，logo 占位不动；
   - 按下、触发时白色层的不透明度；
   - 键盘触发也闪。
6. **文件归属**：`MainMenu.svelte` 只限第 2、3 条那几处。脚本区里 32c 改过的两处（`overlayGate` 的 import、`handleStageKeydown` 开头那一行门）不碰，合并时冲突面小。

## 第一阶段审查（2026-10-28，leader）

实现方报告：[seg1-report.md](../lane-reports-2026-10-01/05f-evidence/seg1-report.md)，证据 [seg1/](../lane-reports-2026-10-01/05f-evidence/seg1/)。代码提交在 `lane/05f`（`c3dce0c`）。检查链退出 0（单测 4150 全过），新 spec 只过类型检查，没有跑。规则表与改动清单接受；下面的裁定进修复轮 1，不开浏览器，[brief](../lane-reports-2026-10-01/05f-evidence/fix1-brief.md)。

leader 回源核过（`pinned-b11b274d`、`pinned-framework-2026.629.0`）：

- **投影画在遮罩外，填充本身是直角**：官方按钮背景是开了遮罩的斜切容器，投影是这个容器的 edge effect。阴影矩形 = 遮罩矩形向外扩 `Radius`（8）；圆角 = 容器圆角 0 + `Radius` + `Roundness` = 13；透明度在这 8 px 里衰减（框架 `osu.Framework/Graphics/Containers/CompositeDrawable.DrawNode.cs:118-138`）。
- **原始尺寸是 160 × 100**：`initialSize = BaseSize + Padding.Total`（`MainMenuButton.cs:65`、`:74`），`Padding` 落在图标与文字那一层上（`:41`、`:59-63`）。设置 `Padding.Right = WEDGE_WIDTH`（`ButtonSystem.cs:113-115`），开始游玩 `Padding.Left = WEDGE_WIDTH`（`:179-181`）。展开宽、悬停宽（×1.5 = 240）、标签透明度的分母、点击门槛（`:297`）都按 160 算。
- **按钮整体淡入淡出**：收起 `FadeOut(500)`，展开 `FadeIn(500 / 6)`，都不带缓动（`animateState()`，`:328-360`）。展开那一段落在 05d 的 150 ms 延迟里。

裁定：

- **R1 去掉裁剪**（实现方报告未决 1，取方案 A）：删掉 `.mm-button` 的 `overflow: hidden`，楔形补完整，投影露出来。同时补官方的按钮整体透明度：收起 500 ms 线性淡出；展开约 83 ms 线性淡入，带 05d 的展开延迟。不补的话，宽度为 0 的收起态会在色带上留一道投影竖线。
- **R2 填充直角**（未决 2）：填充去掉 `border-radius`。投影保留 `0 0 8px` 黑 0.2。官方阴影圆角 13、在 8 px 内衰减；CSS 模糊本身就是圆角加渐隐，结构一致，不追像素，注释写明这层对应关系。
- **R3 原始尺寸 160**：展开宽 160，悬停 240，标签透明度 `clamp((宽 / 160 − 0.5) / 0.3, 0, 1)`，挨着 logo 的一侧给内容层 20 px 内边距。
  - 这一条推翻「第一阶段中途裁定」第 2 条末尾的「不悬停时，按钮位置与现在逐像素相同」：外缘往外挪 20 px，内容中心离 logo 远 20 px。这是照官方的预期变化，当时 leader 没核 `Padding`。
  - `tests/05b-main-menu-routing.spec.ts`、`tests/05d-main-menu-expand-delay.spec.ts` 里断言 140 的那几行跟着改成 160。
- **R4 内容版式照官方**（`MainMenuButton.cs:139-161`）：图标 32 px，中心在内容层中心上方 2 px；文字底边距内容层底 7 px，水平中心偏左 1.5 px。
  - 推导依据框架 `osu.Framework/Graphics/Drawable.cs`：布局尺寸 = 绘制尺寸 + 外边距（`:868`、`:887-892`）；原点 = 按布局尺寸算出的锚点位置 − 外边距的左、上（`:1169-1171`）。
  - 图标居中、`Margin.Top = -4`，所以中心上移 2。文字底部居中、`Margin = (Left -3, Bottom 7)`，所以底边上移 7、中心左移 1.5。
  - 文字的默认阴影已由全局 `:where(*)` 规则给出（46d2b 验过），不再加。图标的 `Shadow = true` 照框架 `SpriteIcon` 的默认参数做。
  - 字号取官方 `OsuSpriteText` 的默认字号：有相同的令牌就用，没有取最接近的一档，报告里写差值。
- **R5 点击门槛**：官方 `HandlePositionalInput` 要求 `宽 / 160 ≥ 0.8`（`:297`），只管指针；键盘走 `HandleNonPositionalInput`（`:296`），不受它限制。本仓在 `onclick` 里判：真实指针点击（`event.detail > 0`）且宽度不到 128 时不触发；回车、空格合成的点击照常。
- **R6 占位宽**（未决 3）：不在本票，登记 D308 → 05e。05e 的共享 logo 层由各屏提供占位的位置与尺寸，这正是官方 `LogoTrackingContainer` 的职责。本票保持 200。
- **R7 触发闪光同帧起播**（未决 5）：官方 `trigger()` 在输入处理里直接置 0.9（`:291-293`），同一帧就画出来。
  - 改用 Web Animations（`animate()`，0.9 → 0，800 ms，缓动用 `--ease-out-expo` 那一条），在效果里直接调，不经 `requestAnimationFrame`。
  - spec 判据改成：点击后的第一个宏任务里读到的不透明度 ≥ 0.8；撤掉 100 ms 的放宽。
  - logo 的 `fireFlash()` 是同一个毛病，登记 D310 → 05e。
- **R8 logo 的 kiai 拍**（未决 4）：不在本票，登记 D309 → 05e。第二阶段的渲染态检测器在 kiai 态命中 `.menu-logo-pulse.kiai` 的那一条豁免，理由同 D309；其余照验收 5 清零。
- **R9 U3 的两个假定**（未决 6）：第二阶段 U3 如果误红，先查侧闪光与喷泉粒子。
- **R10 每帧读两次按钮宽度**：接受。宽度在过渡中本来就要重新布局，不改。

修复轮 1 之后是第二阶段（开浏览器）：跑 spec 与端到端拔线、渲染态检测器、视觉循环至少三轮、回归（实现方列的 15 个直接用到菜单选择器的 spec，加上 `helpers/navigation.ts` 一类入口的抽样）。

## 修复轮 1 审查（2026-10-28，leader）

实现方报告：[fix1-report.md](../lane-reports-2026-10-01/05f-evidence/fix1-report.md)，证据 [fix1/](../lane-reports-2026-10-01/05f-evidence/fix1/)。重启后接回的实现方中途中断，leader 停掉它，另派新的实现方（haiku max）从 `c3dce0c` 做完。代码提交在 `lane/05f`（`5256aba`）。检查链退出 0：svelte-check 1188 个文件 0 错误 0 警告，单测 4150 条全过（`fix1/check-run3-final.log.txt`）。新 spec 只过了类型检查，没有跑。

leader 审 diff，回源核过（`pinned-b11b274d`、`pinned-framework-2026.629.0`）：

- **R1**：`.mm-button` 去掉了 `overflow: hidden`。收起时透明度 500 ms 线性淡出；展开时用新令牌 `--duration-menu-expand-fade`（500/6 ms）线性淡入，带 `--mm-expand-delay`。对上 `MainMenuButton.cs:337`、`:349-351`。
  - 官方的内容层不在背景的遮罩里：`background` 与 `content` 是兄弟（`:96-164`），内容只靠随宽度变的透明度藏住（`:303`）。所以去掉裁剪与官方一致。
- **R2**：填充改成直角，投影保留。
- **R3**：`INITIAL_WIDTH = 160`。内容层是 `RelativeSizeAxes = Both`，`Padding` 落在它上面（`:41`、`:59-63`、`:132-138`），挨着 logo 的一侧 20 px。
- **R4**：
  - 图标：`Margin.Top = -4`（`:159`），中心上移 2 px，支点 (16, 18)。
  - 文字：`Margin = (Left -3, Bottom 7)`（`:145-149`）。
  - leader 按网格里外边距盒居中的规则把 CSS 重算了一遍：图标中心在格子中心上方 2 px；文字中心偏左 1.5 px，底边在格子底上方 7 px。与官方一致。
  - 图标阴影：颜色 (0,0,0,0.2)，偏移 (0,2)，平移一份、不模糊（框架 `SpriteIcon.cs:73`、`:91`、`:165`）。
- **R5**：`handleClick` 里判 `event.detail > 0 && 宽 / 160 < 0.8`。
- **R7**：对 `::after` 调 `animate()`，不经 rAF，不写 `fill`。
- **spec**：
  - U9：一次 `page.evaluate` 派发点击，读第一个宏任务里的值。
  - U10：真回车加页内探针。真按键不能在 `evaluate` 里发，接受这个写法。
  - U14–U16 是新增的。U5 左移 80、U15 额外断言的图标 32 px 与文字 −1.5 px，都接受。
  - U16 的拔线会红：`MainMenu.svelte` 的 `handleActivateSettings` 不看菜单状态（`:180-188`），去掉门槛后，收起中的那一下点击会打开设置。

### 裁定（进第二阶段）

- **R11 文字字重 400**：
  - 官方文字是 `OsuSpriteText`，没设 `Font`，用 `OsuFont.Default`（`OsuSpriteText.cs:20`），也就是 `GetFont(weight: Medium)`（`OsuFont.cs:62`）。
  - Torus 没有 Medium，退回 Regular（`OsuFont.cs:134-141`）。实现方报告写的「官方 Medium（500）」只读到了 `:62`。
  - 改成 `var(--font-weight-regular)`。21b-1 游戏内菜单的标题与说明是同一个裁定。
  - U15 加一条：计算字重为 400。拔线：改回 600。
- **R12 悬停与按下也受宽度门槛**：
  - `HandlePositionalInput`（`MainMenuButton.cs:297`）管的是全部指针输入，R5 只做了点击。框架每帧按它重建指针队列（`Drawable.cs:2483-2492`）：进队列才发 `HoverEvent`，出队列就发 `HoverLostEvent`（`InputManager.cs:657-704`）。按下（`:252-256`）同样要过这道门。
  - 照做：悬停开始需要三者同时成立：指针在按钮里、按钮展开（`:220`）、宽 ≥ 128。悬停中宽度跌到 128 以下（收起时），算离开，走 `OnHoverLost`（`:234-243`）。
  - 按下的 0.1 白层只在宽 ≥ 128 时出现。
  - 新增 U17：指针停在展开后按钮所在的位置，用键盘展开。悬停（宽度目标 240）只在宽 ≥ 128 之后才开始。拔线：去掉悬停的门槛。
- **`ContractStyle = 1` 不在本票，登记 D319 → [05e](05e-shared-logo-handoff.md)**：
  - `ContractStyle = 1` 只在 `ButtonSystemState.EnteringMode` 下用（`MainMenuButton.cs:387-389`）。`EnteringMode` 由 `MainMenu.OnSuspending` 在主菜单进选歌页时设（`MainMenu.cs:361-368`），同时整屏 400 ms InSine 淡出、按钮行左移 800。
  - 本仓切屏时主菜单立即卸载（`App.svelte:800-802`）。`mainMenuState.ts:16` 把 `EnteringMode` 读成「进入更深的子菜单」，读错了。
- **R5 对既有 helper 的影响**：`helpers/navigation.ts` 的三个入口（`:81`、`:108`、`:141`）与 `helpers/jukeboxFlow.ts:111`，都在展开后紧接着点「开始游玩」。
  - Playwright 点击前先等元素稳定（连续两帧边框不变）。所以要等宽度过渡结束才点，那时宽 160，过门槛。
  - 这是推断，第二阶段回归时点名跑这几个入口来证实。

接受。第二阶段开浏览器，[brief](../lane-reports-2026-10-01/05f-evidence/seg2-brief.md)，在浏览器通道里的位置不变。派发前 leader 先把集成分支并进 `lane/05f`。

## 第二阶段审查与关票（2026-10-30，leader）

实现方（haiku max）交了第二阶段，报告写在返回文本里，证据入库在 [05f-evidence/seg2/](../lane-reports-2026-10-01/05f-evidence/seg2/)。代码由 leader 按路径提交在 `lane/05f`（`00809c6e`，两个文件），并进集成分支 `35353847`。

**leader 复核**
- 直接：在 `lane/05f` 上复跑整份 `tests/05f-main-menu-fill-shadow.spec.ts`，17/17，独显（LUID 有值），`seg2/leader/lv1.json`。
- 实现方的读数：
  - run6 17/17，run7 `--repeat-each 3` 51/51；
  - 拔线 24 根全红，红在各自的断言上，见 `seg2/mut/`；
  - 检查链 5398 条全过。
- 读了 diff：
  - R11 字重 400；
  - R12 悬停开始要三者同时成立，宽度跌破 128 算离开，按下白层只在宽 ≥ 128 时出现；
  - `resizeTo` 先钉住当前宽度再关过渡，免得宽度跳到 CSS 目标值。
- 截图：亲眼看了第 3 轮的 `1280x720__03-hover-play-settled.png`、`__09-zoom2x-expanded-wedges.png`。
- 回归：
  - 菜单直接相关的 14 份全过，136 条；
  - 四个导航入口抽的 B 组照常过，证实了修复轮 1 审查里 R5 对 helper 影响的推断；
  - `shell-toolbar-jukebox` 红两条：`:964` 在集成分支 `3d724091` 上同样红（D355）；`:1204` 是 D315。都不是本票引入。

**裁定**
1. **指针离开只在已悬停时走悬停结束**，接受。框架只对收到过 `HoverEvent` 的按钮发 `HoverLostEvent`（`InputManager.cs:657-704`），无条件调用会在展开途中多出一次回弹。
2. **验收 5**：
   - 渲染态检测器跑了三屏 × 两个视口，`dark-glow` 为 0。
   - 每屏剩一条 `ai-color-palette`，命中 `.menu-logo` 的紫色径向渐变（`src/screens/menu/MenuLogo.svelte:161-166`），不是本票的按钮。本票自己的元素已经清零。
   - logo 的底色归 05e，登记 **D402** → 05e。05e 跑同一个检测器时清掉它，与 D309 的豁免同理。
3. **「开始游玩」的文字颜色与官方不同**，实现方在视觉循环里看出：
   - 本仓用深色 `--surface-1`（`MainMenuButton.svelte` 的 `.mm-button-text`），设置按钮与两个图标都是白色；
   - 官方文字没设颜色，默认白色（`MainMenuButton.cs:139-151`），开始按钮底色是 `Color4(102, 68, 204)`（`ButtonSystem.cs:152`）。
   - 本仓的 `--accent` 比官方亮，白字的对比度要重新看，可能连带开始按钮的底色。
   - 与 D402 是同一屏、同一个检测器、同一轮视觉循环，登记 **D403** → 05e，用 impeccable 定。
4. **接受，关票**。D237 核销。D308–D310、D319 早已转给 05e，不受影响。

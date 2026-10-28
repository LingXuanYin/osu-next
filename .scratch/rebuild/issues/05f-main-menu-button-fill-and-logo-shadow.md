# 05f：主菜单按钮的底色与 logo 的阴影照官方（追加票）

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

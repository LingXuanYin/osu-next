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

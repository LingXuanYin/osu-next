# c-ux-menu 段报告（117 主菜单 UI/UX）

分支 `impl/c-ux-menu`，基于 `16497609`。中途合并集成分支 `<pruned>`（`0c03882c`），交付前再合并 `e4f84cbc`（121、123，`25a03ad5`）与 `58798afd`（118 工具栏，`2c778564`），三次都没有文本冲突；118 和本段的语义交点见「出入」2。

本段提交（`git log --grep '^117'`）：

| 提交 | 内容 |
| --- | --- |
| `f5757948` | 12 条的主体：屏幕单位、logo 动效模型（`logoMotion.ts`）、球面三角纹、Impact 与 ripple 移出遮罩、收起延迟、热键、跑马灯、提示进出场、按钮底色与焦点环、返回不黑屏，以及新 spec `tests/117-main-menu-ux.spec.ts` |
| `29530c2a` | 焦点环不细于 2 CSS px（看图第 2 轮发现）；跑马灯字号注释 |
| `46741416` | 回归跟改：存量 spec 乘 u；片头交接直径与退场按钮行位移按 u；`__owLogoMotionHold` 测试钩子；117 A-08 / A-16 的帧同步 |
| `0c03882c` | 合并集成分支 `<pruned>` |
| `89764639` | 片头 lazer logo 按屏幕单位（收尾环与接手的球同大）；119 环径换算除 u |
| `4a5b0bed` | 核对中新发现：ripple 外层的 `transform` / `opacity` 让它成了隔离组，圆盘的 `plus-lighter` 对页面退化成 alpha 合成（官方 `Blending.Additive`，`OsuLogo.cs:142`）；挪到圆盘自己身上。A-09 回弹改取第一个波谷 |
| `66e74e44` | 回归跟改：05b-r11 / d28-arms 去辉光选择器加 `.menu-logo-ball`；05b-r11 主菜单梯子改逐 device px 量（条随 u 变细后旧的 4 px 步长落在半覆盖边缘）；05d 搁板精度 |
| `c6977bba` → `baa0c56f` | 试验 `will-change: transform` 并撤回（远端更差，见「点击后的卡顿」） |
| `94a7ca49` | 球面三角层固定按 460 px 排、外层整体缩放（球径逐帧变时三角形盒子不再逐帧变尺寸） |
| `05f7732b` | 点击后卡顿的根因修复：logo 逐帧写的自定义属性下放到读它的叶子上，球径相关值改成本层普通属性 |
| `25a03ad5` | 合并集成分支 `e4f84cbc` |
| `2c778564` | 合并集成分支 `58798afd`（118） |
| （本报告） | 报告与证据 |

证据目录：`close-2026-11-14/c-ux-menu/`。远端日志：`<repo>/<gate-dir>/c-ux-menu-*`。

## 先说出入

1. **A-04 只修了「黑场」，选歌页退场动画没做**。背景移出了进场淡入的那一层，所以返回第一帧背景就在，只有菜单内容从 0 淡入（官方 `MainMenu.cs:289-297` 也只淡主菜单屏）。没做的有两件：
   - 选歌页自己的退场（官方 `SongSelect` FadeOut 300 OutQuint）。要让选歌页留到退场结束，需要给 `SongSelect.svelte` 加 `exiting`，并关掉它约 8 个窗口级 keydown 处理（否则退场期间按 Enter 还能开局）。这个文件不在本段范围，记在「范围外」。
   - 默认背景的 MoveToX(−50→0)（`BackgroundScreen.cs:83-87`）。要做得先把背景放大 1 + 100u/W，才不露边。
   - 两件都没有改 `App.svelte`。
2. **屏幕单位用 u，不用 s1**：u = min(W/1024, (H − 40·s1)/768)，s1 = min(W/1024, H/768)。
   - 官方屏幕层的 `ScalingContainer`（自己又是一层 1024×768 的 DrawSizePreservingFill）在 `ScreenOffsetContainer` 里，后者顶部让出 `toolbarOffset`（`OsuGame.cs:183`、`:1103-1108`、`:1722`；`ScalingContainer.cs:86`、`:117-124`）。所以屏幕上的单位 = min(W/1024, (H − toolbarOffset·s1)/768)。
   - 本段开工时本仓主菜单上工具栏常显，所以取工具栏全显时的 u。这和选歌页 43c 的 `songSelectLayout.ts` 是同一个全局 `--u`（`src/design/screenUnits.ts`，不是本段写的）。findings 写的是 s1。1280×720 下两者差 5.2%（0.9375 对 0.8887）。
   - **118 并入后这一条只对了一半**。现在主菜单 Initial 态工具栏收起，展开 200 ms 后 500 ms OutQuint 滑入。照官方：
     - Initial 态 toolbarOffset = 0，单位应是 s1；
     - 滑入过程中单位从 s1 连续变到 u，整屏内容随之缩小、下移。
   - 本仓的 `--u` 恒按工具栏全显算。所以 Initial 态的 logo 比官方小 5.2%（16:9），且滑入时不缩放。
   - 修它要让全局单位跟着工具栏位置走，动的是 `screenUnits.ts` / `main.ts` / `App.svelte`，不在本段范围，记在「范围外」第 4 条。
   - 不宜逐帧改 `:root` 上的 `--u`，那会让整页逐帧重算样式（见「点击后的卡顿」同一类问题）。官方的做法是容器缩放，对应的是给屏幕层整体一个 `transform: scale`。
   - 写法：菜单脚本里读 `menuUnit()`（`src/screens/menu/menuUnit.ts`），样式里用 `var(--u)`。
3. **既有 spec 跟着改了 13 份**（见「回归」）。
   - 几何从「s = 1 时的 px」改成乘 u，容差都没放宽。
   - 两处是纠正原断言：
     - 05d 收起：原断言 logo 立即起步。官方推迟 150 ms（`ButtonSystem.cs:464-474`，就是 A-16）。
     - 43j / 05f U2：选择器改到 `.menu-logo-ball`。阴影随球移进命中区里面去了。
4. **新增产品测试钩子 `window.__owLogoMotionHold(on)`**（`SharedLogo.svelte`）：
   - 让几层容器的变换停在恒等。
   - 原因：官方频谱环在振幅层与节拍层里（`OsuLogo.cs:149-165`），现在会随拍缩放。05b-r11 要拿两张截图相减，05b 的条长比用例要求 CTM = 1，量之前都要它静止。
   - 同 `__owVisualiserFreeze` 的惯例，`false` 时与没有钩子逐字等价。
5. **动到了片头 `Intro.svelte` 两处**（119 刚并入的文件，在本段的 `src/screens/menu/**` 里）：
   - 交给主菜单的直径改成 200u；
   - lazer logo 的 960 见方乘 u。
   - 不改的话，交接那一帧 logo 会跳。1280×720 是 200→177.7，1920×1080 是 200→266.6。
   - `tests/119-intro-rhythm.spec.ts` 的环径换算随之除 u。
   - 片头其余元素（欢迎字、图标行）仍是 px，记在「范围外」。

## 核对 brief

12 条逐条对着 pinned-b11b274d 与当前代码核过，全部成立。官方原文导出在本机 `.tmp/c-ux-menu-ref/`（已清）。要点：

- **A-01**：`OsuGame.cs:940,1108`，屏幕层在 ScalingContainer 里。
  - 本仓菜单此前全部是固定 px：logo 200、按钮 160×100、搁板 100、提示条 520。
- **A-02**：`OsuLogo.cs:389-452`。
  - 悬停：1.1，500 ms OutElastic，有 Action 才放大（`:418`）。
  - 按下：0.9，1000 ms Out；松开 500 ms OutElastic。
  - 拖动：len^0.6 橡皮筋（`:445`），松开 800 ms OutElastic 回原点。
- **A-04**：`MainMenu.cs:289-297`、`BackgroundScreen.cs:72-87`（见出入 1）。
- **A-08**：Impact 在遮罩外（`OsuLogo.cs:228` BorderThickness 10，`:431-433` 0.94→1.12 / 250 ms / FadeOutFromOne In）；ripple 也在遮罩外（`:133-147`）。
- **A-09**：节拍层（`:322-323`）：60 ms Out 压到 1 − 0.02·adj，再 2 拍 OutQuint 回 1；振幅层是 Damp（`:373`）。
  - 本仓此前的节拍缩放写在一个空层上，球本身不动，曲线是对称余弦。
- **A-10**：按钮的浏览器默认底色在斜切转角露出（`MainMenuButton.svelte` 的 `button` 没清 `background`）。
- **A-12**：`ButtonSystem.cs:112,178-179`：Play P/M/L、Settings O/S；`:297` 忽略重复键与 Ctrl/Shift/Alt/Super。
- **A-14**：TrianglesV2（`OsuLogo.cs:190-200`）：Thickness 0.009、ScaleAdjust 3。
  - 拍上 `Velocity += adj × (kiai ? 6 : 3)`（`:346`）；Damp 回 0.5 × (kiai ? 4 : 2)（`:375`），音乐停时回 0.5（`:379`）。
- **A-16**：`ButtonSystem.cs:464-474`：`AddDelayed(…, buttonArea.Alpha × 150)`，再 800 ms OutExpo。TopLevel 时 Alpha 恒 1。
- **A-18**：`SongTicker.cs:104-106`：`FadeInFromZero(400).Delay(4000).Then().FadeOut`。`Delay` 从序列起点算，所以 4000 ms 开始淡出，不是 4400。
- **A-19**：`MenuTipDisplay.cs:110-118`：
  - 600 ms 不可见并缩到 0.9；
  - 800 ms OutQuint 淡入，同时 OutElasticHalf 放大；
  - 停 1000 + 80 × 字数；
  - 2000 ms OutQuint 淡出。
- **A-20**：焦点环原来是按钮直角矩形的 outline。官方没有键盘焦点环，这一条属于本仓自己的可达性。

## 每条怎么改的（先红 → 改后）

先红分两层：
- 单测：先接桩或对 HEAD 跑，原始输出在 `c-ux-menu/unit/117-red-unit-*.txt`。
- e2e：新 spec 放在基点 + spec 的临时提交 `2525e379` 上跑远端，10 / 10 红，错误摘录在 `c-ux-menu/remote/117-red-e2e-remote-2525e379.txt`。

改后：
- 远端 `f5757948` 上 117 spec 10 / 10 绿（`c-ux-menu-green-1`）；合并后的 `89764639` 见「回归」。
- 本机合并后 10 / 10 绿。

| 条 | 改法（文件） | 先红的测试 | 改后读数（远端 60 Hz，`c-ux-menu/remote/`） |
| --- | --- | --- | --- |
| A-01 | 主菜单全部长度乘 `--u` / `menuUnit()`（`MainMenu`、`MainMenuButton`、`MenuTipDisplay`、`StarFountain`、logo 直径）；退场按钮行 −800 也乘 u | e2e A-01 ×2 视口（直径 200 ≠ 266.6 / 148.1） | 1920 / 800 两档：直径 200u、搁板 100u、按钮 160u、提示条 520u |
| A-02 | 新模块 `sharedLogo/logoMotion.ts`（悬停 / 按下 / 拖动 / 节拍 / 振幅 / 三角纹速度，按官方容器嵌套相乘）；`MenuLogo` 拆成透明命中区 + 视觉层 | 单测 `logoMotion.test.mts` 6 红 1 绿；e2e A-02 | 悬停曲线对 OutElastic 最大误差 0.0015；按下到 0.9；拖动按 len^0.6 跟手，松开回原点 |
| A-04 | `.mm-content` 包住菜单内容，进场淡入只写在它上面，背景在外面 | e2e A-04：整屏 opacity 0 | Esc 后第一帧整屏 opacity 1，内容层 0 |
| A-08 | Impact、ripple 移到球的遮罩之外；环宽 10 个 logo 本地单位 | e2e A-08：找不到 Impact | 祖先无裁剪；半程环 / 球 = 1.03 / 0.94；alpha 0.75 |
| A-09 | 节拍写在视觉层（球、字样、Impact、频谱环共用），60 ms Out 压 + 2 拍 OutQuint 回 | 单测 `logoBeat` 3 红；e2e A-09 | 最低 0.9921（adj = 0.4 时 1 − 0.008）；压 66.6 ms、回 766 ms；帧 p95 17.2 / max 17.5 |
| A-10 | `.mm-button` 清掉 `background` / `appearance` | e2e A-10：底色非透明 | 两按钮 `rgba(0,0,0,0)` |
| A-12 | `mainMenuState.ts` `topLevelHotkey`（按 code，忽略 repeat 与修饰键，只在展开态） | 单测 SyntaxError（缺导出）；e2e A-12 | P 进选歌页；O / S 开设置 |
| A-14 | 球面 `<Triangles variant="v2">`（12 个、0.009、ScaleAdjust 3），速度改 CSS 动画 `playbackRate` | e2e A-09/A-14 | 12 个三角；拍上速度 > 0.52 后 Damp 回 0.5；所有三角 playbackRate 相同 |
| A-16 | `logoLayer` 的补间加 `delayMs`，收起 150 ms 后 800 ms OutExpo | 单测 `logoLayer` 1 红；e2e A-16 | 140 ms 时 scale 仍是 0.5；550 ms 时 0.9846（= 0.5 + 0.5 × OutExpo(0.5)） |
| A-18 | 跑马灯 4000 ms 开始淡出 | e2e A-04/A-18 | 淡出开始 3998 ms |
| A-19 | `tips.ts` `tipFrameAt` / `tipEnvelopeKeyframes`，`MenuTipDisplay` 用 Web Animation 播；`text-wrap: balance` | 单测 `tips` 1 红；e2e A-19 | 时长 = 3600 + 80 × 字数；580 ms 前不可见 |
| A-20 | 焦点环画在斜切填充上，内收 3u，`max(2px, 2u)` 宽；按钮宽到可点（≥ 0.8 × 初始宽）才画 | e2e A-10/A-20 | 环 solid、按钮自身 outline none；宽 0 时不画 |

流畅度：
- 远端 60 Hz 采样：
  - 节拍窗口 138 帧，p95 17.2 ms、最大 17.5、> 25 ms 的 0 帧。
  - 提示包络 86 帧，最大 16.8。
  - 悬停窗口 37 帧，p50 16.6，但有 2 帧 > 25 ms（最大 113.5，落在指针刚进入时）。见 `remote/` 下各 JSON，以及「回归」一节的复跑。
- 本机改前 / 改后（`shots/before-manifest.json`、`after-manifest.json`）：三档视口的空闲、悬停离开、展开三段都是 p50 31.2–31.3 ms。本机 RDP 会话锁在 32 Hz，这组数只能说明两边相同，分辨不出更细的差别。

## 看图（DPR 2，三轮）

截图都在 `c-ux-menu/shots/`，脚本是 `shot-117.mjs.txt`。

- **第 1 轮**：
  - `r1-*`：三档视口的初始态、悬停、展开、提示条都对。
  - 问题：按一次 Tab 焦点落在 logo 上，没拍到按钮焦点环。
- **第 2 轮**：
  - `r2-*`：改成连按 Tab 到按钮。
  - 问题：焦点环在 1280×720 下只有 2u = 1.78 CSS px，灰底上看不清，不到 WCAG 2.4.13 的 2 px 下限。
  - 改成 `max(2px, 2u)`（`29530c2a`）。
- **第 3 轮**：
  - `r3-*`：焦点环清楚，沿斜边、不伸出搁板；1024×768 版式按 u 等比。
- **改前 / 改后对照**：
  - `before-*` / `after-*`，同一脚本跑基点副本与工作树。
  - 1920×1080：搁板与按钮从固定 100 / 160 px 变成 133 / 213 px，球面有三角纹。
  - 1280：提示条两行等长。

## impeccable

- 对改过的 7 个 `.svelte` 跑了 `detect --json`：`MainMenu`、`MainMenuButton`、`MenuLogo`、`MenuTipDisplay`、`StarFountain`、`Intro`、`SharedLogo`。
- 两次（`f5757948` 与合并后）都是 `[]`（`c-ux-menu/impeccable-detect-*.json`）。
- 静态模式只覆盖一部分规则；渲染态的 `--cdp` 没有跑。

## 点击后的卡顿（本段引入、已修）

- **现象**：远端 05d「从 Initial 点击 logo」里，logo 第一次变小在点击后 66.7 ms（`94a7ca49` 上 ×3：66.7 / 66.7 / 150 ms），断言要 ≤ 3 帧 + 1 = 51 ms；基点在 33–50 ms。
- **根因**（本机点击 trace，`perf/click-trace-summary.txt`，基点 / 改前 / 改后各 3 轮）：
  - 按钮里从 117 起有了球面三角纹（24 个三角形各一条 CSS 动画）。
  - SharedLogo 每帧往按钮上写 `--logo-flash-alpha` / `--logo-impact-*`（点击闪光 1500 ms 逐帧变）。包裹层上的 `--menu-logo-face-size` / `--menu-logo-glow-scale` 和三角层上的 `--menu-logo-tri-scale` 也在交接 / 展开时逐帧变。
  - 自定义属性会继承，祖先上一写，整棵三角子树逐帧重算样式。
  - 点击后 1.2 s 内主线程样式重算：基点 11–21 ms，改前 53 ms，改后 16–19 ms。主线程任务合计：基点 95–147 ms，改前 167–170 ms，改后 128–151 ms。
- **修法**（`05f7732b`）：
  - 这些属性各写在读它的那一层自己身上：闪光层、Impact 环、ripple 外层（`MenuLogo.varHost(name)` 取代 `pulseHost()` / `rippleHost()`）。
  - 字号、外发光、三角层缩放改成本层的普通 `font-size` / `box-shadow` / `transform`。
  - 05e 的 D310 读这几个值的位置跟着改到 `.menu-logo-flash` / `.menu-logo-impact`。
- **试过不成的**：
  - `will-change: transform`（`c6977bba`）：远端按钮起步推迟到 316–400 ms，比不加更差，已撤回（`remote/willchange-05d-117-x3-3af9dda8.txt`）。
  - 三角层固定尺寸外层缩放（`94a7ca49`）：本身没改善，结构上更干净，保留。
- **改后远端 05d + 117 ×3**（`remote/leafvars-05d-117-x3-604ffd15.txt`）：
  - logo 起步断言 3 / 3 过；117 全过。
  - 05d:226 仍 3 / 3 红，红在后面的按钮区淡入耗时（316 / 416 ms，要 ≤ 333）、按钮起步 483 ms（要 ≤ 450）、中间采样不足 3 个。
- **基点同一用例也是 3 / 3 红**（`remote/base-05d-x3-16497609.txt`），同一类断言：淡入耗时 216 / 233 / 350 ms，按钮区起步 183–283 ms；改后起步 216 ms，落在基点区间里。
  - 这是远端点击后 150–450 ms 窗口里的长帧，基点就有，不是本段引入的；记在「范围外」第 6 条。
  - 整份清单里单跑一次时（`green-4`、`green-5`），05d:226 两次都过。
  - 逐次读数在 `perf/05d-notes-base-tri-leafvars.txt`。
- 截图第 5 轮（`shots/r5-*-leafvars.png`）：外发光、字号、三角纹与改前一致。

## 回归

受影响 spec 共 47 份（主菜单、logo、片头、交接、频谱、选歌页小 logo、视差等）；合并 118 后再加上 118 改过的 16 份，共 63 份（`green-5`）。

| 远端跑次 | 提交 | 结果 | 处理 |
| --- | --- | --- | --- |
| `green-1` | `f5757948` | 24 红：全部是存量 spec 写死的 s = 1 几何、logo 选择器、片头交接直径 | `46741416`、`89764639` 跟改 |
| `green-2` | `89764639` | 3 红（05b-r11:352、:465；05d:302） | `66e74e44` |
| `green-3` | `4a5b0bed` | 449 过 / 3 红（同上三条） | `66e74e44` |
| `fix4` | `66e74e44` | 上面三份 spec 23 / 24，唯一红是 05d:226 | 见「点击后的卡顿」 |
| `117x3-b` | `4a5b0bed` | 117 ×3 30 / 30 | — |
| `leaf2` | `05f7732b` | 05d + 117 ×3：33 过 / 3 红（全是 05d:226，同基点） | 范围外第 6 条 |
| `green-4` | `05f7732b` | 450 过 / 2 红（44e:283 设置侧栏悬停音、44e:482 改键冲突框），05d:226 这次过了（`remote/green-4-604ffd15.txt`） | 44e 在设置抽屉、选歌页里，本段没碰；本机 17e + 44e 26 / 26 过，集成分支 `58798afd` 上远端 44e ×2 过，判为远端偶发 |
| `green-5` | `2c778564`（合并 118 后） | 613 过 / 1 红（17e:362 设置抽屉里的光标旋转开关不可见），117、05d、05e、118、05b-main-menu-overlay-gating 全过（`remote/green-5-d870407f.txt`） | 17e:362 在集成分支本身也红（下一行），范围外第 9 条 |
| `int-17e44e` | `58798afd`（集成分支本身） | 17e + 44e ×2：51 过 / 1 红（17e:362，与 green-5 同一处） | 集成分支本身就红，范围外第 9 条（`remote/integration-6168b6a7-17e-44e-x2.txt`） |

- 跟改的存量 spec：05b-main-menu-routing、05b-menu-kiai-visualiser、05b-r11-blend-additive、05b-r11-d28-arms、05d-main-menu-expand-delay、05d-main-menu-ticker-style、05e-shared-logo-handoff、05f-main-menu-fill-shadow、43j-logo-fade-additive、50h-menu-parallax、119-intro-rhythm，加 `tests/helpers/reducedMotion46j.ts`、新增 `tests/helpers/screenUnit117.ts`。容差都没放宽；纠正原断言的两处见「出入」3。
- 05b-r11 主菜单梯子：改成逐 device px 取逐像素差最大值后，本机 ×3 精确 26 / 51 / 77 / 102 / 128（`remote/local-05b-r11-menu-ladder-x3.txt`）。
- 本机（合并 118 后的 `2c778564`）：117、05e、05d、05b-main-menu-overlay-gating、118-shell-overlays 共 72 / 72 过（`local-e2e-117-05e-05d-05b-gating-118-d870407f.txt`）。合并 118 之前的 `25a03ad5` 上前四份 60 / 60（`local-e2e-117-05e-05d-05b-gating-db5d6853.txt`）。

## check

`npm run check` 在合并 118 后的 `2c778564` 上退出 0（svelte-check 1616 文件 0 错误，单测 9530 / 9530）。末 20 行在 `c-ux-menu/check-tail.txt`。

## 范围外

1. **选歌页退场动画**：官方 `SongSelect.OnExiting` 淡出 300 ms OutQuint（`SongSelect.cs:701-706`）；本仓 `App.svelte:1514` 的 `{#if}` 一切屏就卸载选歌页。要做得给 `SongSelect.svelte` 加退场态并关掉它的窗口级按键处理。
2. **默认背景的 MoveToX(−50→0)**（`BackgroundScreen.cs:83-87`）：本仓背景层没有这段位移，要做还得把背景放大 1 + 100u/W，才不露边。
3. **logo 基准直径**：本仓 `menuLogoLayout.ts:14` 是 200 单位。官方贴图 460 × 0.94 ≈ 432 本地单位，主菜单 Initial 态再缩放（`OsuLogo.cs:42`、`IntroSequence.cs:21` 等）。本段只按 u 缩放、没动基准；是否照官方要另开票核对整条缩放链。
4. **屏幕层没有跟着工具栏让位**（118 并入后变得可见）：
   - 官方屏幕层顶部让出 `toolbarOffset`，并在剩下的区域里按 1024×768 重新等比缩放（`OsuGame.cs:183`、`:1722`；`ScalingContainer.cs:86`、`:117-124`）。所以：
     - 主菜单 Initial 态（工具栏收起）的单位是 s1、中心是整屏中心；
     - 工具栏滑入的 500 ms 里，单位连续变到 u，中心下移 toolbarOffset / 2。
   - 本仓的全局 `--u` 恒按工具栏全显算（`src/design/screenUnits.ts:30`）；主菜单的中心恒是整屏中心（`MainMenu.svelte:1063` `.mm-band` 的 `top: 50%`）。
   - 建议另开票：屏幕层（`App.svelte` 的屏幕舞台）按工具栏当前位置整体 `translateY` + `scale`，`--u` 改成 Initial 态的 s1 口径。
     - 共享 logo 在屏幕舞台上，会一起变。
     - 选歌页 43c 的版式同受影响。
5. **片头其余元素仍是 px**：欢迎字、图标行（`Intro.svelte:222`、`:248`）。本段只改了交接直径与 lazer logo。
6. **远端点击后 150–450 ms 的长帧（05d:226）**：基点 3 / 3 红，本段改后同样 3 / 3 红在同一类断言上（见「点击后的卡顿」）。点击当帧要挂载按钮行、起星星喷泉、开始交接，值得单开一张票查点击那一帧的主线程。
7. **A-02 悬停窗口里一帧约 110 ms**：远端每次 A-02 都有一帧落在指针刚进入时（`117x3-0c050ceb/A02-logo-interaction.json`：38 帧，p95 17.5，max 110）。本机单独探针连续 6 次悬停没有复现。和第 6 条可能同源，一并查。
8. **命中区是静态圆**：官方的命中区随 logo 缩放（`OsuLogo.cs:89` 把 `ReceivePositionalInputAt` 交给悬停 / 节拍层里面的 logoContainer），本仓按钮是包裹层大小的固定圆。悬停放大 1.1 后，外圈 10% 不响应悬停。
9. **17e:362 在集成分支上远端偶发红**（`58798afd` ×2 红 1，本段 `2c778564` 也红 1 次）：`locator.uncheck` 等不到 `settings-cursor-rotation-toggle` 可见，90 s 超时（`tests/17e-menu-cursor.spec.ts:390`）。
   - 用例在选歌页开着设置抽屉时按下、拖动、抬起来转光标。
   - 怀疑是 123 的「外部按下抬起都在外才关」（E-05）把抽屉关了，或者开合动画没走完。和主菜单无关。
   - 本机 17e 过。

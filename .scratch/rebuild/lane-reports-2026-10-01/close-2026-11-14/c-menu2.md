# c-menu2 段报告（50h 菜单视差）

分支 `impl/c-menu2`（基于 `36429544`）。c-play3 并入后，按 leader 通知合并了集成分支 `25179fd4`（合并提交 `3f3507e9`），接上游玩 / 过渡屏的视差系数。交付前又合并了集成分支 `aec4c564`（c-ss3 并入，合并提交 `0c24ed56`）：没有冲突，两边也没有共同改动的文件。

本段提交（`git log --grep '^50h'`）：

| 提交 | 内容 |
| --- | --- |
| `271a37f2` | 设置项、纯函数、运行期外壳、主菜单 / 选歌页 / 过渡屏背景与主菜单按钮容器的挂点、壳层按屏设系数、单测与 e2e |
| `98add0bf` | c-play3 并入后接游玩背景：`Backdrop` 缺省不动、不再 import 屏幕层，`Gameplay.svelte` 建场景时注入背景栈视差 |
| `9e048dec` | 回归跟改：量按钮版式 / 背景像素的 5 份 spec 开机即关视差；50h P1 补 logo 跟随的断言 |
| `b5f274d2` | 视差关着时不读容器几何（不再每帧在 rAF 里逼一次同步排版） |
| `0c24ed56` | 合并集成分支 `aec4c564`（交付前同步） |
| （本报告） | 报告与证据 |

证据目录：`close-2026-11-14/c-menu2/`。远端日志：`<repo>/<gate-dir>/c-menu2-*`。

## 先说出入

1. **brief 写「覆盖结算页」，做不到。** 本仓结算页（`src/screens/Results.svelte`）没有谱面背景层，没有地方可挂。官方 `ResultsScreen : ScreenWithBeatmapBackground`（`ResultsScreen.cs:40`），进场时把背景模糊并压到 0.5 灰（`:399-403`）。背景栈视差在结算页期间照常推进（没有挂点也在跑），所以回到选歌页时是连续的。缺的是结算页的背景本身，记在旁支 1。
2. **动了范围外的共享文件**：
   - `src/App.svelte`：加了一个 `$effect`，按当前屏设系数。
   - `src/engine/backdrop/Backdrop.ts`：加了 `parallax` 注入选项，并把读数放进状态里。
   - `src/engine/storyboardStage/GameplayScene.ts`：透传这个选项。
   - `src/screens/Gameplay.svelte`：一个 import 加一行注入。这是 c-play3 并入后按通知接的，只动了这两行。
3. **5 份既有 spec 改成「开机即关视差」**：05b-main-menu-routing、05d、05e 的主菜单两组、05f 的开浏览器一组、36c。
   - 原因：它们量的是按钮系统自己的版式，或逐像素对照背景管线。视差开着时，按钮容器整体放大 1.01 并跟着光标平移（`MainMenu.cs:145-147`），游玩背景放大 1.002 并偏移约 0.6 px。屏幕上量到的值因此偏离版式值，官方在屏幕上也是这样。
   - 第一版远端读数：按钮宽 161.6，占位宽 79.50，σ=0 时阶跃边缘挪到 x=639（截图 `36c-dpr1-sigma0-frame-c086b47b.png`）。
   - 做法：新增夹具函数 `parallaxOffAtBoot`（`tests/helpers/firstRunStorage41.ts`）。开机时就关着的容器，缩放留在 1、不偏（`ParallaxContainer.cs:53` 的 `ValueChanged` 不在绑定时回调），屏幕坐标就等于版式坐标。中途关掉不行，因为关掉时缩放会保持在 1 + |amount|（`:58`）。
   - 视差本身由 50h spec 验。被这样改掉的断言都没有放宽容差。
4. **远端仍红的几条都对过基线，不是本票引入的**（见「回归」）：
   - 05d「从 Initial 点击 logo」：`--repeat-each=10` 两轮，基线 19 / 20 红，本分支 20 / 20 红，红法相同。
   - 36c 用例 4 的精灵像素读到背景：基线 ×10 红 1 次，本分支 ×10 全绿。
   - 36c 的「读到全黑」：基线 ×6 红 3 次，本分支 ×6 红 1 次。
   - 36c 的 DPR 2 σ=5 最大偏差 17.7：票 95。
   - 16d:257 的偶发：本分支共 2 / 15，基线 0 / 13，单跑 ×10 两边都是 10 / 10。有一个可能的测量原因，记在旁支 3。

## 核对 brief

逐条对 pinned-b11b274d 读过，brief 的常数与挂点全部成立。

- **设置**：
  - `GeneralSettings.cs:38-42` 的 Parallax 复选在「光标大小」之后、「按住确认时间」之前。
  - `OsuConfigManager.cs:135`：`MenuParallax` 缺省 true。
  - 英文 Caption 是 `UserInterfaceStrings.cs:35` 的「Parallax」，没有 Keywords。
- **效果**：
  - `ParallaxContainer.cs:20`：`DEFAULT_PARALLAX_AMOUNT = 0.02`。
  - `:29`：`parallax_duration = 100`。
  - `:83`：`base_factor = 0.999`。
  - `:85-88`：Damp 软饱和，再乘半尺寸和 amount。
  - `:91`：帧时间夹在 [0, 100]。
  - `:93`：位置按 100 ms OutQuint 追随。
  - `:94`：缩放按 1000 ms OutQuint 逼近 1+|amount|。
  - `:53-60`：关掉时 `MoveTo(0, firstUpdate ? 0 : 1000, OutQuint)`，缩放直接设为 1+|amount|。
- **挂点**：
  - `OsuScreenStack.cs:28-31`：背景栈包在一个 `ParallaxContainer` 里。
  - `:66-67`：amount = 0.02 × 当前屏的 `BackgroundParallaxAmount`。
  - `OsuScreen.cs:97` 缺省 1，`Player.cs:69` 是 0.1，`PlayerLoader.cs:68` 快速重开为 0、否则为 1。
  - `MainMenu.cs:145-147`：按钮容器 0.01。

brief 没写的细节，按 brief 末条「以官方实现为准」定：

1. **开机时就是关的**：`ValueChanged +=`（`:53`）不在绑定时回调，所以缩放留在 1、位置留在 0，而不是 1.02。
2. **回零途中重新打开**：`MoveTo` 是挂在内容上的变换，在父容器 `Update` 之后应用，所以回零补间走完之前，它盖住位置；之后从 0 起照常追随。
3. **单位**：`ToLocalSpace` 得到的是官方单位，即 `--s1` = min(宽 / 1024, 高 / 768) 像素。Damp 的指数按单位算，偏移按像素半尺寸乘 amount，两者相乘与官方等价。单测用 2048×1536 的容器钉住了这一点。
4. **主菜单 logo**：
   - 官方的 logo 不在按钮容器里，而是由按钮系统里的 `LogoTrackingContainer` 每帧只同步位置过去（`ButtonSystem.cs:104`、`:496`）。所以 logo 跟着视差平移，大小不乘 1.01。
   - 本仓 logo 读的是占位元素的中心（`MainMenu.svelte` 的 `rectCentre(facadeEl)`），占位在视差内容层里，行为一致。50h P1 用断言钉住了这一点。
   - 提示框、侧闪、点唱机信息在官方不在按钮容器里（`MainMenu.cs:181-211`），本仓也不在。
5. **背景栈是一个状态、多个挂点**：
   - 官方只有一个背景栈视差，跨屏连续。本仓每屏各画各的背景，所以 `backgroundParallax` 只有一份状态。主菜单背景、选歌页与过渡屏的 `BackgroundImageLayer`、游玩的 Pixi 背景都读它。
   - 主菜单按钮容器只在挂载时推进，对应官方 `MainMenu` 离屏时不更新。

## 做法

- `src/screens/background/parallax.ts`：
  - `stepParallax(state, input)` 是纯函数，各挂点共用。
  - `screenBackgroundParallax(screen, quickRestart)` 是系数表。
  - `parallaxTransformCss` 生成写到元素上的变换。
- `src/screens/background/parallaxDriver.ts`：rAF 外壳。
  - 光标取全局的 `pointermove` / `pointerdown`。
  - 开着时，容器几何取挂点父元素的 `getBoundingClientRect()`。设置抽屉推屏、主菜单退场都会移动容器，官方的 `ToLocalSpace` 同样跟着动；关着时不读。
  - 只在变换字符串变了时写 `style.transform`。
- **设置**：
  - `schema.ts` 新键 `menuParallax`（screen-local，不弹 OSD）。
  - 抽屉「用户界面 → 通用」里，在菜单光标大小之后加复选。
  - 加进搜索表，补 zh / ja / ko 译名。
- **挂点**：
  - `MainMenu.svelte`：背景内容层，以及按钮容器内容层（包住色带、按钮行与 logo 占位）。
  - `BackgroundImageLayer.svelte`：选歌页与过渡屏。
  - `App.svelte`：按当前屏设 amount。
  - `Gameplay.svelte` → `GameplayScene` → `Backdrop`：每帧把偏移与缩放绕视口中心作用在背景根上。只作用在背景上，故事板与玩法不跟，因为官方背景栈只包背景屏幕。

## 先红

- **单测**：产品文件换回基线、测试用本票的。
  - `parallax.test.mts` 14 条：模块不存在，整个文件红（`50h-red-unit-parallax.txt`）。
  - `schema.menuParallax.test.mts`：红（`50h-red-unit-schema.txt`）。
  - `settingsSearch*.test.mts` 4 条红：条目数 58 ≠ 59、通用小节的顺序里缺「视差」、英文标签、搜索「parallax / 视差」（`50h-red-unit-settings-search.txt`）。
  - `Backdrop.test.mts` 两条 50h 用例红（`50h-red-unit-backdrop.txt`）。
- **e2e**：远端 GPU 跑 `5907a428`，即基线 `36429544` 只加 `tests/50h-menu-parallax.spec.ts`。4 / 4 红，各红在缺的那一截：P1 / P2 没有视差变换，P3 抽屉里没有复选，P4 没有视差读数（`50h-red-e2e-remote.txt`）。
- **拔线点**：写在 spec 头注释 u1–u6，每一条都有用例读它接上的那一处的输出。

## 改后

- `npm run check`：`b5f274d2` 上退出 0，9362 条通过（`check-tail.txt`）；合并后的 `0c24ed56` 上退出 0，9373 条通过（`check-tail-503f5b53.txt`）。
- 50h e2e：远端 4 / 4，依次在 `271a37f2`、`9e048dec`（P1 含 logo 跟随）、`b5f274d2`、合并后的 `0c24ed56` 上各跑一次。
  - 读数：1280×720、光标在右下角 (1279, 719) 时，主菜单背景为 `matrix(1.02, 0, 0, 1.02, 6.328, 2.292)`，按钮容器为 `matrix(1.01, …, 3.164, 1.146)`。
  - 手算 r = 639 / 0.9375 = 681.6，1 − 0.999^681.6 = 0.4944，× 640 × 0.02 = 6.328，与读数一致。

## 回归

全部在远端 GPU 上跑（`<remote-runner>`，RTX 4090 D 的 ANGLE / WebGL）。本机没跑 e2e，本机只截了图。

**受影响面两批**，共 34 份 spec，清单写在各证据文件头：

- a 批是主菜单、设置与菜单周边，17 份，含 50h。
- b 批是背景、过渡屏、游玩画面与设置抽屉，17 份。

| 提交 | a 批 | b 批 | 证据 |
| --- | --- | --- | --- |
| `271a37f2`（第一版） | 151 / 160 | 185 / 191 | `regression-remote-aff-{a,b}-c086b47b.txt` |
| `9e048dec`（回归跟改后，只跑改过的 6 份） | 57 / 60 | | `regression-remote-fix-ecd4aea0.txt` |
| `b5f274d2`（最终提交） | 159 / 160 | 189 / 191 | `regression-remote-final-{a,b}-778ecaca.txt` |

**合并后的 `0c24ed56`**：跑了 50h，加上 c-ss3 新增和改过的 11 份 spec（49m、49n、49o、49p、49q、49s、59、43o、43u、43v、49l），105 / 105 全绿（`regression-remote-merged-503f5b53.txt`）。

- 49q 读选歌页背景像素：它用纯白背景量压暗层的比值，背景的平移和放大不改变比值。

**每条红的处置**：

| 用例 | 本分支 | 基线 | 处置 |
| --- | --- | --- | --- |
| 05b-routing / 05d / 05e / 05f 量按钮版式的 9 条 | `271a37f2` 红 | 绿 | 本票引起：按钮容器缩放 1.01 并平移。改成开机即关（见「先说出入」3），`9e048dec` 起转绿 |
| 36c 用例 7 σ=0 的 RMS（DPR 1 / 2） | `271a37f2` 红 | 绿 | 本票引起：游玩背景偏移约 0.6 px。36c 开机即关，转绿 |
| 05d:225「从 Initial 点击 logo」 | 最终 a 批红 1 次；×10 两轮 20 / 20 红 | ×10 两轮 19 / 20 红 | 原有，红法相同（`pair-05d-*`）。logo 收缩起点，基线 15 次是 4 帧、1 次 5 帧、1 次 6 帧；本分支 12 次 4 帧、5 次 5 帧，5 帧的那 5 次都在第一轮，当时远端 6 个槽位全满。上界是 3g + 1 = 51.1 ms。旁支 5 |
| 36c:117 用例 4，精灵像素读到背景值 30 | 最终 b 批红 1 次；×10 全绿 | ×10 红 1 次（Overlay R 读到 30） | 原有偶发（`pair-36c-case4-*`）。36c 开机即关，背景视差为恒等 |
| 36c:244 用例 7 DPR 2 σ=5，最大偏差 17.7 | 红 | 红 | 票 95 |
| 36c 兜底渐变 / 9a「实测 0.0」 | ×6 红 1 次 | ×6 红 3 次 | 原有（`pair-u17-36c-*`）。旁支 4 |
| 05f U17 悬停门槛 | `9e048dec` 红 1 次；`b5f274d2` ×6 全绿 | ×6 全绿 | 加了 `b5f274d2`（关着时不读几何）之后，最终 a 批也绿 |
| 16d:257 重开音效响一次 | 2 / 15 | 0 / 13 | ×10 两边都是 10 / 10，最终 b 批也绿。旁支 3 |
| 16d:433、05c:113 | `271a37f2` 各红 1 次 | ×3 全绿 | 本分支 ×3 也全绿，最终 b 批也绿；16d:433 在 c-set2 的基线日志里也红过 |

## 视觉三轮

用 `tools/local/shot.mjs --gpu` 在本机截图。每轮把光标分别放在右下角和左上角各截一张，同时记下变换读数（`shots/r{1,2,3}-log.json`）。PNG 都逐张看过。

- **r1（1280×720，`98add0bf`）**：主菜单、选歌页，设置抽屉开 / 关。
  - 光标在右下角时，背景与按钮行都向右下挪；在左上角时都向左上挪。
  - logo 跟着按钮容器平移，大小不变。看到这一点之后，在 P1 里补了断言（`9e048dec`）。
  - 提示框、工具栏不动。
  - 抽屉里「视差」在「菜单光标大小」之后、「按住确认的激活时间」之前（`r1-settings-parallax.png`）。
  - 关掉之后，读数是 `matrix(1.02, 0, 0, 1.02, 0, 0)`：缩放保持，偏移归零。
- **r2（1280×720，`b5f274d2`）**：加截了主菜单右边缘、选歌页背景左下角的局部，以及游玩画面。
  - 背景放大 1.02，每边多出约 12.8 px，最大偏移 6.3 px，四边都没有露底（`r2-menu-*-crop-right.png`、`r2-select-*-crop.png`）。
  - 游玩背景读数：缩放 1.002，右下角偏移 (0.633, 0.229)，即主菜单的 0.1 倍（`r2-play-*.png`）。
- **r3（1024×768，`b5f274d2`）**：这个尺寸下官方单位 = 1 px，可以直接对手算。
  - 右下角 (1023, 767) 相对中心 (511, 383)。x：(1 − 0.999^511) × 512 × 0.02 = 4.098；y：(1 − 0.999^383) × 384 × 0.02 = 2.445。
  - 读数：背景为 `matrix(1.02, …, 4.099, 2.445)`，按钮容器为 `matrix(1.01, …, 2.049, 1.222)`，游玩背景为 (0.410, 0.244)、缩放 1.002，三者都与手算一致。
  - 选歌页左上的光标停在 y = 128，避开工具栏，读数 −1.735 同样对得上。
  - 画面上 logo 中心在两次截图之间移动约 (4, 2.4) px，等于按钮容器偏移之差。边缘没有露底（`r3-*.png`）。

三轮都没有发现要改产品代码的画面问题。r3 是在合并 `aec4c564` 之前构建的，所以选歌页上还没有 49q 的左侧压暗层。

## impeccable

对 `MainMenu.svelte`、`BackgroundImageLayer.svelte`、`SettingsScreen.svelte`、`Gameplay.svelte` 逐个文件跑了 `detect --json`，四个都是 `[]`（`impeccable-detect.txt`）。静态模式不覆盖渲染态规则。

## 旁支

票由 leader 开；这里只记发现与依据。

1. **结算页没有谱面背景。**
   - 本仓：`src/screens/Results.svelte` 没有背景层。
   - 官方：`ResultsScreen : ScreenWithBeatmapBackground`（`ResultsScreen.cs:40`），进场时把背景模糊并压到 0.5 灰（`:399-403`）。
   - 影响：结算页上看不到视差，看不到背景本身。补上背景层时挂 `backgroundParallax` 即可，系数表里结算页已是缺省 1。
2. **休息段箭头 `BreakArrows` 没有。** 官方 `BreakArrows.cs:37`、`:62` 也包在视差里。50h 票面「范围外」一节点名要另开 needs-triage；`46d` 票面第 108 行也记过本仓没有这个组件。
3. **16d 重开音效探针会把主菜单 logo 的 downbeat 也算进去。**
   - `tests/16d-restart-loader.spec.ts:70`：所有时长在 0.17–0.19 s 之间的 buffer 都记一次「重开音效」。
   - `menuLogoDownbeat` 恰好 180 ms（`src/audio/ui/uiSamples.ts:102`）。光标悬停在共享 logo 上、又逢小节首拍时，就会播它（`src/screens/sharedLogo/logoHeartbeat.ts:34`）。
   - 视差开着时，logo 可能平移到静止的光标底下，这可以解释本分支上 16d:257 偶发多数的一次：本分支 2 / 15，基线 0 / 13。
   - 单跑 ×10 两边都是 10 / 10，所以这只是推断，没有直接读到那次 buffer 的来源。
   - 建议：探针按样本身份认，不按时长认。
4. **36c 的「读到全黑」在基线上同样高发**：渐变与 9a 两条 ×6，基线红 3 次，本分支红 1 次。可以并进票 95（36c DPR 2 σ=5）一起看。
5. **05d「从 Initial 点击 logo」在远端连跑时几乎必红，基线同样如此**：`--repeat-each=10` 跑两轮，基线 19 / 20 红，本分支 20 / 20 红。
   - 主要读数：logo 在第 4 帧（66.6 ms）开始收缩，上界是 3g + 1 = 51.1 ms；少数几次按钮区淡入只量到 200–233 ms，期望约 300 ms。
   - 这条用例的上界只给了一帧余量（spec 头注释 :38-41）。远端 rAF 节拍下，这一帧余量不够。

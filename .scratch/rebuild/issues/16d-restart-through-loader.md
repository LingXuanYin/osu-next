# 16d：重开照官方：经过渡屏、按住快速重开与快速退出（追加票）

**Status:** done

**阻塞**：**16b**（过渡屏由它建，本票把重开接上去）；**16c**（同改 `Gameplay.svelte` 起播与重开附近，`Gameplay.svelte` 串行链上排在它后面）。
**性质**：功能 parity + 观感 parity。**起因**：DEBTS **D215**、**D216**（2026-10-18 leader 审 16b 第一阶段时登记，见 16b 票面「裁定（审第一阶段报告后）」R4）。

## 现象

- **官方**（`pinned-b11b274d`）：
  - `Player.Restart(quickRestart)`（`osu.Game/Screens/Play/Player.cs:769-784`）：停音乐，调 `PrepareLoaderForRestart`，再 `PerformExit` 退回 `PlayerLoader`。
  - 暂停菜单与失败菜单的「重开」是普通重开（`:324`、`:524`）；按住快速重开键是 `Restart(true)`（`:343-355`）；`:1004-1005` 是失败时自动重开（`restartOnFail`，开工时读它由谁打开）。
  - `PlayerLoader` 收到重开（`osu.Game/Screens/Play/PlayerLoader.cs:393-409,570-611`）：播重开音效，清掉旧 Player 重新准备，`hideOverlays = true`。
    - 普通重开照常走内容入场。
    - 快速重开先盖黑层（50 ms 后 5000 ms OutQuint 淡出），内容延迟 500 ms 淡入，返回钮先隐藏。
  - 推进：进场时排的每帧检查一直在跑（`:385-387` 注释），所以重开后不再等 1800 ms。装配完成并就绪后去抖 500 ms 放行；快速重开且内容还没显示时去抖为 0（`:734`）。
  - 快速重开时自动跳过前奏（`:555`）。
  - 快速退出：按住确认后退出游玩（`HotkeyExitOverlay`，开工时读）。
- **本仓**：
  - 暂停菜单的「重开」（`data-testid="pause-restart"`）原地重建 ruleset 与渲染器，不经过任何加载页（`src/screens/Gameplay.svelte` 的 `requestRestart`）。
  - spec 故事 400「原地从 0 重建而非离场再入场」自己标了推论，与官方不符。16b 照它做了，验收 7 锁的是这个行为。
  - `src/settings/keybinds.ts:311-312` 定义了 `quickRetry`（`` ` ``、Ctrl+R）与 `quickExit`（Ctrl+`` ` ``）的绑定，**游玩里没有任何地方读它们**。

## 要建什么

1. **规则表**，逐行带出处：
   - 普通重开与快速重开各自的路径、加载页上看到什么、推进时序；
   - 跳过前奏、浮层隐藏；
   - 重开音效：皮肤查找与默认皮肤的音效来源，照本仓现有的样本解析做法，不取官方资源；
   - 按住快速重开、快速退出的确认（时长、进度显示、松开取消）。
2. 重开改成经过 16b 的过渡屏，普通与快速两支都做。
3. 接上 `quickRetry`、`quickExit` 两个动作。
4. spec 故事 400 按官方改写，在 spec「裁定措辞与官方实现不符，按官方写」一节留痕。16b 的验收 7（重开不出现过渡屏）作废，由本票的验收取代。

## 验收

1. 规则表逐条带出处。
2. 端到端从真实入口：
   - 暂停菜单重开 → 过渡屏出现，装配完成后去抖 500 ms 放行，不再等 1800 ms；
   - 按住快速重开 → 黑层，跳过前奏；
   - 按住快速退出 → 回到选歌页；
   - 拔线各自必须红。
3. 回归：所有触发重开的既有 spec（开工时 grep `pause-restart`、`requestRestart`），以及 16b、16c 的 spec。
4. 视觉循环至少 3 轮：普通重开、快速重开的黑层、按住确认的进度。
5. `npm run check` 退出 0。

## 补记（2026-10-29，leader 审 22e 第一段时）

22e-2b 接上失败时自动重开（PF 默认、开了 Restart 的 SD），走现有的 `requestRestart`，原地重建。本票把重开改成经过渡屏时，这一条照官方是 `Restart(true)`（`Player.cs:1004-1005`），按快速重开处理；接线点见 22e 票面「第一段审查」裁定 2。

## 第一阶段派发（2026-10-30，leader）

- 只读：官方规则表、本仓现状、设计与分段。haiku max，借 leader 工作树只读，笔记写进 `.tmp/16d/`。[brief](../lane-reports-2026-10-01/16d-evidence/seg1-brief.md)。
- 实现等第一阶段审完再定分段与工作树。`Gameplay.svelte` 一次只给一张票改，先后在审查时排。

## 第一阶段审查（2026-10-30，leader）

笔记入库在 [16d-evidence/seg1/](../lane-reports-2026-10-01/16d-evidence/seg1/)：`notes-01-official.txt`（规则表）、`notes-02-local.txt`（本仓现状与会作废的 spec）、`notes-03-design.txt`（设计）。

**leader 核过的**（读官方原文）
- 去抖：`QuickRestart && content.Alpha == 0 ? 0 : 500`（`PlayerLoader.cs:734`）。快速重开时内容已经开始淡入，照样去抖 500 ms。
- 快速重开的画面（`PlayerLoader.cs:586-611`）：
  - 返回钮先藏；
  - 黑层延迟 50 ms 后 5000 ms OutQuint 淡出；
  - 内容延迟 500 ms 后 `FadeInFromZero(500, OutQuint)`；
  - 侧栏与提示卡只在普通重开的分支里淡入。
- 按住松开（`HoldToConfirmContainer.cs:103-114`）：进度先停 200 ms，再回落。
- 按住时压低音量（`HoldToConfirmOverlay.cs:52-61`）：音轨与音效都乘 `1 - progress × finalFillAlpha`，覆盖层不透明度是 `progress × finalFillAlpha`。笔记里少了 `finalFillAlpha`，段 2 照原文补。
- 退出时不淡出：`skipExitTransition` 为真时跳过 `FadeOut(250)`（`Player.cs:1293-1295`）。

**票面订正**
- 「现象」里「快速重开且内容还没显示时去抖为 0」的写法对，但单测 `playerLoaderRules.test.mts:160-168` 锁的是「快速即 0」，段 2 改。
- 自动跳过前奏不在 `PlayerLoader.cs:555`，那里只置标志。实际在 `Player.cs:1176-1177` 与 `SkipOverlay.cs:161-179`：每 200 ms 点一次，直到按钮不可用；第一次检查就不可用则作废。
- 快速重开时侧栏与提示卡不淡入，票面没写，补在这里。

**裁定**
1. D-LIFE：每次重开新建游玩屏，照官方新建 Player（候选 A）。
2. D-MU：
   - 24d 的 MU 回归防的是「同一个时钟上音量曲线还没走完就重开」。每次重开新建游玩屏后，这个前提不存在，竞态的断言落到 `AudioClock` 单测（`AudioClock.test.mts:658-669`）。
   - 端到端那条改写成：重开后旧局的声音停了、新局从头起播。段 3 先读原用例再改，逐条写明理由。
3. D-HOLD：`holdToConfirm.ts` 泛化激活时长，补官方的停 200 ms。官方危险按钮也是同一个容器，42 的松开曲线随之照官方。段 3 复跑 42 的 spec。
4. D-DUCK：照官方压低音量，在 `AudioManager` 里加一个节点。`AudioManager.ts` 在 `lane/28b-2` 手里，放到段 3，排在 28b-2 并入之后。
5. D-SET：激活时长先写死官方缺省 200 ms。设置项（官方 `GeneralSettings.cs:46`）在本票段 3 加，排在 32d、18b 并入之后（`schema.ts`）。
6. D-IDLE：照官方，闲置计时跨重开沿用（过渡屏实例里的 `lastInteraction` 传过去）。
7. D-AUTO：自动跳过的 200 ms 循环做成 `skipOverlayModel.ts` 里的纯函数。
8. D-OPEN：暂停层开着时快速重开键生不生效，段 2 先读官方再定，写进规则表。
9. D-RESULTS：结算页的按住快速重开（`ResultsScreen.cs:217-229`）是同一个动作，归本票。`Results.svelte` 在 `lane/46h` 手里，排在 46h 并入之后。
10. D-SPEC：段 2 的实现方改 spec：
    - 故事 400 照官方改写：重开经过渡屏；普通重开照常入场；快速重开先黑屏、内容延迟淡入、自动跳过前奏；
    - spec「裁定措辞与官方实现不符，按官方写」一节加一条，指向本票。
11. D-SFX：重开音效的两个官方查找名指向资源包，按素材边界不抄；用本仓自起的名字，音效自己合成（照 `hitSounds.ts` 的 `catch-banana-hit` 先例）。
12. D-LEASE：交给段 3 的实现方，按笔记的推荐，不重复取租约。

**分段**
- **段 2**（不开浏览器，haiku max，`lane/16d`）：
  - 纯函数与单测：去抖、黑层、快速重开的内容淡入、返回钮、按住进度（泛化与停 200 ms）、压低量、自动跳过循环；
  - spec 改写；
  - 不接线。
  - 文件 `playerLoaderRules.ts`、`holdToConfirm.ts`、`skipOverlayModel.ts` 不在任何在制分支里。`holdToConfirm.ts` 的接口要兼容现有调用方（`ConfirmDialog.svelte` 在 `lane/28b-2` 手里，不改它）。
- **段 3**（开浏览器）：接线（`Gameplay.svelte`、`PlayerLoader.svelte`、`App.svelte`）、压低音量、设置项、结算页、端到端与拔线、改写会作废的既有 spec、视觉循环 ≥ 3 轮。
  - 前置：22e 并入（失败即重开走快速支）；`Gameplay.svelte` 上 09b、18b、20c、20i、32d 的先后由 leader 排；28b-2、46h、32d 并入。

## 段 2 派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/16d`，起点是集成分支 `07640050`。[brief](../lane-reports-2026-10-01/16d-evidence/seg2-brief.md)。

## 段 2 审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/16d`（`992a0574`）。**先不并入集成分支**：危险确认框（`ConfirmDialog.svelte`）用的同一份按住曲线，松开时照官方多停 200 ms，42 的端到端（`tests/42-confirm-dialog.spec.ts` 的模型曲线与回落段）按旧曲线写。段 3 一起改、一起跑，再并入。证据入库在 [16d-evidence/seg2/](../lane-reports-2026-10-01/16d-evidence/seg2/)，规则表是 `rules.txt`。

**做了什么**
- `playerLoaderRules.ts`：
  - 去抖照官方，进入去抖的那一帧定值；
  - 快速重开的黑层不透明度、内容不透明度、返回钮可见，输入是重开以来的时刻。
- `holdToConfirm.ts`：
  - 激活时长作参数，缺省 500（危险档，`ConfirmDialog` 不传参，按下曲线不变），快速重开、快速退出传 200（`OsuConfigManager.cs:191`）；
  - 松开先停 200 ms，再 200 ms InSine 回落；已触发不回落；
  - 覆盖层不透明度与音量压低都是 `progress × finalFillAlpha`（两个按住覆盖层取缺省 1）。
- `skipOverlayModel.ts`：自动跳过前奏的 200 ms 循环，第一次检查就不可用则作废。
- spec：故事 400 照官方改写；「裁定措辞与官方实现不符，按官方写」一节加一条。

**leader 核过的**
- 读了 `holdToConfirm.ts` 的全部 diff，对照官方：
  - `HoldToConfirmContainer.cs`：激活时长 `:79-82`、按下 `:97`、松开 `:103-114`、`fadeout_delay` `:29`；
  - `OsuConfigManager.cs:191` 的缺省 200。
  - 停住期间再按下，从停住的值接着走，与官方 `BeginConfirm` 读当时的 `progress.Value` 一致。
- 逐文件重跑 4 份单测，都绿：`holdToConfirm` 18、`playerLoaderRules` 36、`skipOverlayModel` 51、`loaderTimeline` 32。
- 读了 spec 的两处改动。

**实现方的读数**（没有逐条重跑）
- 改之前红的消息在 `red-A-*`、`red-B-*`。
- 拔线 M1–M5 都红（`mutations.txt`）：
  - M1：去抖回到「快速即 0」；
  - M2：黑层不等 50 ms；
  - M3：松开不停 200 ms；
  - M4：压低量不乘 `finalFillAlpha`；
  - M5：第一次就不可用时不作废。
- `npm run check` 退出 0，单测 4962/4962。第一次后台跑时 npm 包装进程段错误（exit 139），前台重跑没有复现。
- D-OPEN：暂停层开着时按住快速重开键照样生效。依据是源码推断：暂停只停游戏时钟，不挡快捷键，按住覆盖层不跟游戏时钟走。段 3 的端到端要有一条断言它。

**改了的已有断言**（理由都是裁定 3 与 `PlayerLoader.cs:734`）
- `holdToConfirm`：「中途松开」「pending」改成先停 200 ms；「进度已经到 1」加了不回落的断言。
- `playerLoaderRules`：「快速即 0」换成两条：内容没淡入时 0，已淡入时 500。

**留给段 3 的**
- `gameplayPlayState.ts:250` 的 `canRestartFrom` 现在只认暂停与失败，要加游玩中（按住快速重开），单测 `gameplayPlayState.test.mts:203-207` 跟着改。
- `loaderTimeline.ts:114` 忽略 `quickRestart`，单测 `loaderTimeline.test.mts:265-266` 锁着「等同普通」；`PlayerLoader.svelte:240` 写死 `quickRestart: false`。
- `sinceRestartMs` 的零点取过渡屏恢复的时刻（`PlayerLoader.cs:408`），不取 `Restart()` 的时刻。
- 42 的端到端按新曲线改并复跑；压低音量（等 28b-2）、结算页（等 46h）、设置项（等 32d、18b）、闲置计时、重开音效照第一阶段审查的裁定。

## Comments

> *This was generated by AI during triage.*

### 分诊（2026-11-09）

**结论**：ready-for-agent · bug
**依据**：重开路径与官方不符：官方 `Player.Restart` 先出栈、退回 `PlayerLoader`，每次新建游玩屏（`osu.Game/Screens/Play/Player.cs:769-784`、`PlayerLoader.cs:393-409,549-611`），本仓原地重建，spec 故事 400 的原措辞自己标了「推论」、与官方不符。`quickRetry`、`quickExit` 在改键页可见可设（Q15：全局快捷键全部可重绑），游玩里没有任何地方读它们。核过 `Player.cs`、`PlayerLoader.cs`、`HoldToConfirmContainer.cs`、`HotkeyExitOverlay.cs`、`OsuConfigManager.cs:191`、`ResultsScreen.cs:195-232`、`GlobalActionContainer.cs:172-176`，票面的数字都对得上。

## Agent Brief

**Category:** bug
**Summary:** 重开（暂停与失败菜单的「重试」、按住 `quickRetry`）改成经过过渡屏、每次新建一局，并让 `quickRetry`、`quickExit` 两个动作按住确认后生效。

**Current behavior:**
- 集成分支 `rebuild/lanes-2026-10-01`：
  - 暂停菜单的「重试」（`data-testid="pause-restart"`）与失败菜单的「重试」（`data-testid="fail-retry"`）都调 `requestRestart()`，原地销毁并重建渲染器，不经 `PlayerLoader`。`canRestartFrom` 只认暂停与失败。
  - 过渡屏的推进时序里 `quickRestart` 被忽略：`loaderTimeline` 收下这个选项但等同普通重开，`PlayerLoader` 里写死 `quickRestart: false`。
  - `quickRetry`（`` ` ``、Ctrl+R）、`quickExit`（Ctrl+`` ` ``）绑定在改键页，游玩里没有消费者。
  - `createHoldToConfirm()` 无参：激活固定 500 ms（危险档），松开立即回落。
  - spec 故事 400 仍写「原地从 0 重建而非离场再入场」。
- 分支 `lane/16d`：只含纯函数与 spec 改动，**产品里没有调用方**；接线要用到它们，取用方式（并入或取其内容）由实现方定：
  - `playerLoaderRules`：去抖 `QuickRestart && content.Alpha == 0 ? 0 : 500`；快速重开的黑层不透明度、内容不透明度、返回钮可见，输入是重开以来的时刻。
  - `holdToConfirm`：激活时长作参数（缺省 500，`ConfirmDialog` 不传参；快速支传 200）；松开先停 200 ms 再 200 ms InSine 回落，已触发不回落；覆盖层不透明度与音量压低量都是 `progress × finalFillAlpha`。
  - `skipOverlayModel`：自动跳过前奏的 200 ms 循环，第一次检查就不可用则作废。
  - spec：故事 400 已改写为「重开经过过渡屏」，并在「裁定措辞与官方实现不符，按官方写」一节加了一段「重开经过过渡屏（故事 400）」。
  - 上述单测（`holdToConfirm`、`playerLoaderRules`、`skipOverlayModel`、`loaderTimeline`）在分支上是绿的。`holdToConfirm` 的松开曲线变了，`ConfirmDialog` 共用它，42 号票的 confirm-dialog 端到端 spec 里按旧曲线写的模型曲线与回落段断言会红。
- 同改文件的在制分支：`lane/28b-2`（`AudioManager`，音量压低节点所在）、`lane/32d` 与 `lane/18b`（设置 schema 与设置页，激活时长设置项所在）、`lane/46h`（结算页）、`lane/22e`（失败后自动重开）。这些分支没并入集成分支时，依赖它们的三项（音量压低、激活时长设置项、结算页按住快速重开）等它们并入后再做，其余先做；这三项在验收里各自带「（…并入后）」前缀。

**Desired behavior:**
使行为与官方一致：
1. **经过渡屏、每次新建一局**（官方 `Player.Restart` → `PlayerLoader.OnResuming` → `prepareNewPlayer`）。重开时：先停音乐；播重开音效；浮层隐藏；旧一局的声音停掉，新一局从头起播。
2. **普通重开**（暂停与失败菜单的「重试」）：过渡屏照常入场；装配完成并就绪后去抖 500 ms 放行，不再等首次进场的 1800 ms 推进延迟（官方进场时排的每帧检查在重开后继续跑，`PlayerLoader.cs:385-387`）。
3. **快速重开**（按住 `quickRetry`；失败后自动重开 `restartOnFail`，`Player.cs:1004-1005`，该功能由 22e 提供，22e 未并入时重开入口只需能接受快速参数）：
   - 返回钮先隐藏，500 ms 后恢复；
   - 黑层初始不透明，50 ms 后 5000 ms OutQuint 淡出；
   - 内容延迟 500 ms 后 `FadeInFromZero(500, OutQuint)`；侧栏与提示卡不淡入；
   - 去抖 `QuickRestart && content.Alpha == 0 ? 0 : 500`；
   - 自动跳过前奏：每 200 ms 点一次跳过，直到按钮不可用；
   - 离开旧游玩屏时不做 250 ms 淡出；
   - `sinceRestartMs` 的零点取过渡屏恢复的时刻（`PlayerLoader.cs:408`），不取按键时刻。
4. **按住确认**：`quickRetry` 与 `quickExit` 都按住 `UIHoldActivationDelay`（缺省 200 ms）才触发，按下起算、忽略键盘重复；按住期间覆盖层不透明度 = `progress × finalFillAlpha`，音轨与音效音量乘 `1 − progress × finalFillAlpha`（只压音量，不走低通；压低节点依赖 `AudioManager` 所在分支并入）；松开先停 200 ms 再 200 ms InSine 回落，已触发不回落；触发后撤掉音量调整。危险档（`ConfirmDialog`）仍是 500 ms，松开曲线随之照官方。
5. **快速退出**：按住确认后退出游玩屏回选歌页，不淡出、不重开（`Player.cs:332-341`，`PerformExit(skipTransition: true)`）。
6. **暂停层开着时**，按住 `quickRetry` 照样生效（官方暂停只停游戏时钟，不挡快捷键；这是源码推断，需要端到端断言）。
7. **闲置计时跨重开沿用**：过渡屏判定「就绪」用的闲置时间不因重开归零。
8. **重开音效**：官方 `sampleRestart` 有两个查找名（`PlayerLoader.cs:307`）。`pause-retry-click` 是 stable 皮肤的文件名，官方的旧版皮肤查找会拿它去玩家皮肤里找；`Gameplay/restart` 带资源包路径前缀，不用。本仓照失败音效（`failsound`）的做法：按皮肤文件名 `pause-retry-click` 经现有的皮肤样本解析去找，玩家皮肤有就用皮肤的；没有就用本仓自己合成的默认音。不取官方资源包里的样本，也不自起一个旧版皮肤里不会有的名字。
9. **设置项**（依赖设置 schema 与设置页所在分支并入）：「按住确认的激活时长」（官方 `OsuSetting.UIHoldActivationDelay`，缺省 200，范围 0–500，步长 50，`Overlays/Settings/Sections/UserInterface/GeneralSettings.cs:46`），改动后 `quickRetry`、`quickExit` 的激活时间随之变化。
10. **结算页**（依赖结算页所在分支并入）：按住 `quickRetry` 快速重开并跳过退出淡出（`ResultsScreen.cs:195-232`）。官方 `allowHotkeyRetry` 在结算页由一局游玩屏或一次回放屏打开时为真（`AllowWatchingReplay` 时看 `player is ReplayPlayer`；带 player 且 `AllowRetry` 时恒真），没有 player（从选歌页直接打开已存成绩）时为假。落到本仓：
    - 刚打完一局进入的结算页：快速重开这一局；
    - 看回放之后进入的结算页（回放播完，或失败回放点「前往结算」）：同样响应，快速重开这次回放（走回放入口的过渡屏，该入口本来没有返回钮）；
    - 本仓目前所有结算页都由游玩或回放进入（排行榜点一行是观看，见 21b 的有意偏离）。将来若有不经游玩屏、回放屏直接打开已存成绩的入口，该入口不响应。
11. **浮层与工具栏**（leader 裁定，照官方；第 1 条里「浮层隐藏」的具体内容）：经重开回到过渡屏时，已打开的全局浮层关闭、工具栏隐藏，普通与快速两支都一样。官方 `PlayerLoader.prepareForRestart` 把 `hideOverlays` 置真（`PlayerLoader.cs:570-573`），`OsuGame.cs:1812-1815` 在新屏 `HideOverlaysOnEnter` 为真时关浮层、不 `Toolbar.Show()`。从选歌页第一次进过渡屏时 `hideOverlays` 为假，工具栏照常显示，不变。
    - 工具栏隐藏时屏幕层的界面单位等于 `s1`，所以经重开回到过渡屏的这一支，界面单位用 `--s1`（46c 的缩放单位）；首次进入仍按 `--u`。46c 未并入集成分支时，这一支用本仓现有单位，46c 并入后这一支按 `--s1`。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**Key interfaces:**
- `requestRestart()`（游玩屏）：由原地重建改为经过渡屏，区分普通与快速两支。
- `canRestartFrom`：除暂停、失败外，游玩中也接受按住快速重开；对应单测跟着改。
- `loaderTimeline` 的 `quickRestart` 选项与 `PlayerLoader` 的 `quickRestart`：不再忽略、不再写死 `false`。
- `playerLoaderRules`（去抖、黑层、内容淡入、返回钮）、`holdToConfirm`（激活时长参数、松开停 200 ms）、`skipOverlayModel`（自动跳过循环）：用 `lane/16d` 上已有的，不重写。
- `quickRetry`、`quickExit` 两个 keybind 动作：游玩屏与结算页读它们（键表默认值已在，不必动）。
- 音量压低节点（音轨与音效同乘一个系数），挂在 `AudioManager` 上，与低通总线协调；设置键 `UIHoldActivationDelay`。

**Acceptance criteria:**
- [ ] 暂停菜单点「重试」：出现过渡屏；装配完成并就绪后 500 ms 放行；放行前不再等 1800 ms；新一局从 0 开始、旧一局的声音已停。
- [ ] 失败菜单点「重试」同上。
- [ ] 按住 `quickRetry` 满 200 ms：先全黑，黑层 50 ms 后开始淡出、5000 ms OutQuint；内容 500 ms 后才淡入；侧栏与提示卡不出现；新一局自动跳过前奏；返回钮先隐藏、500 ms 后恢复。
- [ ] 按住期间不满 200 ms 松开：不触发；进度停 200 ms 再 200 ms InSine 回落；覆盖层不透明度按 `progress × finalFillAlpha` 变化。
- [ ] （音量压低节点所在分支并入后）上一条里，音轨与音效音量按 `1 − progress × finalFillAlpha` 随进度降低，回落后恢复；触发后撤掉音量调整。
- [ ] 暂停层开着时按住 `quickRetry`，照样快速重开。
- [ ] 按住 `quickExit` 满 200 ms：退出游玩屏回选歌页，无淡出，不开新一局。
- [ ] （结算页所在分支并入后）刚打完一局进入的结算页，按住 `quickRetry`：快速重开这一局，离开结算页时不淡出。
- [ ] （结算页所在分支并入后）看回放之后进入的结算页（回放播完进入、失败回放点「前往结算」进入各一条），按住 `quickRetry`：快速重开这次回放，不淡出。
- [ ] 重开后过渡屏判定就绪用的闲置时间沿用，不归零。
- [ ] 经重开回到过渡屏（普通与快速两支）：已打开的浮层关闭、工具栏隐藏；从选歌页第一次进过渡屏，工具栏仍显示。拔线：重开时不关浮层、不隐藏工具栏，这条要红。
- [ ] （46c 并入后）经重开回到过渡屏的这一支，界面单位是 `--s1`（1280×720 下左列宽读数等于「320 × 0.9375」，而不是「320 × 0.88867」）；首次进入仍是 `--u`。46c 未并入时不验这一条，只验上一条。
- [ ] 重开时播放重开音效：玩家皮肤带 `pause-retry-click` 时播皮肤的，没有时播本仓合成的默认音；仓库不引入官方资源包的样本，也不出现 `Gameplay/restart` 这个查找名。
- [ ] （设置项条目并入后）设置里能改按住确认的激活时长（默认 200 ms，0–500 ms，步长 50），改后按住确认的激活时间随之变化。
- [ ] `ConfirmDialog` 的松开曲线照官方（先停 200 ms），42 号票的 confirm-dialog 端到端 spec 按新曲线改写后通过。
- [ ] 既有断言「重开不出现过渡屏」「原地重建」的 spec 与单测（含 16b 验收 7）改写成新行为，不留旧行为的断言。24d 的 MU 竞态（同一时钟上音量曲线没走完就重开）所防的前提在新结构下不存在，对应断言改成：重开后旧一局的声音已停、新一局从头起播且不带旧一局的音量曲线状态。
- [ ] spec 故事 400 按官方改写（重开经过过渡屏；普通重开照常入场；快速重开先黑屏、内容延迟淡入、自动跳过前奏），并在 spec「裁定措辞与官方实现不符，按官方写」节有一段「重开经过过渡屏（故事 400）」。
- [ ] 界面改动按 spec「视觉验证不是自动化门禁」走至少三轮截图读图：普通重开、快速重开的黑层、按住确认的进度。
- [ ] `npm run check` 退出 0。

**Out of scope:**
- 失败后自动重开 `restartOnFail` 本身的开关与失败判定（22e）。
- 低通闷声（Q16、`DialogOverlay` 的 duck）：官方按住覆盖层只压音量，不走低通。
- 导出、`.osr`（Q13）；触屏、手柄（Q1）。
- 不取官方资源包里的音效与名字（素材版权边界）。
- 键表默认值与改键页本身。
- 不经游玩屏、回放屏直接打开已存成绩结算页的入口（本仓目前没有）。

承接 DEBTS：D215、D216

- 2026-11-11 leader 关票：并入集成分支 `ae6506c6`。实现方 impl/16d f3fbd227：npm run check 7456/7456；16d spec 14/14 及改写的既有用例共 45/45（--gpu）；视觉三轮 .tmp/16d-shots/20261110-185415、-191837、-194255；impeccable detect 6 个 .svelte 零发现。leader 并入后 check 7456/7456。「经重开回到过渡屏用 --s1」一条按票面在 46c 并入后验。范围外：结算页底栏「重试」仍走首次进场分支（官方 RetryButton 调 player.Restart()），记 needs-triage。

# 16d：重开照官方：经过渡屏、按住快速重开与快速退出（追加票）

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

**代码**：leader 按路径提交在 `lane/16d`（`e635502e`）。**先不并入集成分支**：危险确认框（`ConfirmDialog.svelte`）用的同一份按住曲线，松开时照官方多停 200 ms，42 的端到端（`tests/42-confirm-dialog.spec.ts` 的模型曲线与回落段）按旧曲线写。段 3 一起改、一起跑，再并入。证据入库在 [16d-evidence/seg2/](../lane-reports-2026-10-01/16d-evidence/seg2/)，规则表是 `rules.txt`。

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

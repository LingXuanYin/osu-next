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

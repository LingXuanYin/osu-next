# 22g：自动化类 mod：RX / SO / AT（Ctrl+Enter）/ CN（追加票）

**Status:** done

**阻塞于**：**43m**（2026-10-18 leader 审 43m 第一阶段时补：选歌页的 Ctrl+Enter 由 43m-a 接进键盘调度，与 Enter 走同一条路径到 `startSelected()`，本票在那里接 Autoplay；两张票同改 `src/screens/SongSelect.svelte`，必须串行）。其余无硬阻塞（24b 已关，AP 走的同类接线可复用）。
**性质**：功能 parity（游玩自动化）+ 功能补漏（Autoplay 的产品入口）。**起因**：45 号对账（2026-10-14）查出 spec 故事 61、129、151、152、186、210、261、262、276、484、515 从未开票；DEBTS **D117**。

## 现象

- **面板上没有 RX / SO / AT / CN**：`src/mods/catalogue.ts:1-9` 列了 RX/SO 在「尚未分票」，Autoplay 与 Cinema 连名单都没进。
- **Autoplay 通路在、玩家够不到**：`src/screens/Gameplay.svelte:141-143` 有 `autoplay` 属性；`src/replay/autoplay/` 有四模式生成器与单测（`osu.test.mts:34`、`taiko.test.mts:44`、`catch.test.mts:37`、`mania.test.mts:33`）；但 `src/App.svelte:485` 起的那段 `<Gameplay …>` 从不传 `autoplay`，面板也没有 AT 项，选歌页没有入口。25 号票的「autoplay 四模式各能打出全连」只在单测层成立。
- **Spun Out 的转盘自动完成没有**：`src/modes/osu/OsuRuleset.ts` 的转盘只有手动旋转路径。
- **Relax 没有**：四个 ruleset 都没有自动点击 / 自动长条判定。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Rulesets/Mods/ModRelax.cs` 与 `OsuModRelax` / `TaikoModRelax` / `CatchModRelax`：**四模式的覆盖面不同**（故事 151 写 osu!/taiko/catch，没有 mania——逐类核实）。自动点击具体接管什么、长条判定怎么处理、哪些动作仍由玩家出。
   - `osu.Game.Rulesets.Osu/Mods/OsuModSpunOut.cs`：转盘的自动完成速率与判定影响。
   - `osu.Game/Rulesets/Mods/ModAutoplay.cs` 与四个 `*ModAutoplay`：`Ranked` / 分数倍率 / 与 Cinema 的关系。
   - `osu.Game/Screens/Select/SoloSongSelect.cs:106,171`：Ctrl+Enter 取 `GetAutoplayMod()` 的那条路径（键盘语义、是否吃修饰键）。
2. **Autoplay 的产品入口**（故事 210、261、262、484）：
   - `App.svelte` 的游玩屏幕路由多传一个 `autoplay` 标志；来源是面板的 AT 项或选歌页的 Ctrl+Enter。
   - 选歌页快捷键走改键表（`src/settings/keybinds.ts`），Ctrl+Enter 若官方是特判（`Carousel.cs:463-475` 有「按精确修饰键匹配会被忽略」的先例），本票按官方照做并在票面写明。
   - 端到端必须**从真实入口点到**（首页 → 选歌 → Ctrl+Enter → 游玩），不能只从 `Gameplay` 属性注入。
4. **RX / SO / AT / CN 进面板**，带官方倍率与互斥（AT 与其余自动化类、CN 与 AT）。面板项与实效同期。
5. **SO 的自动转盘**：`OsuRuleset` 加自动完成路径，判定结果与手动一致但由 mod 驱动。
6. **RX**：四个模式的自动点击。与 **24b 的 AP（Autopilot）**互补而非重复——AP 接管光标、RX 接管点击。

## 验收条件

1. 规则表逐条带出处，含四模式覆盖面差异。
3. 单测：RX 自动点击在四个模式各打出一局可判定结果；SO 的转盘自动完成到 100%。拔线必须红。
4. 回归：`tests/24b-challenge-mods.spec.ts`（AP 的同类接线）、`tests/gameplay-four-modes.spec.ts`、选歌页 spec；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：Autoplay 局里的画面。

## 红线 / 约束

- port 块：**42220**。
- `App.svelte` 与 `SongSelect.svelte` 分别归「第 6 组」与「第 3 组」串行链（`CLAUDE.md` 与 37b 票面的约定），开工前与持有它们的票串行。
- 面板不得出现可勾选但无效的 mod。

## 范围追加（2026-10-18，leader 审 16b 第一阶段时，DEBTS D211）

16b 的过渡屏已经交付，autoplay 的**入口**仍在本票。16b 只留了接缝：`PlayContext.autoplay?` 原样传给 `Gameplay`，过渡屏只读 `mods`（16b 票面「裁定（审第一阶段报告后）」第 8 条）。本票要补：

1. Ctrl+Enter 照官方先把 Autoplay 追加进 `mods` 再进入（`osu.Game/Screens/Select/SoloSongSelect.cs:97-127`）。本仓的入口是 43m-a 的 `startSelected()`。当前 ruleset 没有 autoplay mod 时发通知、不进入（`NotificationsStrings.cs:45`）。
2. 两种改法二选一，开工时按本仓约定定：只往 `mods` 里加 AT（于是过渡屏的 mod 展示天然带上它），或另传 `autoplay`。两种都不得让 `mods` 与实际游玩不一致。
3. **16b 验收 1 里「autoplay 入口先出现过渡屏再进入游玩」那条端到端，由本票补**。16b 已标 PARTIAL。

## 范围追加（2026-10-27，leader，DEBTS D296）

- 接上 AT 的入口之后，补 46g 留下的一条端到端：autoplay 一局进结算页，准确率圈与评级字母第一帧就是终态（不播入场时间线，官方 `ResultsScreen.cs:184-187`）。
- 对应的拔线：副本里让 autoplay 局也播时间线，这条要红。

## 更正（2026-10-29，leader，审 22k 第一阶段时）

- 「要建什么」第 6 条「RX：四个模式的自动点击」不对。各模式的 Relax 语义不同，开工时逐个回源；已核的一个：taiko 的 `TaikoModRelax.cs:12-36` 只是任何一个键都能打咚咔、摇铃不用交替，不自动击打。spec 故事 61（taiko Relax）仍归本票（22k 票面第 5 条）。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `8f0086fe`。impl/22g 71b45572；leader 在合并树上 npm run check 8521/8521。实现方：22g spec 5 条 + 16b-loader-flow :303 --gpu 全过；RX 状态机（osu / taiko / catch）、SO 转盘、RX 星级 oracle 单测；视觉三轮；impeccable []。已知偏离：RX（osu / catch）要等第一次指针事件才知道指针位置（浏览器拿不到初始指针坐标）。HUD 数字停在 0 是 07b 计数器每帧重启滚动的缺陷，在 impl/39i a9ed05ab 修，随 39i 并入。osu 转盘光标旋转没按游玩速率缩放（SpinnerRotationTracker.cs:106-107）；catch 缺 AS 的 Ranked 标记。

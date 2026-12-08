// 22g 号票：自动化类 mod——Autoplay（AT）、Cinema（CN，298）、Relax（RX）、Spun Out（SO）的目录条目、模式覆盖面与互斥，
// 以及官方规则表。Autopilot（AP）早已在 `challengeCatalogue.ts`（24b），不在这里。
//
// 规则表，逐行带出处（`git show pinned-b11b274d:<path>` 逐条核对，2026-11-11；`osu.Game*` 前缀省略 `osu.Game.Rulesets.`）：
//
// ── AT（Autoplay）──────────────────────────────────────────────────────────────────────────────
//   · 名字 / 缩写 / 类型：`Mods/ModAutoplay.cs:16-19`（Autoplay、AT、Automation）。`UserPlayable => false`（`:22`）：这一局不提交、不算成绩。
//   · 四个模式都有：`OsuRuleset.cs:198`、`TaikoRuleset.cs:170`、`CatchRuleset.cs:146`、`ManiaRuleset.cs:288`（都是 `MultiMod(Autoplay, Cinema)` 的第一个，CN 见下）。
//   · 互斥：基类 `ModAutoplay.cs:26` = Cinema、RX、AS（`ModAdaptiveSpeed`）、TouchDevice；osu 再加 AP、SO、AL、SG（`OsuModAutoplay.cs:15`，另有
//     Magnetised、Repel，本仓没有）；taiko 再加 SG（`TaikoModAutoplay.cs:18`）；catch 再加 MovingFast（`CatchModAutoplay.cs:15`，本仓没有）；mania 没有额外项。
//     反方向：`ModRelax.cs:16`、`OsuModAutopilot.cs:29-34`、`OsuModSpunOut.cs:23`、`InputBlockingMod.cs:24`（AL、SG 的基类）、`TaikoModSingleTap.cs:33`、
//     `ModAdaptiveSpeed.cs:39` 也都列了它，所以是对称的。NF、SD、PF 与 AT 不互斥（`ModFailCondition.cs:14`、`ModNoFail.cs:21` 列的是 Cinema，不是 Autoplay）。
//   · 倍率 1.0：`Scoring/OsuScoreMultiplierCalculatorV2.cs` 等没有 Autoplay 项（`modScoreMultiplier.ts` 已按此，11 号票）。Ranked：基类 `Mod.cs:117` false，AT 无覆写。
//   · 进入方式：选歌页 Ctrl+Enter（见下），或面板里选它。**官方 `SoloSongSelect.createPlayer`（`:129-145`）看的是 mods 里有没有「会造回放」的 mod：有就换 `ReplayPlayer`**——
//     所以「选了 AT」与「Ctrl+Enter」是同一条路径，开局的 mods 里都有 AT，本仓由 `App.svelte` 的 `beginPlay` 按 mods 里有没有 AT 或 CN（`hasAutoplayMod`）决定是不是 autoplay 局。
//   · 结算页：autoplay 的成绩不播入场时间线（`Screens/Ranking/ResultsScreen.cs:184-187`，46g 已做，`App.svelte` 的 `playTimeline`）。
//
// ── Ctrl+Enter ────────────────────────────────────────────────────────────────────────────────
//   · `Screens/Select/SoloSongSelect.cs:97-127`（`OnStart`）：已经有加载页就忽略（`:99`）；记下开局前的 mods（`:101`）；Ctrl 按着时取当前 ruleset 的 Autoplay mod
//     （`:104-106`，`Ruleset.GetAutoplayMod()` = `CreateMod<ModAutoplay>()`，`Ruleset.cs:209`，`AllMods` 里第一个 `is ModAutoplay` 的：`MultiMod` 里 Autoplay 排在 Cinema 前，所以取到的是 Autoplay）；
//     没有就发通知 `NoAutoplayMod`（`:108-114`，`NotificationsStrings.cs:45`）并**不进入**；有就 `Mods.Append(autoInstance)`，不兼容的先去掉再追加（`:117-122`，
//     `ModUtils.CheckCompatibleSet` 把所有出现在别人 `IncompatibleMods` 里的挑出来 `ModUtils.cs:74-87`），AT 自己重新追加在末尾。
//     离开游玩回到选歌页时还原成开局前的 mods（`:156-179` 的 `revertMods`）：Ctrl+Enter 不改变选歌页上的选中。
//   · 键盘语义：Ctrl 是「按着」的状态判断（`:104`），不是改键表里的一个动作；Enter 本身的开局路径与普通开局相同（`startSelected()`，43m-a）。
//     本仓四个模式都有 AT，所以「没有 Autoplay mod」的通知分支只在目录里没有 AT 时触发，`withAutoplayMod` 返回 `null`。
//
// ── RX（Relax）─────────────────────────────────────────────────────────────────────────────────
//   · 名字 / 缩写 / 类型：`Mods/ModRelax.cs:12-15`（Relax、RX、Automation）；基类互斥 AT（`:16`）。倍率 0.1（`Scoring/OsuScoreMultiplierCalculatorV2.cs:74`、
//     `TaikoScoreMultiplierCalculator.cs:54`、`CatchScoreMultiplierCalculator.cs:50`；mania 无）。Ranked：无覆写，false。
//   · **三个模式，三种语义**（mania 没有 Relax：`ManiaRuleset.cs:285-289` 的自动化栏只有 Autoplay/Cinema）：
//     - osu!（`Osu/Mods/OsuModRelax.cs`）：玩家只管光标，点击由 mod 出。`AllowGameplayInputs = false`（`:70`）关掉左右键的映射（烟雾键保留，本仓没有烟雾）。
//       每帧（`Update`，`:73-156`）扫存活物件：未到 `StartTime − RELAX_LENIENCY`（12 ms，`:31`）就停（`:86-87`）；已命中或过了结束时刻的跳过（`:90-91`）；
//       圆圈——光标在圆内且 `HitWindows.CanBeHit(time − StartTime)`（`:124-131`，`CanBeHit(t) = t <= WindowFor(最低成功判定)`，`HitWindows.cs:109`）就要点击（`requiresHit`）；
//       滑条——头没命中先按圆圈处理（`:101-102`，「2B」谱面），光标在跟随圈内（`IsMouseInFollowArea(tracking)`）就要按住（`:104`）；转盘——`SpinsRequired > 0` 就要按住（`:108`）。
//       要点击：先松再按（`:113-117`），左右键轮流（`wasLeft`，`:148-149`）；要按住就按下；不再需要且按下已超过 `KEY_UP_DELAY`（50 ms，`Replays/AutoGenerator.cs:17`）才松开（`:119-122`）。
//       互斥：AT（基类）、AP、AL、SG（`:25-26`，另有 Magnetised，本仓没有）；与 SO 不互斥。
//       回放里不再自己点（`hasReplay && !legacyReplay` 直接返回，`:75-76`）：点击已经记在回放帧里。
//     - taiko（`Taiko/Mods/TaikoModRelax.cs`，spec 故事 61）：**不自动击打**。只放宽两件事：任何一个键都能打咚与咔（`hit.HitActions = allActions`，`:27-29`），
//       摇铃不用交替（`swell.MustAlternate = false`，`:31-33`）。打击时机仍要玩家自己掌握。互斥：AT（基类）、SG（`:17`）。
//     - catch（`Catch/Mods/CatchModRelax.cs`）：「用鼠标控制接盘」（`:22`）。没有回放时挂一个覆盖全屏的 `MouseInputHelper`（`:35-39`）：鼠标横坐标 / 接盘区宽度 × 512
//       直接设为接盘位置（`:62-65`，`SetCatcherPosition` 夹到 [0, 512]）；键盘的左右移动与冲刺被它吃掉（`:55-60`）。互斥：AT（基类）、MovingFast（`:24`，本仓没有）。
//   · 星级：RX 会改 osu! 的 Aim（`Osu/Difficulty/Skills/Aim.cs:111-115`）、Speed（`Speed.cs:41-42`）、Reading（`Reading.cs:61-62`）、Flashlight（`Flashlight.cs:67-68`），
//     与 taiko 的 `isRelax`（`Taiko/Difficulty/TaikoDifficultyCalculator.cs:46,220,222`）。本仓在 `src/difficulty/` 接上，由 oracle 验收（`difficulty/oracle.test.mts`）。
//
// ── SO（Spun Out）──────────────────────────────────────────────────────────────────────────────
//   · `Osu/Mods/OsuModSpunOut.cs:18-24`：Spun Out、SO、Automation，只在 osu!（`OsuRuleset.cs:201`）；倍率 0.95（`Scoring/OsuScoreMultiplierCalculatorV2.cs:76`；V1 是 0.9，只做 V2，见 `modScoreMultiplier.ts` 头注释）。
//     `Ranked => UsesDefaultConfiguration`（`:24`，没有设置，恒真）。互斥：AT、AP（`:23`，另有 TargetPractice，本仓没有）。
//   · 行为（`:26-54`）：转盘不再处理玩家输入（`HandleUserInput = false`，`:30`），每帧 `Tracking = IsSpinnableTime`（`:39`，转盘时间窗内就在转），
//     转速 = `1.01 × SpinsRequired / Duration` 圈每毫秒（`:50-52`，乘 1.01 保证转得够），按**不受速率影响的**墙钟时间推进（`:48`）；
//     `AddRotation` 内部再乘真实游玩速率（`SpinnerRotationTracker.cs:106-107`），于是整段转盘累计的旋转量恒为 `1.01 × SpinsRequired × 360°`，与 DT/HT 无关。
//     判定结果与手转一致（旋转量走同一份 `SpinnerSpinHistory`，`:110`）；转够 → Great。
//
// ── CN（Cinema）──────────────────────────────────────────────────────────────────────────────────
//   · 官方 `ModCinema`（`Mods/ModCinema.cs:26-55`）继承 `ModAutoplay`：名字 / 缩写 Cinema、CN（`:28-29`），类型取基类 Automation（`ModAutoplay.cs:19`）。
//     四个模式都有：自动化栏首项 `MultiMod(Autoplay, Cinema)`（`OsuRuleset.cs:198`、`TaikoRuleset.cs:170`、`CatchRuleset.cs:146`、`ManiaRuleset.cs:288`），
//     面板把 `MultiMod` 展开成各自的卡片（`Overlays/Mods/ModSelectOverlay.cs:354` 的 `ModUtils.FlattenMod`），AT 排在 CN 前。
//   · 效果：游玩区隐藏、打击音照发（`:15-24`）+ HUD 隐藏并锁定、皮肤的游玩区层隐藏（`:35-41`）+ 背景与故事板无视用户的压暗与模糊（`:45-46`）
//     + 隐藏休息层与回放浮层（`:48-49`）+ 不会失败（`:52`，`failMods.ts` 的 `case 'CN'`）。实现在 `Gameplay.svelte`（`cinemaOn` 来自 mods 里有没有 CN）。
//   · 互斥（官方用 `type.IsInstanceOfType(mod)` 判，`ModUtils.cs:76-84`；CN 是 `ModAutoplay` 的子类，凡列了 `ModAutoplay` 的也挡 CN）：
//     基类 `ModAutoplay.cs:26`（Cinema、RX、AS、TouchDevice）+ `ModCinema.cs:33`（Autoplay、NoFail、`ModFailCondition`）；
//     `ModNoFail.cs:21`、`ModFailCondition.cs:14` 反向列 Cinema，SD、PF、AC 都是 `ModFailCondition` 的子类（`ModSuddenDeath.cs:14`、`ModPerfect.cs:14`、
//     `ModAccuracyChallenge.cs:21`），所以 CN 与 NF、SD、PF、AC 全互斥——这是 CN 与 AT 唯一的规则差别。
//     osu 再加 AP、SO、AL、SG（`OsuModCinema.cs:16`，另有 Magnetised、Repel，本仓没有；`InputBlockingMod.cs:24` 反向列 `OsuModCinema`）；
//     taiko 再加 SG（`TaikoModCinema.cs:19`，`TaikoModSingleTap.cs:33` 反向）；catch 只有 MovingFast（`CatchModCinema.cs:16`，本仓没有）；mania 没有额外项。
//   · 倍率 1.0（`modScoreMultiplier.ts` 的 Cinema 注释）；Ranked：`ModCinema.cs` 没有覆写，取基类 false（`Mod.cs:117`）。`RestartOnFail => false`（`:54`）。
//   · 开局：mods 里有 AT 或 CN 都是 autoplay 局（`hasAutoplayMod`，官方 `OfType<ModAutoplay>()`：`SoloSongSelect.cs:133`、`ReplayPlayer.cs:44`），
//     不写成绩、不记最近游玩。Ctrl+Enter 追加的是 AT（`Ruleset.GetAutoplayMod()` 取第一个 `is ModAutoplay` 的）；已选 CN 时 CN 与 AT 互斥、双双被去掉再追加 AT，
//     开出来是普通 Autoplay（`SoloSongSelect.cs:117-120`）。
//
// 数据形状与 `challengeCatalogue.ts` 的 `CHALLENGE_MODS` 一致（`CoreModDef`）。面板顺序照官方自动化栏：osu! AT、CN、RX、AP、SO（`OsuRuleset.cs:198-201`），
// 所以 AT、CN、RX 排在 AP 之前、SO 在 AP 之后；`challengeCatalogue.ts` 按这个次序拼 `CHALLENGE_MODS`。

import type { RulesetId } from '../beatmap/types.ts'
import type { CoreModDef } from './catalogue.ts'

export const AUTOPLAY_ACRONYM = 'AT'
export const CINEMA_ACRONYM = 'CN'

export const AUTOPLAY_DEF: CoreModDef = { acronym: 'AT', name: 'Autoplay', type: 'Automation', classicHotkey: null }
export const CINEMA_DEF: CoreModDef = { acronym: 'CN', name: 'Cinema', type: 'Automation', classicHotkey: null }
export const RELAX_DEF: CoreModDef = { acronym: 'RX', name: 'Relax', type: 'Automation', classicHotkey: null }
export const SPUN_OUT_DEF: CoreModDef = { acronym: 'SO', name: 'Spun Out', type: 'Automation', classicHotkey: null }

/** 模式覆盖面：AT、CN 四个模式；RX 没有 mania（`ManiaRuleset.cs:285-289`）；SO 只有 osu!（`OsuRuleset.cs:201`）。 */
export const AUTOMATION_COVERAGE: Readonly<Record<string, readonly RulesetId[]>> = {
  AT: ['osu', 'taiko', 'catch', 'mania'],
  CN: ['osu', 'taiko', 'catch', 'mania'],
  RX: ['osu', 'taiko', 'catch'],
  SO: ['osu'],
}

/**
 * 自动化类的互斥对（无序），按模式。写成两两成对而不是大组：RX 与 SO 可以同时开，而 AP 与它们各自的关系不同，装不进「同组任意一个」的语义。
 * 出处见头注释；本仓没有的伙伴（Magnetised、Repel、TargetPractice、MovingFast、TouchDevice）不出现。
 */
export function automationExclusionGroupsForRuleset(mode: RulesetId): readonly (readonly string[])[] {
  const groups: (readonly string[])[] = [['AT', 'RX'], ['AT', 'AS']]
  // CN 的对子（四个模式）。不并进 `catalogue.ts` 的 `['NF','SD','PF']` 组：组内任意两个互斥，而 AC 不在那组（AC 与 SD 不互斥），统一成对写。
  groups.push(['AT', 'CN'], ['CN', 'RX'], ['CN', 'AS'], ['CN', 'NF'], ['CN', 'SD'], ['CN', 'PF'], ['CN', 'AC'])
  if (mode === 'osu') groups.push(['AT', 'AP'], ['AT', 'SO'], ['AT', 'AL'], ['AT', 'SG'], ['RX', 'AP'], ['RX', 'AL'], ['RX', 'SG'], ['AP', 'SO'])
  if (mode === 'osu') groups.push(['CN', 'AP'], ['CN', 'SO'], ['CN', 'AL'], ['CN', 'SG'])
  if (mode === 'taiko') groups.push(['AT', 'SG'], ['RX', 'SG'], ['CN', 'SG'])
  // #158：catch 的 Rotten Fruits 与 AT、CN 互斥（`CatchModRottenFruits.cs:28`；反向 `CatchModAutoplay.cs:15`、`CatchModCinema.cs:16`，tag 2026.1204.0-tachyon）。
  if (mode === 'catch') groups.push(['AT', 'RF'], ['CN', 'RF'])
  return groups
}

/** mods 里有没有「会造回放」的 mod（AT 或 CN）：有就是 autoplay 局。官方 `OfType<ModAutoplay>()`（`ReplayPlayer.cs:44`、`SoloSongSelect.cs:133`），CN 是 `ModAutoplay` 的子类。 */
export function hasAutoplayMod(mods: readonly string[]): boolean {
  return mods.includes(AUTOPLAY_ACRONYM) || mods.includes(CINEMA_ACRONYM)
}

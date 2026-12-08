// 22 号票核心 mod 集：本轮面板只暴露"真的接了线、有实际效果"的 mod——HR/EZ（谱面属性 bake）、
// DT/HT/NC/DC（时钟速率），以及 22h 号票的 HD/FL/CO/FI（可见性：22h-1 的规则模块 + 22h-2 的四个
// 渲染器接线）。22 号票的规则"面板中不存在可勾选但无效的 mod"（`22-mods-core.md:33`，302 的例外见下），因此本目录**不**照抄
// `.scratch/rebuild/drafts/05-mods.md` §1 列出的完整核心集（写这段话时 RX/SO/MR/RD 等都还没有实现）——
// 那些 mod 在这个批次里没有任何实现（没有自动化判定、没有谱面变换），摆进面板会立刻
// 违反上面那条硬约束。它们的落地是后续票的范围（23 号票：变速深度；24 号票：挑战/输入限制类；
// 22g 号票：RX/SO/AT，见 `automationMods.ts`）。NF、SD、PF 由 22e 号票接住（失败挂钩在 `failMods.ts`）。
// 22f 号票接住 DA、MR、RD（谱面变换：属性在 `applyModsToBeatmap.ts`，位置与列与咚咔在各模式的 `loadBeatmap`；设置在 `modSettingRules.ts`）。
//
// 数据形状部分借鉴 05 号草稿 §2.1/§2.2 的"按 ruleset 分桶、acronym 只在桶内唯一"两级查找原则，
// 但字段集合按本票实际交付收窄（不含 settings/scoreMultiplier——scoreMultiplier 已经是
// 11 号票 `modScoreMultiplier.ts` 的范围，本目录不重复定义）。
// 43j（leader 裁定 2026-10-14 第 3 条）补上 `Ranked`：见下面 `MOD_RANKED`——它是**按 (mod, 模式) 查的
// 独立表**，不是 `CoreModDef` 上的字段，理由写在那一节。
//
// 出处（HR/EZ/DT/HT/NC/DC 的官方类，`git show pinned-b11b274d:<path>` 已逐条核对）：
//   - `osu.Game/Rulesets/Mods/{ModHardRock,ModEasy}.cs`（基础 IncompatibleMods：HR↔EZ↔DA）
//   - `osu.Game.Rulesets.Osu/Mods/OsuModHardRock.cs`（额外 `IncompatibleMods` 含 ModMirror——
//     本目录不实现 Mirror，因此不需要登记这条）
//   - 官方 DT/NC 互斥、HT/DC 互斥、且这一整簇（DT/NC/HT/DC）两两互斥——`ModRateAdjust`/
//     `ModDaycore`/`ModNightcore` 的 `IncompatibleMods` 链式声明
//   - `osu.Game/Overlays/Mods/Input/ClassicModHotkeyHandler.cs`（`mod_type_lookup`）：
//     Q=EZ, W=NF, A=HR, E=HT/DC, D=DT/NC, S=SD/PF（22e 号票补 W、S；其余键见下面各条目）
//
// 302：mania 的 Dual Stages（DS）与 1K–10K 进面板，是上面那条规则的**例外**（`22-mods-core.md:33` 已加一句注）。官方（pinned-b11b274d）它们是普通可选的
// 转换类 mod：`ManiaModDualStages.cs:23-34`、`ManiaKeyMod.cs:19-28` 在 `IsForCurrentRuleset` 时早退，本仓不做跨模式转谱（决策地图 Q4），
// 所以它们**不改谱面**。有两处与「选中后对原生谱面零影响」的说法不符，照官方做：
//   · 键位的倍率：`ManiaScoreMultiplierCalculator.cs:52-61` 对 `ManiaModKey1…10` 挂 `keyModMultiplier`，没有 `IsForCurrentRuleset` 判断，新分数为 0.9
//     （`:103`、`:119`；本仓 `src/scoring/modScoreMultiplier.ts` 已照做）。选中键位会改总分倍率；DS 没有倍率。
//   · Ranked：`ManiaModKey1`、`Key2`、`Key3`、`Key10` 覆写为 false（`:17`），`Key4`–`Key9` 沿用 `UsesDefaultConfiguration`（真）；见 `MOD_RANKED`。

import type { RulesetId } from '../beatmap/types.ts'
// 23b 号票：Wind Up / Wind Down / Adaptive Speed——`rateModDefs.ts` 头注释写明是"提案，不是接线"，
// 这里是那份提案真正被合并进面板的地方（票面第 4 条"接进 mod 面板的互斥组"）。三者在 23b 号票里
// 已经从死代码变成真的驱动时钟/HitEvent.gameplayRate 的 mod（见 `src/screens/Gameplay.svelte`
// "23b 号票接线"一节），合入前提"面板中不存在可勾选但无效的 mod"到这里才成立。
import { WIND_UP_DEF, WIND_DOWN_DEF, ADAPTIVE_SPEED_DEF, EXPANDED_RATE_EXCLUSION_GROUP } from './rateModDefs.ts'

export type ModType = 'DifficultyReduction' | 'DifficultyIncrease' | 'Automation' | 'Conversion' | 'Fun' | 'System'

/** 官方 `ModType` 的枚举次序（`osu.Game/Rulesets/Mods/ModType.cs:8-13`）：`AsOrdered` 与 `Ruleset.AllMods` 都按它排；注意 Conversion 在 Automation 之前，与面板的列序不同。 */
export const MOD_TYPE_ENUM_ORDER: readonly ModType[] = ['DifficultyReduction', 'DifficultyIncrease', 'Conversion', 'Automation', 'Fun', 'System']

export interface CoreModDef {
  readonly acronym: string
  readonly name: string
  readonly type: ModType
  /** 官方 `ClassicModHotkeyHandler.mod_type_lookup` 里对应的键——`null` 表示这个 mod 在 Classic
   *  风格下没有映射（各条目见 `CORE_MODS`）。 */
  readonly classicHotkey: string | null
}

/** 面板渲染这三十五个已接线的核心 mod（数目与各票增量的断言见 `catalogue.test.mts`；22k 的执行层见下方 22k 一段）。NF、SD、PF 由 22e 号票接住：失败否决与条件挂在 `failMods.ts` 的 `attachFailMods`（官方出处见该文件），
 *  倍率见 `modScoreMultiplier.ts`（NF 0.5；SD、PF 无表项即 1.0）。22e 之前的十三个中，前六个（HR/EZ/DT/HT/NC/DC）每一个都已经被 `applyModsToBeatmap.ts`（HR/EZ）或
 *  `difficulty/rateMods.ts`（DT/HT/NC/DC，只读消费，不在本票范围内修改）接住；WU/WD/AS 由 23b 号票接住，
 *  见 `src/screens/Gameplay.svelte`；FI/HD/CO/FL 由 22h 号票接住：渲染经 `Gameplay.svelte` 的 `effectiveMods`
 *  进入 `src/modes/shared/visibilityWiring.ts`（22h-2）。FI、CO 只在 mania 出现，见 `coreModsForRuleset`。
 *
 *  22h 四项的官方出处（`git show pinned-b11b274d:<path>`，2026-10-18 重读）：
 *    HD  `osu.Game/Rulesets/Mods/ModHidden.cs:14,16`（Acronym、Type）；四个模式的子类都继承它，不覆写名称与类型
 *    FL  `osu.Game/Rulesets/Mods/ModFlashlight.cs:33-36`（Name、Acronym、Type）
 *    FI  `osu.Game.Rulesets.Mania/Mods/ManiaModFadeIn.cs:15-16`（`ManiaModHidden` 的子类，只换遮罩方向）
 *    CO  `osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs:17-18`（`ManiaModWithPlayfieldCover : ModHidden`，`:17`）
 *    面板顺序：`osu.Game.Rulesets.Mania/ManiaRuleset.cs:255` 的 `MultiMod(FI, HD, CO)`，FL 另在 `:256`；
 *    osu!（`OsuRuleset.cs:178-179`）、taiko（`:151-152`）、catch（`:130-131`）都是 HD 先于 FL。
 *    classic 热键：`ClassicModHotkeyHandler.cs:27`（F ⇒ `ModHidden`）、`:28`（G ⇒ `ModFlashlight`）。
 *    于是 FI、HD、CO 同落 F、FL 独占 G（F 组内按面板顺序循环）。
 *
 *  22k 号票（taiko 与 mania 的专属 mod）：执行层各在一处——HO、IN 是转谱之后的物件变换（`modes/mania/holdConversionMods.ts`，`ManiaRuleset.loadBeatmap` 调用），
 *  NR 是尾判定的一条分支（`ManiaRuleset.passivePass`），SW 是 taiko 转谱之后的咚咔互换（`modes/taiko/taikoSwap.ts`，复用 22f 的 `setTaikoHitType`），
 *  CS 是纯显示（mania：`scrollAlgorithm.ts` 的恒速分支；taiko：`convert.ts` 的统一滚速）。类型与顺序照官方 `GetModsFor`：
 *  NR 是 DifficultyReduction、排在 EZ、NF、HT/DC 之后（`ManiaRuleset.cs:233-239`）；HO、IN、CS、SW 是 Conversion，mania 栏的顺序是 IN、CS、HO
 *  （`ManiaRuleset.cs:251-261`），taiko 栏有 SW、CS（`TaikoRuleset.cs:129-155`）。这五个在 `ClassicModHotkeyHandler.cs:17-27` 的热键表里都没有键。
 *
 *  22e 号票（NF、SD、PF）的顺序与键位照官方：`osu.Game.Rulesets.Osu/OsuRuleset.cs:165-182` 的 `GetModsFor`
 *  （减难 EZ、NF、HT/DC；加难 HR、SD/PF、DT/NC……），经典热键 W=NF（`ClassicModHotkeyHandler.cs:22`），
 *  S=SD/PF（`:25`，同键循环）。 */
export const CORE_MODS: readonly CoreModDef[] = [
  { acronym: 'EZ', name: 'Easy', type: 'DifficultyReduction', classicHotkey: 'Q' },
  { acronym: 'NF', name: 'No Fail', type: 'DifficultyReduction', classicHotkey: 'W' },
  { acronym: 'HT', name: 'Half Time', type: 'DifficultyReduction', classicHotkey: 'E' },
  { acronym: 'DC', name: 'Daycore', type: 'DifficultyReduction', classicHotkey: 'E' },
  { acronym: 'NR', name: 'No Release', type: 'DifficultyReduction', classicHotkey: null },
  { acronym: 'HR', name: 'Hard Rock', type: 'DifficultyIncrease', classicHotkey: 'A' },
  { acronym: 'SD', name: 'Sudden Death', type: 'DifficultyIncrease', classicHotkey: 'S' },
  { acronym: 'PF', name: 'Perfect', type: 'DifficultyIncrease', classicHotkey: 'S' },
  { acronym: 'DT', name: 'Double Time', type: 'DifficultyIncrease', classicHotkey: 'D' },
  { acronym: 'NC', name: 'Nightcore', type: 'DifficultyIncrease', classicHotkey: 'D' },
  { acronym: 'FI', name: 'Fade In', type: 'DifficultyIncrease', classicHotkey: 'F' },
  { acronym: 'HD', name: 'Hidden', type: 'DifficultyIncrease', classicHotkey: 'F' },
  { acronym: 'CO', name: 'Cover', type: 'DifficultyIncrease', classicHotkey: 'F' },
  { acronym: 'FL', name: 'Flashlight', type: 'DifficultyIncrease', classicHotkey: 'G' },
  { acronym: 'DA', name: 'Difficulty Adjust', type: 'Conversion', classicHotkey: null },
  { acronym: 'RD', name: 'Random', type: 'Conversion', classicHotkey: null },
  { acronym: 'MR', name: 'Mirror', type: 'Conversion', classicHotkey: null },
  { acronym: 'SW', name: 'Swap', type: 'Conversion', classicHotkey: null },
  { acronym: 'IN', name: 'Invert', type: 'Conversion', classicHotkey: null },
  { acronym: 'CS', name: 'Constant Speed', type: 'Conversion', classicHotkey: null },
  { acronym: 'HO', name: 'Hold Off', type: 'Conversion', classicHotkey: null },
  // 302：mania 独有（`ManiaRuleset.cs` 的 `GetModsFor(Conversion)`）。
  { acronym: 'DS', name: 'Dual Stages', type: 'Conversion', classicHotkey: null },
  { acronym: '1K', name: 'One Key', type: 'Conversion', classicHotkey: null },
  { acronym: '2K', name: 'Two Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '3K', name: 'Three Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '4K', name: 'Four Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '5K', name: 'Five Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '6K', name: 'Six Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '7K', name: 'Seven Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '8K', name: 'Eight Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '9K', name: 'Nine Keys', type: 'Conversion', classicHotkey: null },
  { acronym: '10K', name: 'Ten Keys', type: 'Conversion', classicHotkey: null },
  // #158：catch 的 Rotten Fruits（`CatchModRottenFruits.cs:24-29`，tag 2026.1204.0-tachyon，ppy/osu #37065）。只在 catch（`CatchRuleset.cs:161`）；
  // 执行层：判定取反与冲刺清空在 `modes/catch/CatchRuleset.ts`，换色、弹出动画、不放盘不发光、Fail 残影在 `CatchPlayfieldRenderer.ts`，
  // 难度在 `difficulty/catch/calculator.ts`。与 AT、CN 的互斥在 `automationMods.ts`；面板位置在 `panelOrder.ts`。
  { acronym: 'RF', name: 'Rotten Fruits', type: 'Conversion', classicHotkey: null },
  WIND_UP_DEF,
  WIND_DOWN_DEF,
  ADAPTIVE_SPEED_DEF,
]

/** 互斥组：同一组内最多同时选中一个。官方 EZ↔HR↔DA（`ModEasy.cs:17`、`ModHardRock.cs:19`、`ModDifficultyAdjust.cs:32` 两两列出，22f 补上 DA）、
 *  DT↔HT↔NC↔DC↔WU↔WD↔AS 整簇互斥——23b 号票把 `EXPANDED_RATE_EXCLUSION_GROUP`
 *  （`rateModDefs.ts`，出处 `ModRateAdjust`/`ModTimeRamp`/`ModAdaptiveSpeed` 的
 *  `IncompatibleMods` 链式声明）替换进原来只有 DT/HT/NC/DC 四个的那一组，不是新增一组。
 *  mania 的 HD/FI/CO/FL 两两互斥**只在 mania 成立**（osu!/taiko/catch 的 HD 与 FL 可以同时选），
 *  所以不放在这张模式无关的表里，而是由 `challengeCatalogue.ts` 的 `challengeExclusionGroupsForRuleset` 按模式并入。
 *  22e 号票：NF、SD、PF 两两互斥，成一组。官方出处：`ModNoFail.cs:21`（IncompatibleMods 含 ModFailCondition，即 SD、PF）、
 *  `ModSuddenDeath.cs:24` 与 `ModPerfect.cs:24`（再互相列出）。SD 与 AC 不成组（官方 `ModAccuracyChallenge.cs:33` 不列 SD）；
 *  AC 与 NF、PF 的互斥在 `challengeCatalogue.ts`。
 *  22f：taiko 的 RD 与 SW 互斥（`TaikoModRandom.cs:18`、`TaikoModSwap.cs:23`）；SW 只在 taiko，所以放在这张模式无关的表里不会误伤别的模式。
 *  osu 的 HR↔MR 只在 osu 成立，在 `challengeCatalogue.ts` 的按模式表里。
 *  面板顺序：Conversion 栏在这个扁平目录里是 DA、RD、MR、SW、IN、CS、HO，是 osu 与 catch 的相对次序；官方每个模式自己的顺序是 osu DA、RD、MR；taiko RD、DA、SW、SG、CS；catch DA、MR；
 *  mania RD、MR、DA、IN、CS、HO（`OsuRuleset.cs:184-193`、`TaikoRuleset.cs:156-165`、`CatchRuleset.cs:135-141`、`ManiaRuleset.cs:260-283`）。
 *  49a 起面板不再直接用这个扁平次序：每个模式每一栏的次序由 `panelOrder.ts` 的按模式表给出，`challengeCatalogue.ts` 的 `panelModsForRuleset` 合并两份目录之后按它排。
 *  22k 号票：mania 的 HO、IN、NR 两两互斥，成一组。官方出处：`ManiaModHoldOff.cs:30`（IncompatibleMods = IN、NR）、`ManiaModInvert.cs:30`（HO、NR）、
 *  `ManiaModNoRelease.cs:33`（HO、IN），三者双向声明。这三个只在 mania 的面板里出现，所以放在这张模式无关的表里不会误伤别的模式。
 *  302：mania 的 1K–10K 两两互斥，另成一组（官方 `ManiaKeyMod.cs:30-42` 的 `IncompatibleMods` 列其它九个键位）；DS 不入组（`ManiaModDualStages.cs` 没有 `IncompatibleMods`），
 *  键位也不与 HO、IN、NR 互斥（官方键位只列键位）。这一组同样只在 mania 出现。 */
export const EXCLUSION_GROUPS: readonly (readonly string[])[] = [
  ['EZ', 'HR', 'DA'],
  EXPANDED_RATE_EXCLUSION_GROUP,
  ['NF', 'SD', 'PF'],
  ['HO', 'IN', 'NR'],
  ['RD', 'SW'],
  ['1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K'],
]

/** 模式分桶：官方在某个模式里没有注册的 mod 不进该模式的面板，与 `challengeCatalogue.ts` 的 `RULESET_COVERAGE`
 *  同一做法，但这里只列有限制的几个（没列的 mod 四模式通用）：
 *    AS 不进 catch——官方没有注册 `ModAdaptiveSpeed`，见 `rateModDefs.ts` 头注释与 `ADAPTIVE_SPEED_APPLIES_TO`；
 *    FI、CO 只进 mania——`ManiaRuleset.cs:255` 只在 mania 注册，osu!/taiko/catch 没有这两个类。
 *  调用方不硬编码"四模式通用"这个假设，收窄覆盖面只改这里，不改面板渲染逻辑。 */
const CORE_RULESET_COVERAGE: Readonly<Partial<Record<string, readonly RulesetId[]>>> = {
  AS: ['osu', 'taiko', 'mania'],
  FI: ['mania'],
  CO: ['mania'],
  // 22k：NR、HO、IN 只在 mania 注册（`ManiaRuleset.cs:233-261`）；SW 只在 taiko（`TaikoRuleset.cs:129-155`）。
  // CS 在 taiko 与 mania 各有一个官方类（`TaikoModConstantSpeed.cs`、`ManiaModConstantSpeed.cs`），Name、Acronym、Type、Description 逐字相同、
  // 没有任何设置，面板上要的字段（名字、类型、热键、Ranked）两边一样，所以目录里是**一条记录、覆盖 taiko 与 mania**，不是两条同名记录
  // （同名的两条记录会让 `SongSelect.svelte` 按 acronym 作键的列表在没选难度时重复）。「acronym 只在桶内唯一」的两级查找由本表与
  // `coreModsForRuleset(mode)` 承担：先定模式、再查 acronym；官方也没有全局的 acronym 索引（`Ruleset.CreateModFromAcronym` 是 `Ruleset` 的实例方法，
  // 决策地图 Q40）。两个 CS 在执行层各读各的：taiko 只读 `convert.ts` 的恒速分支，mania 只读 `scrollAlgorithm.ts` 的恒速分支，互不干扰。
  NR: ['mania'],
  HO: ['mania'],
  // 302：DS 与 1K–10K 只在 mania 注册（`ManiaRuleset.cs` 的 `GetModsFor(Conversion)`）。
  DS: ['mania'],
  '1K': ['mania'],
  '2K': ['mania'],
  '3K': ['mania'],
  '4K': ['mania'],
  '5K': ['mania'],
  '6K': ['mania'],
  '7K': ['mania'],
  '8K': ['mania'],
  '9K': ['mania'],
  '10K': ['mania'],
  IN: ['mania'],
  SW: ['taiko'],
  // #158：RF 只在 catch 注册（`CatchRuleset.cs:161`，tag 2026.1204.0-tachyon）。
  RF: ['catch'],
  CS: ['taiko', 'mania'],
  // 22f：DA 四模式都有；RD 没有 catch（`CatchRuleset.cs:135-141`）；MR 没有 taiko（`TaikoRuleset.cs:156-165`）。
  RD: ['osu', 'taiko', 'mania'],
  MR: ['osu', 'catch', 'mania'],
}

export function coreModsForRuleset(mode: RulesetId): readonly CoreModDef[] {
  return CORE_MODS.filter((m) => {
    const modes = CORE_RULESET_COVERAGE[m.acronym]
    return modes === undefined || modes.includes(mode)
  })
}

// ---- 43j：官方 `Mod.Ranked` ------------------------------------------------------------------
//
// 官方 `Mod.Ranked`（`osu.Game/Rulesets/Mods/Mod.cs:117`）**基类默认 `false`**，各 mod 自己覆写：
// 有的写常量，有的写成 mod 设置的函数（`UsesDefaultConfiguration`、`SpeedChange.IsDefault`）。
// 页脚 Mods 按钮的 Unranked 徽标（`Screens/Select/FooterButtonMods.cs:231`）与浮层页脚的 Ranked/Unranked 文字
// （`Overlays/Mods/ModSelectFooterContent.cs:135`）都由它驱动。
//
// **为什么是独立表、不是 `CoreModDef` 的字段**：
//   1. 值取决于 (mod, 模式)：`ManiaModHardRock.cs:13` 把 HR 覆写成 `false`，而 `ModHardRock.cs:20`
//      （osu!/taiko/catch 沿用）是 `UsesDefaultConfiguration`。`CoreModDef` 是模式无关的扁平表
//      （与 `challengeCatalogue.ts` 的 `RULESET_COVERAGE` 同一个理由）。
//   2. `CoreModDef` 的字面量分散在三个文件（本文件、`rateModDefs.ts`、`challengeCatalogue.ts`）；加必填字段要同时改另外
//      两份，而它们各属一张已关的票。独立表一处写全，`modRanked.test.mts`（「覆盖」那条用例）校验它覆盖面板里的每一个 acronym。
//
// 条件式写成**接收该 mod 设置的函数**（leader 裁定第 3 条）。22i 起视图由 `modSettings.ts` 的 `modSettingsViewOfSelected`
// 按 mod 给出（`anyModUnranked` 的 `settingsOf`）；`DEFAULT_MOD_SETTINGS` 只剩缺省值与单测用。
//
// 官方 `Mod.UsesDefaultConfiguration`（`Mod.cs:147`）= 该 mod 全部设置都等于默认值；`SpeedChange.IsDefault`
// 只看速率那一项（`ModDoubleTime.cs:22`、`ModHalfTime.cs:22`）。设置键用官方 `SettingsMap` 的 snake_case
// （`Mod.cs:139-142`，`SpeedChange` → `speed_change`）。

/** 一个 mod 当前设置的只读视图——22i 落地设置模型时由它实现；在此之前只有 `DEFAULT_MOD_SETTINGS`。 */
export interface ModSettingsView {
  /** 官方 `Mod.UsesDefaultConfiguration`：该 mod 的全部设置都等于默认值。 */
  readonly usesDefaultConfiguration: boolean
  /** 官方 `Bindable.IsDefault`，按设置键取；该 mod 没有这个设置时视为默认。 */
  isDefault(key: string): boolean
}

/** 没有任何可编辑设置、全部取默认值（本仓目前所有 mod 的实际状态）。 */
export const DEFAULT_MOD_SETTINGS: ModSettingsView = Object.freeze({
  usesDefaultConfiguration: true,
  isDefault: () => true,
})

export type RankedRule = (settings: ModSettingsView) => boolean

interface RankedEntry {
  /** 官方基类/多数模式的取值。 */
  readonly rule: RankedRule
  /** 某个模式的子类覆写了 `Ranked` 时的取值（例如 `ManiaModHardRock`）。 */
  readonly byRuleset?: Readonly<Partial<Record<RulesetId, RankedRule>>>
}

const rankedAlways: RankedRule = () => true
const rankedNever: RankedRule = () => false
/** `Ranked => UsesDefaultConfiguration`。 */
const rankedIfDefaultConfiguration: RankedRule = (s) => s.usesDefaultConfiguration
/** `Ranked => SpeedChange.IsDefault`。 */
const rankedIfSpeedChangeDefault: RankedRule = (s) => s.isDefault('speed_change')

/**
 * 面板里每个 acronym 的官方 `Ranked`（出处逐条 `git show pinned-b11b274d:<path>` 核对）：
 *   NF  `osu.Game/Rulesets/Mods/ModNoFail.cs:22`          `UsesDefaultConfiguration`（四个模式的子类都不覆写）
 *   SD  `osu.Game/Rulesets/Mods/ModSuddenDeath.cs:21`     `true`（四个模式的子类都不覆写）
 *   PF  `osu.Game/Rulesets/Mods/ModPerfect.cs:21`         `true`（四个模式的子类都不覆写）
 *   EZ  `osu.Game/Rulesets/Mods/ModEasy.cs:18`            `UsesDefaultConfiguration`（四个模式的子类都不覆写）
 *   HT  `osu.Game/Rulesets/Mods/ModHalfTime.cs:22`        `SpeedChange.IsDefault`
 *   DC  `osu.Game/Rulesets/Mods/ModDaycore.cs:21`         `UsesDefaultConfiguration`
 *   HR  `osu.Game/Rulesets/Mods/ModHardRock.cs:20`        `UsesDefaultConfiguration`；
 *       `osu.Game.Rulesets.Mania/Mods/ManiaModHardRock.cs:13`  mania 覆写为 `false`
 *   DT  `osu.Game/Rulesets/Mods/ModDoubleTime.cs:22`      `SpeedChange.IsDefault`
 *   NC  `osu.Game/Rulesets/Mods/ModNightcore.cs:31`       `UsesDefaultConfiguration`
 *   HD  `osu.Game/Rulesets/Mods/ModHidden.cs:17`          `UsesDefaultConfiguration`（四个模式都继承它；mania 的
 *       `ManiaModHidden.cs` 与 `ManiaModWithPlayfieldCover.cs` 都不覆写）
 *   FI  `osu.Game.Rulesets.Mania/Mods/ManiaModFadeIn.cs`  不覆写，沿用 HD 的 `UsesDefaultConfiguration`（全文无 `Ranked`）
 *   NR  `osu.Game.Rulesets.Mania/Mods/ManiaModNoRelease.cs`  没有 `Ranked` 覆写（全文无 `Ranked`），沿用基类 `Mod.cs:117` 的 `false`
 *   HO  `osu.Game.Rulesets.Mania/Mods/ManiaModHoldOff.cs`    同上，`false`
 *   IN  `osu.Game.Rulesets.Mania/Mods/ManiaModInvert.cs`     同上，`false`
 *   CS  `osu.Game.Rulesets.Mania/Mods/ManiaModConstantSpeed.cs`、`osu.Game.Rulesets.Taiko/Mods/TaikoModConstantSpeed.cs`  两个都没有覆写，`false`
 *   SW  `osu.Game.Rulesets.Taiko/Mods/TaikoModSwap.cs:24`    `true`
 *   FL  `osu.Game/Rulesets/Mods/ModFlashlight.cs:38`      `UsesDefaultConfiguration`（四个模式的子类都不覆写；osu! 的
 *       `follow_delay`、mania 的 `ComboBasedSize` 等设置只在被改时才让它 Unranked）
 *   CO  `osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs:31`  `true`（设置 `Coverage`、`Direction` 改了也不变）
 *   WU / WD / AS / AP  **没有任何 `Ranked` 覆写**（`git grep "bool Ranked"` 在 `osu.Game/Rulesets/Mods/` 与四个
 *       ruleset 的 `Mods/` 下找不到 `ModWindUp`/`ModWindDown`/`ModTimeRamp`/`ModAdaptiveSpeed`/`OsuModAutopilot`），
 *       沿用基类 `Mod.cs:117` 的 `false`
 *   AL  `osu.Game.Rulesets.Osu/Mods/OsuModAlternate.cs:19`      `true`
 *   SG  `osu.Game.Rulesets.Osu/Mods/OsuModSingleTap.cs:19`、`osu.Game.Rulesets.Taiko/Mods/TaikoModSingleTap.cs:32`  `true`
 *   MU  `osu.Game/Rulesets/Mods/ModMuted.cs:28`           `true`（四个模式的子类都不覆写）
 *   AC  `osu.Game/Rulesets/Mods/ModAccuracyChallenge.cs:37`  `true`
 *   SY  `osu.Game/Rulesets/Mods/ModSynesthesia.cs`、`osu.Game.Rulesets.Osu/Mods/OsuModSynesthesia.cs`、`osu.Game.Rulesets.Catch/Mods/CatchModSynesthesia.cs`  没有 `Ranked` 覆写，沿用基类 `Mod.cs:117` 的 `false`
 *   DS  `osu.Game.Rulesets.Mania/Mods/ManiaModDualStages.cs`  没有 `Ranked` 覆写，沿用基类 `Mod.cs:117` 的 false
 *   1K、2K、3K、10K  `osu.Game.Rulesets.Mania/Mods/ManiaModKey1.cs:17`、`ManiaModKey2.cs:17`、`ManiaModKey3.cs:17`、`ManiaModKey10.cs:17`  覆写为 false
 *   4K–9K  `ManiaModKey4.cs`–`ManiaModKey9.cs` 没有覆写，沿用 `ManiaKeyMod.cs:17` 的 `Ranked => UsesDefaultConfiguration`（键位没有设置，恒真）
 */
export const MOD_RANKED: Readonly<Record<string, RankedEntry>> = {
  EZ: { rule: rankedIfDefaultConfiguration },
  NF: { rule: rankedIfDefaultConfiguration },
  HT: { rule: rankedIfSpeedChangeDefault },
  DC: { rule: rankedIfDefaultConfiguration },
  HR: { rule: rankedIfDefaultConfiguration, byRuleset: { mania: rankedNever } },
  SD: { rule: rankedAlways },
  PF: { rule: rankedAlways },
  DT: { rule: rankedIfSpeedChangeDefault },
  NC: { rule: rankedIfDefaultConfiguration },
  HD: { rule: rankedIfDefaultConfiguration },
  FI: { rule: rankedIfDefaultConfiguration },
  CO: { rule: rankedAlways },
  FL: { rule: rankedIfDefaultConfiguration },
  NR: { rule: rankedNever },
  HO: { rule: rankedNever },
  IN: { rule: rankedNever },
  CS: { rule: rankedNever },
  SW: { rule: rankedAlways },
  // 22f：三个都没有 `Ranked` 覆写，沿用基类 false（`Mod.cs:117`）；只有 mania 的 MR 覆写为 `UsesDefaultConfiguration`（`ManiaModMirror.cs:17`）。
  DA: { rule: rankedNever },
  RD: { rule: rankedNever },
  MR: { rule: rankedNever, byRuleset: { mania: rankedIfDefaultConfiguration } },
  WU: { rule: rankedNever },
  WD: { rule: rankedNever },
  AS: { rule: rankedNever },
  AP: { rule: rankedNever },
  // 22g：AT（`ModAutoplay.cs` 无覆写）、CN（298，`ModCinema.cs` 无覆写）、RX（`ModRelax.cs` 与三个模式的子类都无覆写）沿用基类 false（`Mod.cs:117`）；
  // SO `Ranked => UsesDefaultConfiguration`（`OsuModSpunOut.cs:24`，没有设置，恒真）。
  AT: { rule: rankedNever },
  CN: { rule: rankedNever },
  RX: { rule: rankedNever },
  SO: { rule: rankedIfDefaultConfiguration },
  AL: { rule: rankedAlways },
  SG: { rule: rankedAlways },
  MU: { rule: rankedAlways },
  AC: { rule: rankedAlways },
  // 22l：`ModSynesthesia.cs:13-20` 全文没有 `Ranked` 覆写，osu! 与 catch 的子类也没有，沿用基类 `Mod.cs:117` 的 false。
  SY: { rule: rankedNever },
  // #158：`CatchModRottenFruits.cs`（tag 2026.1204.0-tachyon）没有 `Ranked` 覆写，沿用基类 `Mod.cs` 的 false。
  RF: { rule: rankedNever },
  // 302：见上面的出处块（DS 与 1K–10K）。
  DS: { rule: rankedNever },
  '1K': { rule: rankedNever },
  '2K': { rule: rankedNever },
  '3K': { rule: rankedNever },
  '4K': { rule: rankedIfDefaultConfiguration },
  '5K': { rule: rankedIfDefaultConfiguration },
  '6K': { rule: rankedIfDefaultConfiguration },
  '7K': { rule: rankedIfDefaultConfiguration },
  '8K': { rule: rankedIfDefaultConfiguration },
  '9K': { rule: rankedIfDefaultConfiguration },
  '10K': { rule: rankedNever },
}

/**
 * 官方 `mod.Ranked`：这个 mod 在 `mode` 下、以 `settings` 配置时是否授予表现分。
 * 表里没有的 acronym 返回 `false`——那是官方基类默认（`Mod.cs:117`）；面板里的 mod 一个都不能落到这条分支，
 * 由 `modRanked.test.mts` 守（遍历 CORE_MODS 与 CHALLENGE_MODS 在四个模式下的全部 acronym）。
 */
export function isModRanked(acronym: string, mode: RulesetId, settings: ModSettingsView = DEFAULT_MOD_SETTINGS): boolean {
  const entry = MOD_RANKED[acronym]
  if (!entry) return false
  return (entry.byRuleset?.[mode] ?? entry.rule)(settings)
}

/** 官方 `Mods.Value.Any(m => !m.Ranked)`（`FooterButtonMods.cs:231`）；`ActiveMods.All(m => m.Ranked)`（`ModSelectFooterContent.cs:135`）取反。
 *  22i（D175）：每个 mod 读它自己的设置（官方 `Ranked` 是 mod 实例上的属性），`settingsOf` 按 acronym 给出视图，
 *  选歌页传 `modSettings.ts` 的 `modSettingsViewOfSelected`；缺省为全默认。 */
export function anyModUnranked(
  acronyms: readonly string[],
  mode: RulesetId,
  settingsOf: (acronym: string) => ModSettingsView = () => DEFAULT_MOD_SETTINGS,
): boolean {
  return acronyms.some((acronym) => !isModRanked(acronym, mode, settingsOf(acronym)))
}

/**
 * 互斥点击路径的唯一实现（`toggleCoreMod` 与 `challengeCatalogue.ts` 的 `toggleModWithGroups` 都调它，不留两份算法）。
 *   - 已选中 → 移除，其余按面板顺序排；
 *   - 未选中 → 移除所有与它同在**任何一组**里的已选 mod，其余按面板顺序排，再把它加在末尾。
 * 「任何一组」而不是「第一组」：同属两组的 acronym（例如 AC 同属 ['EZ','AC'] 与 ['AC','NF']）要两边的互斥都生效。
 * 顺序（22e-2b）：官方 `ModSelectOverlay.updateFromInternalSelection` 把面板上所有激活的 mod（`AllAvailableMods`，即面板顺序）
 * 当作候选交给 `UserModSelectOverlay.ComputeNewModsFromSelection`（`UserModSelectOverlay.cs:32-51`）：新加的那个先被当作
 * 重复项移除、再 `Append` 到末尾（`ModUtils.CheckCompatibleSet` 的重复检查，`ModUtils.cs:56-70`），所以加入后是
 * 「其余按面板顺序，新加的在最后」；移除后没有新加的，剩下的就是纯面板顺序。`panelOrder` 缺省为 `CORE_MODS` 的顺序；
 * 挑战类的面板顺序是 `CORE_MODS` 在前、`CHALLENGE_MODS` 在后（`challengeCatalogue.ts` 的 `toggleModWithGroups` 传入）。不在 `panelOrder` 里的排最后。
 * 官方出处：`osu.Game/Overlays/Mods/ModSelectOverlay.cs:472` 调用它。纯函数，不做组之外的校验。
 */
export function toggleModInGroups(
  current: readonly string[],
  acronym: string,
  groups: readonly (readonly string[])[],
  panelOrder: readonly string[] = CORE_MODS.map((mod) => mod.acronym),
): string[] {
  const inPanelOrder = (mods: readonly string[]): string[] => {
    const rank = (m: string): number => {
      const i = panelOrder.indexOf(m)
      return i < 0 ? panelOrder.length : i
    }
    return [...mods].sort((a, b) => rank(a) - rank(b))
  }
  if (current.includes(acronym)) {
    return inPanelOrder(current.filter((m) => m !== acronym))
  }
  const conflicting = new Set<string>()
  for (const group of groups) {
    if (group.includes(acronym)) for (const member of group) conflicting.add(member)
  }
  return [...inPanelOrder(current.filter((m) => !conflicting.has(m))), acronym]
}

/**
 * 给定当前选中集合与被点击的 acronym，算出切换后的新选中集合（核心集的互斥组 `EXCLUSION_GROUPS`）。
 * 纯函数，不做任何互斥组之外的校验。
 */
export function toggleCoreMod(current: readonly string[], acronym: string): string[] {
  return toggleModInGroups(current, acronym, EXCLUSION_GROUPS)
}


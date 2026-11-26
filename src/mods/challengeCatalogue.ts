// 24 号票：挑战类与输入限制类 mod 的目录条目。**不修改** `catalogue.ts`（22 号票拥有该文件）——
// 这里是一份并列的目录，`SongSelect.svelte` 的面板需要把 `CORE_MODS`（22 号票）与
// `CHALLENGE_MODS`（本文件）合并渲染，具体接线代码见本票报告（本票不拥有
// `src/screens/SongSelect.svelte`）。
//
// 出处（`git show pinned-b11b274d:<path>` 已逐条核对）：
//   - `osu.Game.Rulesets.Osu/OsuRuleset.cs`：AP 单独注册（Automation 桶）；AC 单独注册
//     （DifficultyIncrease 桶）；AL/SG 以 `new MultiMod(new OsuModAlternate(), new OsuModSingleTap())`
//     成对注册在 Conversion 桶——`MultiMod` 是官方用来在同一个面板格子里塞两个互斥选项的机制，
//     本目录不照抄它的 UI 语义，只搬它隐含的互斥关系（AL/SG 二选一，见下面的
//     `challengeExclusionGroupsForRuleset`）。
//   - `osu.Game.Rulesets.Taiko/TaikoRuleset.cs`：SG（`TaikoModSingleTap`）、
//     AC（`ModAccuracyChallenge` 基类直接用，taiko 没有子类）、MU（`TaikoModMuted`）。
//     taiko **没有** AP/AL。
//   - `osu.Game.Rulesets.Catch/CatchRuleset.cs`：AC、MU（`CatchModMuted`）——catch 没有
//     AP/AL/SG。
//   - `osu.Game.Rulesets.Mania/ManiaRuleset.cs`：AC、MU（`ManiaModMuted`）——mania 同上没有
//     AP/AL/SG。
//   - AC↔EZ 互斥**只在部分模式成立**：`ModAccuracyChallenge.IncompatibleMods` 含
//     `ModEasyWithExtraLives`；而 `OsuModEasy`/`CatchModEasy`/`ManiaModEasy` 都继承
//     `ModEasyWithExtraLives`，**`TaikoModEasy` 只继承 `ModEasy`（没有 ExtraLives）**——
//     ⇒ taiko 上 EZ 与 AC 不互斥，其余三模式互斥。22 号票的 `EXCLUSION_GROUPS` 是模式无关的
//     扁平表，装不下这条"只在部分模式生效"的互斥，因此本文件另起一张按模式查的互斥表，
//     不去改 22 号票那份常量。
//   - AL↔SG 互斥：`OsuModAlternate.IncompatibleMods`/`OsuModSingleTap.IncompatibleMods`
//     互相把对方加进 `IncompatibleMods`（两者共同的 `InputBlockingMod` 基类不含这条，
//     是各自子类各加了一次）。taiko 只有 SG、没有 AL，这条互斥对 taiko 是空操作。
//   - 22h 号票：mania 的 HD / FI / CO / FL 两两互斥（6 对，双向声明）。`ManiaModWithPlayfieldCover.cs:19`
//     （HD/FI/CO 的基类）列出 `ModFlashlight<ManiaHitObject>`；`ManiaModFlashlight.cs:16` 列出 `ModHidden`；
//     `ManiaModHidden.cs:34-38`、`ManiaModFadeIn.cs:21-25`、`ManiaModCover.cs:25-29` 再互相列出。
//     这组**只在 mania 成立**：osu! 的 HD 只与 AD/TC/SpinIn/Depth/FreezeFrame 互斥（`OsuModHidden.cs:28`），
//     osu! 的 FL 只与 Bloom/Blinds 互斥（`OsuModFlashlight.cs:22`），taiko/catch 的 HD 与 FL 都没有 `IncompatibleMods`。
//     因此它放在模式分桶的 `challengeExclusionGroupsForRuleset` 里，而不是 `catalogue.ts` 的 `EXCLUSION_GROUPS`。

import type { RulesetId } from '../beatmap/types.ts'
import type { CoreModDef } from './catalogue.ts'
import { CORE_MODS, EXCLUSION_GROUPS, coreModsForRuleset, toggleModInGroups } from './catalogue.ts'
import { arrangePanelMods } from './panelOrder.ts'
import {
  AUTOMATION_COVERAGE,
  AUTOPLAY_ACRONYM,
  AUTOPLAY_DEF,
  CINEMA_DEF,
  RELAX_DEF,
  SPUN_OUT_DEF,
  automationExclusionGroupsForRuleset,
} from './automationMods.ts'

/** 面板要渲染的五个挑战/输入限制类 mod，加 22l 的 SY。**不含** Ranked 之外的信息——四模式覆盖面由
 *  `RULESET_COVERAGE` 单独维护，不塞进这份定义里，理由同 `catalogue.ts` 头注释：
 *  避免调用方硬编码"某个 mod 在哪些模式可用"这个假设。
 *
 *  22l：SY（Synesthesia）不是挑战类，放在这里只是为了次序。面板的扁平次序是 `CORE_MODS` 在前、本表在后，而官方 Fun 栏里 SY 排在 Muted 之后
 *  （catch：`CatchRuleset.cs:150-159`，SY 末位、在 `CatchModMuted` 之后；osu!：`OsuRuleset.cs:204-223`，SY 在 `OsuModMuted` 与 `ModAdaptiveSpeed` 之后）。
 *  49a 起每一栏的次序由 `panelOrder.ts` 按模式给出（osu Fun 栏 WU、WD、MU、AS、SY），这里的先后只决定类型之间的扁平排布。
 *  类型 Fun、没有 classic 热键（`ClassicModHotkeyHandler.cs` 的表里无 SY）、没有互斥（`ModSynesthesia.cs:13-20` 没有 `IncompatibleMods`）、没有设置。 */
export const CHALLENGE_MODS: readonly CoreModDef[] = [
  // 22g：自动化栏照官方次序 AT、CN、RX、AP、SO（`OsuRuleset.cs:198-201`，298 加 CN），规则表与出处在 `automationMods.ts`。
  AUTOPLAY_DEF,
  CINEMA_DEF,
  RELAX_DEF,
  { acronym: 'AP', name: 'Autopilot', type: 'Automation', classicHotkey: null },
  SPUN_OUT_DEF,
  { acronym: 'AL', name: 'Alternate', type: 'Conversion', classicHotkey: null },
  { acronym: 'SG', name: 'Single Tap', type: 'Conversion', classicHotkey: null },
  { acronym: 'MU', name: 'Muted', type: 'Fun', classicHotkey: null },
  { acronym: 'SY', name: 'Synesthesia', type: 'Fun', classicHotkey: null },
  { acronym: 'AC', name: 'Accuracy Challenge', type: 'DifficultyIncrease', classicHotkey: null },
]

const RULESET_COVERAGE: Readonly<Record<string, readonly RulesetId[]>> = {
  ...AUTOMATION_COVERAGE,
  AP: ['osu'],
  AL: ['osu'],
  SG: ['osu', 'taiko'],
  MU: ['osu', 'taiko', 'catch', 'mania'],
  // 22l：官方只在 `OsuRuleset.cs:220`、`CatchRuleset.cs:158` 注册。
  SY: ['osu', 'catch'],
  AC: ['osu', 'taiko', 'catch', 'mania'],
}

/** 官方覆盖面之外的模式必须看不到这个 mod——硬约束"面板中不存在可勾选但无效的 mod"就靠这个函数
 *  在渲染前过滤掉。 */
export function challengeModsForRuleset(mode: RulesetId): readonly CoreModDef[] {
  return CHALLENGE_MODS.filter((m) => RULESET_COVERAGE[m.acronym]!.includes(mode))
}

/** 按模式生效的互斥组（AL↔SG 四模式通用写法；EZ↔AC 排除 taiko；22h 号票：mania 的 HD/FI/CO/FL 两两互斥）。
 *  22e 号票：AC↔NF、AC↔PF 四模式都互斥——官方 `ModFailCondition.IncompatibleMods`（`ModFailCondition.cs:14`）含 ModNoFail，
 *  `ModPerfect.cs:24` 与 `ModAccuracyChallenge.cs:33` 互相列出。SD 与 AC 不成组：`ModAccuracyChallenge.cs:33` 不列 SD。
 *  调用方应当把这张表与 `catalogue.ts` 的 `EXCLUSION_GROUPS` 合并后再做互斥判断——`toggleModWithGroups` 已经接受
 *  合并后的完整组列表，不需要调用方自己拼接两次。 */
export function challengeExclusionGroupsForRuleset(mode: RulesetId): readonly (readonly string[])[] {
  const groups: (readonly string[])[] = [['AL', 'SG'], ['AC', 'NF'], ['AC', 'PF']]
  if (mode !== 'taiko') groups.push(['EZ', 'AC'])
  // 22f：HR 与 MR 只在 osu 互斥（`OsuModHardRock.cs:16` 与 `OsuModMirror.cs:18` 互相列出；catch、mania 的 HR 不列 MR）。
  if (mode === 'osu') groups.push(['HR', 'MR'])
  if (mode === 'mania') groups.push(['FI', 'HD', 'CO', 'FL'])
  // 22g：自动化类的互斥对（两两成对，RX 与 SO 可以同时开），出处见 `automationMods.ts`。
  groups.push(...automationExclusionGroupsForRuleset(mode))
  return groups
}

/**
 * 参数化的互斥点击路径。算法只有一份：`catalogue.ts` 的 `toggleModInGroups`（已选中则移除；未选中则移除所有
 * 与它同在任何一组里的已选 mod，再加入）。这里只把互斥组作为参数暴露，供挑战类与核心类共用同一套点击语义。
 *
 * 面板接线时传入 `[...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]`，
 * 就能同时覆盖 22 号票与本票的互斥关系。
 *
 * 22e-2b：选中列表的顺序照官方，面板顺序 = 核心集在前、挑战类在后，这里把它传给 `toggleModInGroups`。
 * 49a：面板顺序随模式（同一栏里官方各模式次序不同，`panelOrder.ts`），面板接线时把 `panelModsForRuleset(mode)` 的 acronym 次序作为 `panelOrder` 传入；
 * 不传时用不分模式的扁平次序（没有选中难度、没有模式可问的调用方）。
 */
const PANEL_ORDER: readonly string[] = [...CORE_MODS, ...CHALLENGE_MODS].map((mod) => mod.acronym)

export function toggleModWithGroups(
  current: readonly string[],
  acronym: string,
  groups: readonly (readonly string[])[],
  panelOrder: readonly string[] = PANEL_ORDER,
): string[] {
  return toggleModInGroups(current, acronym, groups, panelOrder)
}

/**
 * 49a：`mode` 的面板上从头到尾渲染的 mod，次序是面板的次序：核心集在前、挑战类在后（扁平排布不变），每一栏里再按官方该模式 `GetModsFor` 的次序（`panelOrder.ts`）。
 * `SongSelect.svelte` 的 `availableMods`、选中列表的整理（`toggleModWithGroups` 的 `panelOrder`）都从这里取。
 */
export function panelModsForRuleset(mode: RulesetId): readonly CoreModDef[] {
  return arrangePanelMods(mode, [...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)])
}


/**
 * 22g：Ctrl+Enter 的开局 mod 集（官方 `SoloSongSelect.cs:104-122`）：把 Autoplay 追加在已选 mod 之后，先去掉与它不兼容的（RX、AP、SO、AL、SG、AS……），
 * 已经选了 AT 就不重复。`selected` 是选歌页当前的选中集合，**不被改写**（官方在回到选歌页时还原，`:156-179`），返回的是这一局用的 mods。
 * 当前模式的目录里没有 Autoplay 时返回 `null`——调用方发通知并不进入（`:108-114`）；本仓四个模式都有 AT，这条分支目前不会走到。
 * 已选 CN 时，`['AT','CN']` 互斥对让追加的 AT 把 CN 顶掉，结果只剩 AT（官方 `CheckCompatibleSet` 把互斥双方都去掉再追加 AT，`SoloSongSelect.cs:117-120`）：开出来是普通 Autoplay。
 */
export function withAutoplayMod(mode: RulesetId, selected: readonly string[]): string[] | null {
  if (!AUTOMATION_COVERAGE[AUTOPLAY_ACRONYM]?.includes(mode)) return null
  const groups = [...EXCLUSION_GROUPS, ...challengeExclusionGroupsForRuleset(mode)]
  return toggleModWithGroups(
    selected.filter((m) => m !== AUTOPLAY_ACRONYM),
    AUTOPLAY_ACRONYM,
    groups,
    panelModsForRuleset(mode).map((mod) => mod.acronym),
  )
}

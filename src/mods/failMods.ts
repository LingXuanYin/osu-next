// 22e-2a：失败条件类 mod（NF、SD、PF）与 EZ 额外命，挂到 HealthProcessor 上的唯一入口。
//
// 挂载方式（不加新入口，只用 `healthProcessor.ts` 现成的两个钩子）：
//   - 否决 `addFailVeto`：NF、CN、EZ 额外命。对应官方 `IApplicableFailOverride.PerformFail()`。
//   - 条件 `addFailCondition`：SD、PF。对应官方 `ModFailCondition.FailCondition`（即 `HealthProcessor.FailConditions`）。
//
// 官方出处（`git show pinned-b11b274d:<path>`）：
//   - 否决的顺序：`osu.Game/Screens/Play/Player.cs:178` `CheckModsAllowFailure()` =
//     `Mods.OfType<IApplicableFailOverride>().All(m => m.PerformFail())`，按选中顺序问，遇 false 即停；
//     `Player.cs:957-968` `onFail()` 先问它。本仓 `HealthProcessor.triggerFailure` 用 `failVetoes.every`
//     （`healthProcessor.ts:92`），同样按挂载顺序、遇 false 即停；挂载顺序 = 选中顺序。
//   - 回放门：`osu.Game/Screens/Play/ReplayPlayer.cs:55-69`，非 autoplay 回放在帧用完之前直接返回 false，不问 mod。
//     对应 `replayFailVeto`（`src/replay/failGate.ts`）。本文件把它挂在所有 mod 否决之前：帧未用完时短路，
//     mod 的否决（EZ 额外命）不被调用、不扣命，与官方一致。
//   - NF：`osu.Game/Rulesets/Mods/ModNoFail.cs:30` `PerformFail() => false`。
//   - CN（298）：`osu.Game/Rulesets/Mods/ModCinema.cs:52` `PerformFail() => false`，与 NF 同一个否决；`RestartOnFail => false`（`:54`）。
//   - SD：`osu.Game/Rulesets/Mods/ModSuddenDeath.cs:26-28` `AffectsCombo && !IsHit`。
//     osu 另有 `osu.Game.Rulesets.Osu/Mods/OsuModSuddenDeath.cs:25-34`，`FailOnSliderTail` 开时滑条尾未命中也失败。
//   - PF：`osu.Game/Rulesets/Mods/ModPerfect.cs:31-33`。mania 另有 `osu.Game.Rulesets.Mania/Mods/ManiaModPerfect.cs:17-27`。
//     taiko、catch 的 PF 子类是空的（`TaikoModPerfect.cs`、`CatchModPerfect.cs`），用 base。
//   - EZ 额外命：`osu.Game/Rulesets/Mods/ModEasyWithExtraLives.cs:19-24`（Retries 默认 2，0..10）、`:53-63` PerformFail。
//     osu、catch、mania 继承它；taiko 的 `TaikoModEasy : ModEasy`（`TaikoModEasy.cs:10`）不继承，所以 taiko 不挂。
//
// 本文件只挂否决与条件。失败即重开的判定（官方 `Player.cs:989` 的 restartOnFail）是文件末尾的 `restartOnFail()`（22e-2b）。
// `Gameplay.svelte` 调它算出布尔、传给状态机（输入项 `restartOnFail`，与 `usesResumeGate` 同一模式）；全仓只这一处算它。
// 22i（D325）：额外命数、FailOnSliderTail、RequirePerfectHits、Restart 读选中集合里的设置值（`modSettingsConsumers.ts` 的
// `failModSettingsOf`，缺省取规则表默认）。下面的常量只剩函数参数的缺省与单测注入的域。

import type { RulesetId } from '../beatmap/types.ts'
import type { FailCondition, FailVeto, HealthProcessor } from '../scoring/healthProcessor.ts'
import type { JudgementResult } from '../scoring/judgementResult.ts'
import { HitResult, affectsAccuracy, affectsCombo, defaultMinResultFor, isHit } from '../scoring/hitResult.ts'
import type { SelectedModSettings } from './modSettings.ts'
import { failModSettingsOf } from './modSettingsConsumers.ts'

/** 官方 `ModEasyWithExtraLives.cs:20` `new BindableInt(2)`，`:23` `MaxValue = 10`，`:22` `MinValue = 0`。单测注入 `easyExtraLives` 时按这个域钳位。 */
export const EZ_EXTRA_LIVES_DEFAULT = 2
export const EZ_EXTRA_LIVES_MIN = 0
export const EZ_EXTRA_LIVES_MAX = 10
/** 官方 `OsuModSuddenDeath.cs:22-23` `FailOnSliderTail` 默认 false。`suddenDeathCondition` 参数的缺省。 */
export const SD_FAIL_ON_SLIDER_TAIL = false
/** 官方 `ManiaModPerfect.cs:14-15` `RequirePerfectHits` 默认 false。`perfectCondition` 参数的缺省。 */
export const PF_REQUIRE_PERFECT_HITS = false

/** 本仓的 `isRelevantResult`（`ModPerfect.cs:35`、`ManiaModPerfect.cs:29`）：计分或计连击的判定。 */
function isRelevant(result: HitResult): boolean {
  return affectsAccuracy(result) || affectsCombo(result)
}

/** NF：`ModNoFail.cs:30` `PerformFail() => false`。 */
const noFailVeto: FailVeto = () => false

/**
 * EZ 额外命：`ModEasyWithExtraLives.cs:53-63`。`remaining` 是这一局的剩余命数，由调用方每次装配时新建
 * （官方 `retries` 是 per-Player 字段，`:37`、`:50`）。命数为 0 时放行失败（`:57`）；否则回满血（`:59`）、扣一条命（`:60`）、否决。
 */
function extraLivesVeto(hp: HealthProcessor, lives: number): FailVeto {
  let remaining = lives
  return () => {
    if (remaining === 0) return true
    hp.health = 1
    remaining -= 1
    return false
  }
}

/**
 * SD 的失败条件：`ModSuddenDeath.cs:26-28` `AffectsCombo && !IsHit`。
 * osu 再按 `OsuModSuddenDeath.cs:25-34` 加上 `FailOnSliderTail && 滑条尾 && !IsHit`。
 * 滑条尾的未命中判定是 IgnoreMiss（`defaultMinResultFor(SliderTailHit)`），它不 `AffectsCombo`，所以只有这一条能让它失败。
 */
export function suddenDeathCondition(mode: RulesetId, failOnSliderTail: boolean = SD_FAIL_ON_SLIDER_TAIL): FailCondition {
  return (_hp, result) => {
    if (affectsCombo(result.type) && !isHit(result.type)) return true
    // 本仓只有滑条尾的判定 maxResult 为 SliderTailHit（`OsuRuleset.ts:537`、`:1453`），这里以它识别官方的 `HitObject is SliderTailCircle`。
    return failOnSliderTail && mode === 'osu' && result.maxResult === HitResult.SliderTailHit && !isHit(result.type)
  }
}

/** PF 的失败条件，osu、taiko、catch 通用：`ModPerfect.cs:31-33`。最低判定由 `defaultMinResultFor` 现算（裁定 8）。 */
const basePerfectCondition: FailCondition = (_hp, result: JudgementResult) => {
  const min = defaultMinResultFor(result.maxResult)
  return (isRelevant(min) || isRelevant(result.maxResult) || isRelevant(result.type)) && result.type !== result.maxResult
}

/**
 * PF 的失败条件。mania 用 `ManiaModPerfect.cs:17-27`：默认 Great 不失败（`:22-24`），`RequirePerfectHits` 开时 Great 也失败。
 * 其余模式（osu、taiko、catch）用 `basePerfectCondition`。
 */
export function perfectCondition(mode: RulesetId, requirePerfectHits: boolean = PF_REQUIRE_PERFECT_HITS): FailCondition {
  if (mode !== 'mania') return basePerfectCondition
  return (_hp, result) => {
    const min = defaultMinResultFor(result.maxResult)
    if (!isRelevant(min) && !isRelevant(result.maxResult) && !isRelevant(result.type)) return false
    if (result.maxResult === HitResult.Perfect && !requirePerfectHits) return result.type < HitResult.Great
    return result.type !== result.maxResult
  }
}

export interface AttachFailModsOptions {
  /** 回放门（`src/replay/failGate.ts` 的 `replayFailVeto`）。省略即无回放门（实况、autoplay）。 */
  readonly replayFailVeto?: FailVeto
  /** 单测注入的 EZ 额外命数，给了就盖过设置值，夹到 `[EZ_EXTRA_LIVES_MIN, EZ_EXTRA_LIVES_MAX]`（官方 `BindableInt` 的 MinValue/MaxValue）。 */
  readonly easyExtraLives?: number
  /** 22i：本局选中集合里的设置值（EZ retries、osu SD fail_on_slider_tail、mania PF require_perfect_hits）。缺省全取默认。 */
  readonly modSettings?: SelectedModSettings
}

/**
 * 把本局选中的失败条件类 mod 挂到 `healthProcessor` 上。每次 `loadBeatmap` 调一次（EZ 的命数每局新建）。
 * `mods` 是 acronym，**必须按选中顺序**（与官方 `Mods.Value` 同序）。挂载顺序：
 *   1. 回放门先挂（帧未用完时短路，mod 的否决都不被调用）；
 *   2. 按选中顺序挂 mod 的否决（NF、EZ 额外命）：先挂的先被问，遇 false 即停——NF 在 EZ 前则 EZ 不扣命，EZ 在前则扣一条、回满血；
 *   3. SD、PF 走 addFailCondition。条件在否决之前求值（`meetsAnyFailCondition`），与选中顺序无关。
 */
export function attachFailMods(
  healthProcessor: HealthProcessor,
  mods: readonly string[],
  mode: RulesetId,
  options: AttachFailModsOptions = {},
): void {
  if (options.replayFailVeto) healthProcessor.addFailVeto(options.replayFailVeto)
  const settings = failModSettingsOf(mode, options.modSettings ?? {})
  for (const acronym of mods) {
    switch (acronym) {
      case 'NF':
      case 'CN':
        healthProcessor.addFailVeto(noFailVeto)
        break
      case 'EZ': {
        // taiko 的 EZ 没有额外命（`TaikoModEasy.cs:10`）。
        if (settings.easyExtraLives === null) break
        const requested = options.easyExtraLives ?? settings.easyExtraLives
        const lives = Math.min(EZ_EXTRA_LIVES_MAX, Math.max(EZ_EXTRA_LIVES_MIN, requested))
        healthProcessor.addFailVeto(extraLivesVeto(healthProcessor, lives))
        break
      }
      case 'SD':
        healthProcessor.addFailCondition(suddenDeathCondition(mode, settings.suddenDeathFailOnSliderTail))
        break
      case 'PF':
        healthProcessor.addFailCondition(perfectCondition(mode, settings.perfectRequirePerfectHits))
        break
      default:
        break
    }
  }
}

/**
 * 22e-2b：失败即重开（官方 `Player.cs:989` `restartOnFail = Mods.OfType<IApplicableFailOverride>().Any(m => m.RestartOnFail)`）。
 * 选中的 mod 里有任何一个的 RestartOnFail 为真，失败时不跑失败演出（`:991`），判定停在失败那一刻，随后重开（`:1003-1004`）。
 * 各 mod 的 RestartOnFail：PF 默认真（`ModPerfect.cs:28`，四个模式的 PF 子类都继承它）；SD、AC 默认假（`ModFailCondition.cs:17`）；
 * NF、EZ、CN 恒假（`ModNoFail.cs:32`、`ModEasyWithExtraLives.cs:65`、`ModCinema.cs:54`），所以不列。纯函数，入参是选中的 acronym（顺序无关）。
 * 22i（D325）：SD、PF、AC 的 RestartOnFail 是各自的 `restart` 设置（`ModFailCondition.cs:16-17`、`:21`），从 `modSettings` 读，缺省取默认。
 */
export function restartOnFail(mods: readonly string[], mode: RulesetId = 'osu', modSettings: SelectedModSettings = {}): boolean {
  const restart = failModSettingsOf(mode, modSettings).restartOnFail
  return mods.some((acronym) => (acronym === 'PF' || acronym === 'SD' || acronym === 'AC') && restart[acronym])
}


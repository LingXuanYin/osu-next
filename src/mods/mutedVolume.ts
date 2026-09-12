// 24 号票：Muted（MU）音量曲线纯计算。逐字移植自 `osu.Game/Rulesets/Mods/ModMuted.cs` 的
// `ApplyToScoreProcessor`（pinned-b11b274d）。四模式共用同一个 `ModMuted<TObject>` 泛型基类——
// `git show pinned-b11b274d:osu.Game.Rulesets.{Osu,Taiko,Catch,Mania}/Mods/*ModMuted.cs` 逐一核对过，
// 四个子类都只有一行类声明，没有覆写任何方法，因此本模块对四个模式通用，不需要按模式分叉。
//
// dimFactor 定义：`MuteComboCount == 0 ? 1 : combo / MuteComboCount`，`InverseMuting` 时取
// `1 - dimFactor`；`mainVolumeAdjust = 1 - dimFactor`（乘进 track，`AffectsHitSounds` 时也乘进
// 打击音总线），`metronomeVolumeAdjust = dimFactor`（乘进节拍器）。
//
// **official 不对这两个值做二次夹紧**——`mainVolumeAdjust`/`metronomeVolumeAdjust` 是
// `new BindableDouble(0.5)`，构造时没有设 `MinValue`/`MaxValue`，所以 combo 远超 `MuteComboCount`
// 时 `mainVolumeAdjust` 可以变成负数。本函数原样保留这个不对称，不额外 clamp——已在
// `$OW_REF_ROOT/osu-framework` 的 `AudioAdjustments.cs` 核实：真正带 `[MinValue=0,MaxValue=1]`
// 边界的是 `AdjustableAudioComponent.Volume` 这个"组件自身音量"，不是 `AddAdjustment` 加进聚合链
// 的乘数本身；聚合乘数越界时官方行为就是"越界"，不是"提前夹紧"。最终喂进 Web Audio 增益节点前的
// clamp01（`src/audio/AudioManager.ts` 的 `setVolumes` 已经在做）不是本函数的职责，接线细节见报告。
//
// 官方两个音量变化都带 `TransformBindableTo(newValue, 500, Easing.OutQuint)` 缓动——那是渲染层的
// 插值时序，不是本函数要算的纯数值；缓动参数（500ms / OutQuint）写在下面常量里供 leader 接线时
// 直接复用，具体调用点在报告里给出（`src/screens/Gameplay.svelte` 每帧算完 `scoreState.combo`
// 之后调用 `computeMutedVolumes`，把结果喂给一个渐变，而不是每帧生赋值产生阶跃）。

export interface MutedSettings {
  readonly inverseMuting: boolean
  readonly enableMetronome: boolean
  readonly muteComboCount: number
  readonly affectsHitSounds: boolean
}

export const MUTED_COMBO_COUNT_MAX = 500
export const MUTED_DEFAULT_MUTE_COMBO_COUNT = 100

/** 音量变化缓动——逐字对应官方 `TransformBindableTo(value, 500, Easing.OutQuint)`。 */
export const MUTED_TRANSITION_DURATION_MS = 500
export const MUTED_TRANSITION_EASING = 'outQuint' as const

/** `MuteComboCount.MinValue` 官方随 `InverseMuting` 联动：
 *  `InverseMuting.BindValueChanged(i => MuteComboCount.MinValue = i.NewValue ? 1 : 0, true);`
 *  ——正常模式下限 0（允许"永远静音"这个档位），反转模式下限 1（下限为 0 时 `dimFactor = 1 - 0/0`
 *  会除零，官方用下限 1 避开这个退化点，不是审美选择）。 */
export function minimumMuteComboCountFor(inverseMuting: boolean): number {
  return inverseMuting ? 1 : 0
}

/** 校正/夹紧设置到官方边界：`MuteComboCount` ∈ [下限（随 `InverseMuting` 变化）, 500]。 */
export function normalizeMutedSettings(partial: Partial<MutedSettings>): MutedSettings {
  const inverseMuting = partial.inverseMuting ?? false
  const floor = minimumMuteComboCountFor(inverseMuting)
  const rawCombo = partial.muteComboCount ?? MUTED_DEFAULT_MUTE_COMBO_COUNT
  return {
    inverseMuting,
    enableMetronome: partial.enableMetronome ?? true,
    muteComboCount: Math.min(MUTED_COMBO_COUNT_MAX, Math.max(floor, rawCombo)),
    affectsHitSounds: partial.affectsHitSounds ?? true,
  }
}

export interface MutedVolumes {
  readonly trackVolume: number
  readonly metronomeVolume: number
}

/** 逐字对应 `ApplyToScoreProcessor` 里 combo 变化时的那段计算。`combo` 是这次判定后的连击数
 *  （`ModeRulesetScoreState.combo`，四模式都已经有这个字段，接线不需要扩接口）。 */
export function computeMutedVolumes(combo: number, settings: MutedSettings): MutedVolumes {
  let dimFactor = settings.muteComboCount === 0 ? 1 : combo / settings.muteComboCount
  if (settings.inverseMuting) dimFactor = 1 - dimFactor
  return {
    trackVolume: 1 - dimFactor,
    metronomeVolume: dimFactor,
  }
}

// 24 号票：Muted（MU）音量曲线纯计算。逐字移植自 `osu.Game/Rulesets/Mods/ModMuted.cs` 的
// `ApplyToScoreProcessor`（pinned-b11b274d）。四模式共用同一个 `ModMuted<TObject>` 泛型基类——
// `git show pinned-b11b274d:osu.Game.Rulesets.{Osu,Taiko,Catch,Mania}/Mods/*ModMuted.cs` 逐一核对过，
// 四个子类都只有一行类声明，没有覆写任何方法，因此本模块对四个模式通用，不需要按模式分叉。
//
// dimFactor 定义：`MuteComboCount == 0 ? 1 : combo / MuteComboCount`，`InverseMuting` 时取
// `1 - dimFactor`；`mainVolumeAdjust = 1 - dimFactor`（乘进 track，`AffectsHitSounds` 时也乘进
// 打击音总线），`metronomeVolumeAdjust = dimFactor`（乘进节拍器）。
//
// **`mainVolumeAdjust`/`metronomeVolumeAdjust` 这两个源头 bindable 本身官方不做二次夹紧**——
// 都是 `new BindableDouble(0.5)`，构造时没有设 `MinValue`/`MaxValue`，所以 combo 远超
// `MuteComboCount`（或 `InverseMuting` 时）可以变成负数/超过 1。本函数（`computeMutedVolumes`）
// 原样保留这个不对称，不在这里 clamp——它对应的是源头 adjustment 本身，不是最终喂进硬件的聚合值。
//
// 🔴 **24b 收尾票核实：最终到达 `AggregateVolume`（也就是真正驱动 BASS/Web Audio 增益节点的那个值）
// 官方确实夹紧到 [0,1]，此前这里的说法（"聚合乘数越界时官方行为就是越界，不是提前夹紧"）是错的。**
// 链路（均在 `$OW_REF_ROOT/osu-framework` 核对）：
//   1. `osu.Framework/Audio/AudioAdjustments.cs:22-26`——`Volume` 是 `BindableDouble(1)`，带
//      `MinValue=0, MaxValue=1`。
//   2. 同文件 `AudioAdjustments.cs:68`（构造函数里 `getAggregate(type) = new AggregateBindable<double>
//      (getAggregateFunction(type), getProperty(type).GetUnboundCopy())`）——聚合结果 bindable 是
//      `Volume.GetUnboundCopy()`，`RangeConstrainedBindable.CopyTo`（`osu.Framework/Bindables/
//      RangeConstrainedBindable.cs`，约 201-213 行，注释原话"the bounds need to be copied across
//      first, as Value assignment...automatically clamps to [MinValue, MaxValue]"）确认 `MinValue`/
//      `MaxValue` 随 `GetUnboundCopy()` 一起被复制到这份聚合结果上，即聚合结果同样带 [0,1] 边界。
//   3. 🔴 24b 收尾修复轮更正：真正执行夹紧的**不是** `BindableNumber.cs:83` 的 `T.Clamp`——那一行
//      只在 `decPrecision > 0` 分支里执行（`double` 默认 `Precision = double.Epsilon`，
//      `decimal.CreateTruncating(double.Epsilon)` 结果是 0，故这个分支对 `Volume`/聚合结果这类默认
//      精度的 bindable 恒不执行，走的是同方法的 `else` 分支 `base.Value = value`，不夹）。真正的夹紧
//      在 `RangeConstrainedBindable.cs:256` 的 `private void setValue(T value) => base.Value =
//      ClampValue(value, minValue, maxValue)`——`RangeConstrainedBindable<T>.Value` setter
//      （同文件 45-48 行）覆写了基类的 `Value`，任何赋值（含 `AggregateBindable.recalculateAggregate()`
//      里的 `result.Value = calculated`）都先经过这一层 `ClampValue`。
// ⇒ `mainVolumeAdjust`/`metronomeVolumeAdjust` 这两个 adjustment 源头可以越界，但它们通过
// `AddAdjustment` 汇入 `AggregateVolume` 之后，**聚合结果**恒被夹在 [0,1]——Web Audio 的
// `GainNode` 对负增益不是静音而是反相后原样发声，不夹紧是真实可闻缺陷。这道夹紧现在做在
// **音频层、逐样本**（不是只夹端点，也不是夹这个纯计算函数的输出）：`AudioClock.rampVolumeToCurve`
// （音乐轨，`src/engine/AudioClock.ts`）与 `SamplePlayer.setHitSoundDimGainCurve`/
// `setMetronomeGainCurve`/`setHitSoundDimGain`（打击音总线与节拍器总线，`src/audio/SamplePlayer.ts`）
// 各自在喂给 `AudioParam.setValueCurveAtTime`/`setValueAtTime` 之前对曲线/标量做 `clamp01`。
//
// 官方两个音量变化都带 `TransformBindableTo(newValue, 500, Easing.OutQuint)` 缓动——那是渲染层的
// 插值时序，不是本函数要算的纯数值；缓动参数（500ms / OutQuint）写在下面常量里。接线在
// `src/screens/Gameplay.svelte`：`applyMutedVolumesForCombo()` 每帧算完 `scoreState.combo` 之后
// 调用 `computeMutedVolumes`，`buildMutedVolumeCurve` 离散采样成曲线喂给
// `AudioClock.rampVolumeToCurve`（音乐轨）与 `SamplePlayer` 的 `#hitSoundDimGain`（打击音总线），
// 都只碰增益节点、不触碰播放位置，判定时钟不受影响；节拍器另有独立的 `#metronomeGain`，走
// `advanceMutedMetronome()` + `src/mods/metronome.ts`（不经过 dim 节点）。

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

// 24b 号票：把上面的纯数值接进 Web Audio 需要的补间——官方两次 `TransformBindableTo(value, 500,
// Easing.OutQuint)` 是连续插值，Web Audio 没有原生的「缓动补间到某个 AudioParam」概念（同
// `src/screens/gameplayFailSequence.ts` 头注释里对 OutCubic 的同一处理），这里离散采样后交给
// `AudioParam.setValueCurveAtTime`。

/** 复刻 osu-framework `Easing.OutQuint`：`case Easing.OutQuint: return --time * time * time * time * time + 1;`
 *  即 `f(t) = (t-1)^5 + 1 = 1 - (1-t)^5`（5 次方为奇数，`(t-1)^5 = -(1-t)^5`）——
 *  `git show pinned-framework-2026.629.0:osu.Framework/Graphics/Transforms/DefaultEasingFunction.cs`
 *  第 84-85 行已核对。 */
export function outQuint(t: number): number {
  const u = 1 - t
  return 1 - u * u * u * u * u
}

/** 采样点数——与 `gameplayFailSequence.ts` 的 `LOWPASS_CURVE_SAMPLES` 同一量级：500ms 上 32 点
 *  相当于每 ~16ms 一个采样点，音量渐变的听感差异可忽略。 */
export const MUTED_TRANSITION_SAMPLES = 32

/** 按 `Easing.OutQuint` 从 `from` 补间到 `to` 的离散曲线，供 `AudioParam.setValueCurveAtTime`
 *  使用（`durationMs` 固定 `MUTED_TRANSITION_DURATION_MS`，调用方按秒换算后传给 Web Audio）。 */
export function buildMutedVolumeCurve(from: number, to: number, samples = MUTED_TRANSITION_SAMPLES): Float32Array {
  const curve = new Float32Array(samples)
  for (let i = 0; i < samples; i++) {
    const t = samples === 1 ? 1 : i / (samples - 1)
    curve[i] = from + (to - from) * outQuint(t)
  }
  return curve
}

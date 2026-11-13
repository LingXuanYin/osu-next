// 49e：选歌页预览音乐的调整——速率与「变速不变调」与否。
//
// 官方选歌页 `ApplyModTrackAdjustments => true`（`SongSelect.cs:132`），`MusicController` 打开它时对当前曲目套所有 `IApplicableToTrack` mod
// （`MusicController.cs:555-591`）；进出屏幕各自恢复（`OsuScreen.cs:200-230`）。速率从游玩侧同一批函数求出：`clockRateForMods`（DT / HT / NC / DC 的速度、
// AS 的初始速率）与 `modSettingsConsumers.ts` 的 `trackTempoOf`（时间伸缩倍数），WU / WD 取终止速率（见下）；不另写一份 mod → 速率对照。点唱机（`src/shell/jukebox.ts`）只承载结果。

import type { RulesetId } from '../beatmap/types.ts'
import { clockRateForMods } from '../difficulty/rateMods.ts'
import type { SelectedModSettings } from './modSettings.ts'
import { timeRampRatesOf, trackTempoOf } from './modSettingsConsumers.ts'

export interface PreviewTrackAdjustment {
  /** 预览的播放速率；1 = 原速。 */
  readonly rate: number
  /** 变速时保持音高：真 = 速率加在 Tempo 上（变速不变调），假 = 加在 Frequency 上（音高随速率变）。 */
  readonly preservePitch: boolean
}

/**
 * - `rate`：DT / HT / NC / DC = 速度设置，AS = 初始速率（`ModAdaptiveSpeed.cs:134-137`，`ApplyToTrack` 时 `InitialRate.TriggerChange()` 把 `SpeedChange` 置成它），
 *   WU / WD = **终止速率**：官方 `ModTimeRamp` 的构造函数里 `FinalRate.BindValueChanged(_ => applyRateAdjustment(double.PositiveInfinity), true)`（`ModTimeRamp.cs:65-66`，注释
 *   "for preview purpose at song select"），`ApplyToTrack` 再 `FinalRate.TriggerChange()`（`:69-73`）；选歌页不跑 `ApplyToBeatmap`，`beginRampTime = finalRateTime = 0`，时刻 +∞ 时
 *   `amount` 夹到 1、`ramp = FinalRate`，`SpeedChange = Math.Round(ramp, 2)`（`:80-98`）。InitialRate 不参与。FinalRate 的精度就是 0.01（规则表，写入时已按精度取整），不必再取整。
 * - `preservePitch`：官方 Frequency = 总速率 ÷ Tempo，Frequency 为 1 才是不变调。DT / HT 默认如此、勾 Adjust pitch 后不是（`RateAdjustModHelper.cs:35-61`）；
 *   AS 的 Adjust pitch 缺省真 ⇒ 变调（`ModAdaptiveSpeed.cs:50`）；WU / WD 的 Adjust pitch 缺省真（`ModWindUp.cs:34`、`ModWindDown.cs:34`，本仓不露出、按默认）⇒ 变调，
 *   终止速率恰为 1 时 Frequency 为 1、不变调。NC / DC 的 Frequency 钉在默认速率（`ModNightcore.cs:41-58`），所以恒为变调；速度等于默认值时与游玩一致。
 *   速度不等于默认值时，游玩里音高钉在默认速率的音高、速度另由 Tempo 补，而预览用的 `HTMLMediaElement` 只有「`playbackRate` 带不带音高」一个开关、
 *   没有 Frequency 与 Tempo 各一路，只能让音高跟着速率走：这一处预览与游玩不同，已知偏离。
 */
export function previewTrackAdjustmentOf(mode: RulesetId, mods: readonly string[], selected: SelectedModSettings): PreviewTrackAdjustment {
  // WU / WD 在 `clockRateForMods` 里取的是 InitialRate（游玩 / 难度计算在 time 0 的静态值），预览取终止速率，所以先把它们拿出来单独算。
  const ramp = mods.includes('WU') ? 'WU' : mods.includes('WD') ? 'WD' : null
  const rate =
    ramp !== null
      ? timeRampRatesOf(mode, selected, ramp).finalRate
      : clockRateForMods(mods, selected)
  const tempo = trackTempoOf(mode, mods, selected)
  return { rate, preservePitch: Math.abs(rate / tempo - 1) < 1e-9 }
}

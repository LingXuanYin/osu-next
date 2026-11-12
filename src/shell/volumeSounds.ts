// 44 段 E：E11 音量条的声音（规则见 `volumeSounds.test.mts` 头注释与 rules.md E11）。官方 `Overlays/Volume/VolumeMeter.cs`（`pinned-b11b274d`）：
//   · 刻度音：显示音量取整后的整数变了就试响（`DisplayVolume` 的 setter，`:262-284`，它在 400 ms 补间里每帧被设一次，所以补间过程中整数每跨一格就试响一次）；
//     `playTickSound`（`:290-302`）：距上次 ≤ 30 ms 不响（时间戳在 `load` 里就记了，`:93`），音高 `0.99 + [0, 0.02) + displayVolume × 0.1`，整数是 0 或 100 时再 −0.5；
//   · 悬停音：条变成 Selected 时直接播 button 集的悬停样本（`:91`、`:418-422`），没有音高随机、没有节流。

import type { UiSoundHub } from '../audio/ui/uiSoundHub.ts'
import { enoughTimePassed } from '../audio/ui/uiSoundRules.ts'
import { displayPercent, type VolumeMeterId } from './volumeControl.ts'

/** `tick_debounce_time = 30`（`VolumeMeter.cs:292`），严格 `>` 才响。 */
export const VOLUME_TICK_DEBOUNCE_MS = 30

/** 官方 `channel.Frequency.Value = 0.99f + RNG.NextDouble(0.02f) + displayVolume * 0.1f`，显示整数为 0 / 100 时再减 0.5（`:295-299`）。 */
export function volumeTickPitch(displayVolume: number, displayInt: number, rng: () => number): number {
  const pitch = 0.99 + rng() * 0.02 + displayVolume * 0.1
  return displayInt === 0 || displayInt === 100 ? pitch - 0.5 : pitch
}

/** 一个音量条的声音状态（官方每个 `VolumeMeter` 各有自己的 `sampleLastPlaybackTime` 与 `displayVolumeInt`）。 */
export class VolumeMeterSounds {
  readonly #hub: UiSoundHub
  #lastInt: number
  /** 官方 `sampleLastPlaybackTime = Time.Current`（`load`）：刚加载的头 30 ms 静默。 */
  #lastPlayMs: number

  /** `initial`：条加载时的显示值（0..1）。官方加载那次 `IsLoaded` 为假，不响。 */
  constructor(hub: UiSoundHub, initial: number) {
    this.#hub = hub
    this.#lastInt = displayPercent(initial)
    this.#lastPlayMs = hub.now()
  }

  /** 补间的每一帧（以及任何显示值变化）调它。 */
  onDisplay(displayVolume: number): void {
    const int = displayPercent(displayVolume)
    if (int === this.#lastInt) return
    this.#lastInt = int
    const now = this.#hub.now()
    if (!enoughTimePassed(this.#lastPlayMs, now, VOLUME_TICK_DEBOUNCE_MS, false)) return
    this.#hub.play({ sample: 'notchTick', pitch: volumeTickPitch(displayVolume, int, () => this.#hub.random()), tag: 'volume-tick' })
    this.#lastPlayMs = now
  }

  /** 条变成 Selected：直接播，不经全局悬停时间戳。 */
  hover(): void {
    this.#hub.play({ sample: 'hover:button', tag: 'volume-meter-hover' })
  }
}

/** 官方 `VolumeMeter.State` 的 setter：状态真的变成 Selected 才播（`:50-61`、`:418-422`）；`previous` 是上一次被选中的条，没有（第一次出现）是 `null`。 */
export function shouldPlayVolumeHover(previous: VolumeMeterId | null, selected: VolumeMeterId): boolean {
  return previous !== selected
}

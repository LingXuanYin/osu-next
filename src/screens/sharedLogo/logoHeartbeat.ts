// 44 段 C（C11 logo 悬停心跳）：logo 被悬停时每一拍响一声（纯函数，接线在 `SharedLogo.svelte`）。
// 官方 `OsuLogo.OnNewBeat`（`osu.Game/Screens/Menu/OsuLogo.cs:291-318`，`pinned-b11b274d`）：
//   · `beatIndex < 0` 直接返回（`:300`）；
//   · `Action != null && IsHovered`（`:303`）时，延迟 `early_activation` = 60 ms（`:103,305`，`BeatSyncedContainer` 提前 60 ms 触发，所以样本正好落在拍上）播；
//   · `beatIndex % TimeSignature.Numerator == 0` 播 downbeat（`:307-310`，没有音高随机），否则播 heartbeat，
//     音高 = `1 - BeatSampleVariance / 2 + RNG.NextDouble(BeatSampleVariance)`（`:315`），`BeatSampleVariance` = 0.1（`:59`；圣诞版 0.02，本站不做季节皮肤）。
// 「Action != null」与「IsHovered」是触发那一刻判的，不是播放那一刻（延迟里不再复查）。

import { LOGO_EARLY_ACTIVATION_MS } from './logoBeat.ts'

/** `OsuLogo.BeatSampleVariance`（`OsuLogo.cs:59`）。 */
export const LOGO_BEAT_SAMPLE_VARIANCE = 0.1

export interface LogoHeartbeatInput {
  /** 官方 `beatIndex`（`BeatSyncedContainer.cs:130-134`）。 */
  readonly beatIndex: number
  /** 这一拍所在计时点的 `TimeSignature.Numerator`。 */
  readonly timeSignature: number
  /** 官方 `Action != null`：当前持有 logo 的屏幕给它挂了点击动作（主菜单、选歌页；过渡屏与片头没有）。 */
  readonly hasAction: boolean
  /** 官方 `IsHovered`。 */
  readonly hovered: boolean
}

export interface LogoHeartbeat {
  readonly sample: 'menuLogoHeartbeat' | 'menuLogoDownbeat'
  readonly pitch: number
  readonly delayMs: number
}

/** 这一拍要不要响、响什么；不响返回 `null`。 */
export function logoHeartbeat(input: LogoHeartbeatInput, rng: () => number): LogoHeartbeat | null {
  if (input.beatIndex < 0 || !input.hasAction || !input.hovered) return null
  if (input.beatIndex % input.timeSignature === 0) return { sample: 'menuLogoDownbeat', pitch: 1, delayMs: LOGO_EARLY_ACTIVATION_MS }
  return { sample: 'menuLogoHeartbeat', pitch: 1 - LOGO_BEAT_SAMPLE_VARIANCE / 2 + rng() * LOGO_BEAT_SAMPLE_VARIANCE, delayMs: LOGO_EARLY_ACTIVATION_MS }
}

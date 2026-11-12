// 44 段 E：E11 设置变更提示条的声音（规则见 `osdSounds.test.mts` 头注释与 rules.md E11）。官方 `TrackedSettingToast.playSound`（`TrackedSettingToast.cs:96-131`，`pinned-b11b274d`）：
// 提示条每次出现（`LoadComplete`，`:93`；官方每次值变都重建一个 toast）播一次；与悬停音共用全局时间戳（`:99-106`）；
// bool 播开 / 关，枚举与其它播改值（音高随选中序号）。提示条不是 `Notification`，不经通知通道，也就没有通知的弹出 / 关闭音。

import type { UiSampleId } from '../audio/ui/uiSamples.ts'
import type { UiSoundHub } from '../audio/ui/uiSoundHub.ts'
import type { OsdToast } from './osd.ts'

/** 官方 `1 + (double)selectedOption / (optionCount - 1) * 0.25f`（`:119`）里的 0.25。 */
const CHANGE_PITCH_SPAN = 0.25

export interface OsdSound {
  readonly sample: UiSampleId
  readonly pitch: number
}

/**
 * 提示条该播什么。灯就是官方的选项：bool 一个灯（亮 = 真）、枚举每个值一个灯（只亮当前值）、其它没有灯（`:66-77`）。
 * `optionCount == 1` 播开 / 关；否则播改值，`selectedOption` 没有亮着的灯时是 −1（`:73-77`），所以没有灯时音高是 `1 + (−1)/(0 − 1) × 0.25 = 1.25`。
 */
export function osdSoundFor(toast: Pick<OsdToast, 'lights'>): OsdSound {
  const count = toast.lights.length
  const selected = toast.lights.indexOf(true)
  if (count === 1) return { sample: selected === 0 ? 'osdOn' : 'osdOff', pitch: 1 }
  return { sample: 'osdChange', pitch: 1 + (selected / (count - 1)) * CHANGE_PITCH_SPAN }
}

/** 一条提示出现：音乐热键的提示（`silent`，官方 `MusicActionToast : Toast` 没有声音）不响；其余先过全局悬停时间戳（`>=` 20 ms，播后更新）再响。 */
export function playOsdSound(hub: UiSoundHub, toast: OsdToast): void {
  if (toast.silent) return
  if (!hub.useHoverStamp(20, true)) return
  const sound = osdSoundFor(toast)
  hub.play({ sample: sound.sample, pitch: sound.pitch, tag: 'osd-toast' })
}

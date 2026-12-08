// 录制：收集 `ModeRuleset.applyInput()` 的每一次实参,连同派生出的 `timeMs`,攒成一份 `Replay`。
//
// **接线点是 ruleset 实例本身,不是某一条具体的输入管线**（见 `patch.ts` 头注释的完整论证）——
// 本文件只负责"攒帧"这一半,不关心帧是从哪条管线来的。

import { modRulesetOf, type PlayModeId } from '../modes/playMode.ts'
import type { Replay, ReplayFrame } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'
import { serializeSelectedModSettings, type SelectedModSettings } from '../mods/modSettings.ts'

function timeMsOf(action: unknown): number {
  const t = (action as { timeMs?: unknown } | null)?.timeMs
  if (typeof t !== 'number' || !Number.isFinite(t)) {
    throw new Error('ReplayRecorder.record: the action has no finite timeMs field - the *InputEvent shapes of all four modes carry it, so receiving one without means the call site is wired wrong')
  }
  return t
}

export interface ReplayRecorder {
  /** 记一帧——`action` 就是这一次 `ruleset.applyInput()` 收到的原始实参。 */
  record(action: unknown): void
  /** 产出最终 `Replay`（按 `timeMs` 稳定排序——录制期间的输入本就应该单调不减,这里的排序只是
   *  防御性兜底,不依赖它)。多次调用返回同一份快照的独立拷贝,调用后仍可以继续 `record()`。 */
  finish(): Replay
  /** #121：漫游实况局倒回（seek 回去、Backspace 回退）时丢掉时刻晚于 `timeMs` 的帧：ruleset 的输入历史同样截到落点（各模式 `seekTo`），
   *  之后的输入从落点接着记，录下的回放就是这一局最后实际生效的那条时间线。 */
  truncateAfter(timeMs: number): void
}

/** 22i：`modSettings` 是这一局 mod 的设置值。回放只写非默认值（官方 `APIMod` 的序列化，`modSettings.ts` 的 `serializeSelectedModSettings`），
 *  全默认时不写这个字段（第一阶段中途裁定 2）。 */
export function createReplayRecorder(mode: PlayModeId, mods: readonly string[], modSettings: SelectedModSettings = {}, converterVersion?: number): ReplayRecorder {
  const frames: ReplayFrame[] = []
  // #160：街机模式的 mod 设置按宿主（osu）的规则序列化。
  const wire = serializeSelectedModSettings(modRulesetOf(mode), mods, modSettings)
  return {
    record(action: unknown): void {
      frames.push({ timeMs: timeMsOf(action), action })
    },
    truncateAfter(timeMs: number): void {
      const kept = frames.filter((f) => f.timeMs <= timeMs)
      frames.length = 0
      frames.push(...kept)
    },
    finish(): Replay {
      const sorted = frames.slice().sort((a, b) => a.timeMs - b.timeMs)
      return {
        formatVersion: REPLAY_FORMAT_VERSION,
        mode,
        mods: mods.slice(),
        ...(Object.keys(wire).length === 0 ? {} : { modSettings: wire }),
        ...(converterVersion === undefined ? {} : { converterVersion }),
        frames: sorted,
      }
    },
  }
}

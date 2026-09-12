// 录制：收集 `ModeRuleset.applyInput()` 的每一次实参,连同派生出的 `timeMs`,攒成一份 `Replay`。
//
// **接线点是 ruleset 实例本身,不是某一条具体的输入管线**（见 `patch.ts` 头注释的完整论证）——
// 本文件只负责"攒帧"这一半,不关心帧是从哪条管线来的。

import type { RulesetId } from '../beatmap/types.ts'
import type { Replay, ReplayFrame } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'

function timeMsOf(action: unknown): number {
  const t = (action as { timeMs?: unknown } | null)?.timeMs
  if (typeof t !== 'number' || !Number.isFinite(t)) {
    throw new Error('ReplayRecorder.record: action 缺少有限数的 timeMs 字段——四个模式的 *InputEvent 形状都带这个字段,收到不带的说明调用点接错了')
  }
  return t
}

export interface ReplayRecorder {
  /** 记一帧——`action` 就是这一次 `ruleset.applyInput()` 收到的原始实参。 */
  record(action: unknown): void
  /** 产出最终 `Replay`（按 `timeMs` 稳定排序——录制期间的输入本就应该单调不减,这里的排序只是
   *  防御性兜底,不依赖它)。多次调用返回同一份快照的独立拷贝,调用后仍可以继续 `record()`。 */
  finish(): Replay
}

export function createReplayRecorder(mode: RulesetId, mods: readonly string[]): ReplayRecorder {
  const frames: ReplayFrame[] = []
  return {
    record(action: unknown): void {
      frames.push({ timeMs: timeMsOf(action), action })
    },
    finish(): Replay {
      const sorted = frames.slice().sort((a, b) => a.timeMs - b.timeMs)
      return { formatVersion: REPLAY_FORMAT_VERSION, mode, mods: mods.slice(), frames: sorted }
    },
  }
}

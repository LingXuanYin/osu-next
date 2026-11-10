// 27-3b：逐帧时刻表的「重要事件」按模式判定（27-3 第一阶段审查裁定 4）。
//
// 官方录制时，按键变化记成 important 帧，不受录制节奏限制（`ReplayRecorder.cs:63-74`）；鼠标移动不是（`:57-61`）。
// 本仓一帧是一次 `applyInput` 的实参（`types.ts`）：taiko、catch、mania 只有按键变化，osu! 是每个指针事件，
// 其中只有 `kind === 'move'` 是移动。`watchSeek.ts` 的 `buildStepFrameTimes` 不认识模式，这一层由这里给。

import type { RulesetId } from '../beatmap/types.ts'
import type { ReplayFrame } from './types.ts'
import type { StepEvent } from './watchSeek.ts'

export function stepEventsFromFrames(mode: RulesetId, frames: readonly ReplayFrame[]): StepEvent[] {
  return frames.map((f) => ({
    timeMs: f.timeMs,
    important: !(mode === 'osu' && (f.action as { kind?: unknown } | null)?.kind === 'move'),
  }))
}

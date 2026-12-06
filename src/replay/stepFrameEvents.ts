// 27-3b：逐帧时刻表的「重要事件」按模式判定（27-3 第一阶段审查裁定 4）。
//
// 官方录制时，按键变化记成 important 帧，不受录制节奏限制（`ReplayRecorder.cs:63-74`）；鼠标移动不是（`:57-61`）。
// 本仓一帧是一次 `applyInput` 的实参（`types.ts`）：taiko、mania 只有按键变化，osu! 是每个指针事件，其中只有 `kind === 'move'` 是移动；
// catch 是按键变化加位置帧（`action === 'position'`，249 起 Autoplay 的每个官方帧都带一个，Relax 的鼠标位置同款），位置帧是移动，官方 `CatchFramedReplayInputHandler.IsImportant`
// 只认带动作的帧（`frame.Actions.Any()`，`CatchFramedReplayInputHandler.cs:20`）。`watchSeek.ts` 的 `buildStepFrameTimes` 不认识模式，这一层由这里给。

import type { PlayModeId } from '../modes/playMode.ts'
import type { ReplayFrame } from './types.ts'
import type { StepEvent } from './watchSeek.ts'

export function stepEventsFromFrames(mode: PlayModeId, frames: readonly ReplayFrame[]): StepEvent[] {
  return frames.map((f) => ({
    timeMs: f.timeMs,
    important: !isMovementFrame(mode, f.action),
  }))
}

function isMovementFrame(mode: PlayModeId, action: unknown): boolean {
  if (mode === 'osu') return (action as { kind?: unknown } | null)?.kind === 'move'
  if (mode === 'catch') return (action as { action?: unknown } | null)?.action === 'position'
  return false
}

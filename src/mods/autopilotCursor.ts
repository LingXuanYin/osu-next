// 24 号票：Autopilot（AP，仅 osu!）光标跟随的纯消费者逻辑。逐字移植自
// `osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs` 的 `Update(Playfield)`——官方原话是
// "Very naive implementation of autopilot based on proximity to replay frames"，算法本身极简：
// 给一串按时间排好序的 `(time, position)` 帧，每帧比较"下一帧离当前时间更近还是当前帧更近"，
// 更近就前进一帧，光标跳到那一帧的位置；除此之外没有任何插值。
//
// **本模块只 port 这个"消费者"，不 build 生成帧的"生成器"**——帧来自既有的 `generateAutoplayFrames`
// （25 号票，`src/replay/autoplay/index.ts`，Autoplay/Cinema 共用），`Gameplay.svelte` 的
// `setUpAutopilotMod()` 调用它取帧、`advanceAutopilotMod()` 每帧推进消费；本模块只交付
// `advanceAutopilotFrame` 这个纯函数（喂给它任意按时间排好序的帧数组都能正确复现官方消费算法）。
//
// 官方另一半（`ApplyToDrawableRuleset`）——`inputManager.AllowUserCursorMovement = false`
// （禁用玩家手动移动光标）——接在 `Gameplay.svelte` 的 `attachInputsForCurrentRun` press 回调里：
// `autopilotState` 非 null 时，`press.kind === 'move'` 直接 `return`，玩家的 pointermove 完全不会
// 喂给 `ruleset.applyInput()`（光标只由 `advanceAutopilotMod` 的周期调用驱动）——不在本模块内。

export interface AutopilotFrame {
  readonly time: number
  readonly x: number
  readonly y: number
}

export interface AutopilotCursorState {
  /** 当前所在的帧下标，`-1` 表示"还没有过任何一帧"（对应官方 `currentFrame = -1` 初值）。 */
  currentFrame: number
}

export function createAutopilotCursorState(): AutopilotCursorState {
  return { currentFrame: -1 }
}

export interface AutopilotPosition {
  readonly x: number
  readonly y: number
}

/**
 * 逐字对应：
 *     if (currentFrame == replayFrames.Count - 1) return;
 *     double time = playfield.Clock.CurrentTime;
 *     if (currentFrame < 0 || Math.Abs(replayFrames[currentFrame + 1].Time - time) <= Math.Abs(replayFrames[currentFrame].Time - time))
 *     {
 *         currentFrame++;
 *         <移动光标到 replayFrames[currentFrame].Position>
 *     }
 *
 * 返回这一帧应该移动到的位置；如果本次调用没有前进（已经在最后一帧，或者当前帧仍然比下一帧更近），
 * 返回 `null`——调用方不应该在这种情况下移动光标（官方原逻辑就是"不调用 MousePositionAbsoluteInput"）。
 *
 * `state` 就地修改（`currentFrame` 递增），镜像官方 `OsuModAutopilot` 实例字段的生命周期——
 * 调用方每局开始时用 `createAutopilotCursorState()` 建一份新的，不要跨局复用。
 */
export function advanceAutopilotFrame(
  state: AutopilotCursorState,
  frames: readonly AutopilotFrame[],
  timeMs: number,
): AutopilotPosition | null {
  if (frames.length === 0) return null
  if (state.currentFrame === frames.length - 1) return null

  const current = state.currentFrame < 0 ? null : frames[state.currentFrame]!
  const next = frames[state.currentFrame + 1]!

  if (current === null || Math.abs(next.time - timeMs) <= Math.abs(current.time - timeMs)) {
    state.currentFrame++
    const landed = frames[state.currentFrame]!
    return { x: landed.x, y: landed.y }
  }

  return null
}

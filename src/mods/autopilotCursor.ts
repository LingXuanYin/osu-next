// 24 号票：Autopilot（AP，仅 osu!）光标跟随的纯消费者逻辑。逐字移植自
// `osu.Game.Rulesets.Osu/Mods/OsuModAutopilot.cs` 的 `Update(Playfield)`——官方原话是
// "Very naive implementation of autopilot based on proximity to replay frames"，算法本身极简：
// 给一串按时间排好序的 `(time, position)` 帧，每帧比较"下一帧离当前时间更近还是当前帧更近"，
// 更近就前进一帧，光标跳到那一帧的位置；除此之外没有任何插值。
//
// ⚠️ **本模块只port这个"消费者"，不 build 生成帧的"生成器"**——官方帧来自
// `new OsuAutoGenerator(drawableRuleset.Beatmap, drawableRuleset.Mods).Generate()`，那是给
// Autoplay/Cinema 共用的完整回放生成器（含滑条跟踪、转盘旋转、精确点击时机），属于 25 号票
// （回放：录制、播放与 autoplay）的范围，不是本票能力所及——本票没有生成器可用，也不该在自己的
// 沙盒里再造一个简化版（简化版只按物件起始时间放关键帧会退化成"瞬移"，与官方"跟手感"完全不同，
// 而两份实现日后分道扬镳、互相不认账的风险比"暂时没有 AP 真实效果"更糟）。
//
// **结论写在这里而不是藏在报告里**：AP"生效"（光标真的自动跟着谱面走）依赖 25 号票落地的
// `OsuAutoGenerator` 等价物产出帧数组；在那之前，本模块提供的 `advanceAutopilotFrame` 只是
// "喂给它任意帧数组都能正确复现官方消费算法"，已用合成帧验证，接口就绪、等米下锅。
//
// 官方另一半（`ApplyToDrawableRuleset`）——`inputManager.AllowUserCursorMovement = false`
// （禁用玩家手动移动光标）——是 `Gameplay.svelte`/渲染层的接线，写在报告里，不在本模块范围。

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

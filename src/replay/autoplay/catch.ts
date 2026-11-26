// catch autoplay：逐段照官方 `CatchAutoGenerator`（pinned-b11b274d，`osu.Game.Rulesets.Catch/Replays/CatchAutoGenerator.cs`）移植。
//
// **帧带接盘的绝对位置**（官方 `CatchReplayFrame`：`Position`、`Dashing`、`Actions`）。249 之前这里推的是相对动作（按下 / 松开 moveLeft、moveRight、
// 按匀速冲刺估接盘位置），遇到超级冲刺时 `CatchRuleset` 会把接盘精确收在目标位置，生成器心里的位置却不是——此后每个物件都按错位置去追，
// 演示谱面 16 429 ms 的超级冲刺之后连丢 12 个果实、20.5 s 判失败。官方 Autoplay 的帧本身就是位置，没有这个问题。
//
// **帧格式**：每个官方帧展开成
//   - 一个 `{ action: 'position', x, timeMs, glideTo }` 事件：接盘在这一帧的位置，`glideTo` 是下一帧（官方 `CatchFramedReplayInputHandler.CollectReplayInputs`
//     在相邻两帧之间按时间线性插值接盘位置，见 `CatchRuleset` 的 `glide`）；
//   - 动作集合变化的 `dash` / `moveLeft` / `moveRight` 按下 / 松开事件：官方帧的 `Actions`（`Dashing` → Dash；位置比前一帧大 / 小 → 前一帧加 MoveRight / MoveLeft，
//     `CatchReplayFrame.cs:24-40`）。接盘位置由 `position` 事件给，这些动作不再驱动位移，只供按键计数器与按键叠层显示（官方同样如此：有 `CatcherX` 时不积分按键，`CatcherArea.cs:88-91`）。
//
// **与官方的取舍**：官方按 `Beatmap.HitObjects` 顺序、每个物件后接它的嵌套物件逐个 `moveToNext`；这里直接遍历按时间升序的 `objectStates`（已含嵌套物件）。
// 物件互相重叠（嵌套物件的时间晚于下一个顶层物件）时官方会遇到 `timeAvailable < 0` 直接跳过，这里按时间序，不会出现。

import type { CatchAction, CatchInputEvent, CatchObjectState, CatchPositionEvent, CatchRuleset } from '../../modes/catch/CatchRuleset.ts'
import { BASE_DASH_SPEED, BASE_WALK_SPEED, PLAYFIELD_WIDTH } from '../../modes/catch/geometry.ts'
import type { ReplayFrame } from '../types.ts'

/** 官方 `CatchReplayFrame` 的 `Time` / `Position` / `Dashing`（`Actions` 里的 Dash 就是 `Dashing`；MoveLeft / MoveRight 在下面按相邻帧位置差推出）。 */
interface AutoFrame {
  timeMs: number
  x: number
  dashing: boolean
}

/** 官方 `CatchAutoGenerator.GenerateFrames`（`:27-111`）：每个可接物件（果实 / 水滴 / 小水滴 / 香蕉）一次 `moveToNext`。 */
function generateAutoFrames(objects: readonly CatchObjectState[], halfCatcherWidth: number): AutoFrame[] {
  const frames: AutoFrame[] = []
  // 官方 `Frames.Add` 不排序；个别极端的时间组合（相邻物件仅差不到 1 ms 且要冲刺）会让「StartTime - timeAvailable + 1」晚于下一帧，
  // 而 `ReplayPlayer` 要求帧升序，这里把时刻夹到不早于上一帧。
  const addFrame = (timeMs: number, x: number, dashing = false): void => {
    const previous = frames.length > 0 ? frames[frames.length - 1]!.timeMs : -Infinity
    frames.push({ timeMs: Math.max(timeMs, previous), x, dashing })
  }

  let lastPosition = PLAYFIELD_WIDTH / 2 // `CatchPlayfield.CENTER_X`
  let lastTime = 0

  for (const h of objects) {
    const positionChange = Math.abs(lastPosition - h.x)
    const timeAvailable = h.time - lastTime
    if (timeAvailable < 0) continue

    // 官方 `:46-51`：`positionChange == 0` 时所需速度取 0（`timeAvailable == 0` 时否则是 NaN）；`positionChange > 0 && timeAvailable == 0` 得 +Infinity，行为符合预期。
    const speedRequired = positionChange === 0 ? 0 : positionChange / timeAvailable
    const dashRequired = speedRequired > BASE_WALK_SPEED
    const impossibleJump = speedRequired > BASE_DASH_SPEED

    if (lastPosition - halfCatcherWidth < h.x && lastPosition + halfCatcherWidth > h.x) {
      // 已经在范围内（官方 `:53-59`）：只补一帧，位置与 lastPosition 都不变。
      lastTime = h.time
      addFrame(h.time, lastPosition)
      continue
    }

    if (impossibleJump) {
      addFrame(h.time, h.x)
    } else if (h.hyperDashTarget) {
      addFrame(h.time - timeAvailable, lastPosition)
      addFrame(h.time, h.x)
    } else if (dashRequired) {
      // 分两段：先冲刺再走（官方 `:70-83`）。
      const timeAtNormalSpeed = positionChange / BASE_WALK_SPEED
      const timeWeNeedToSave = timeAtNormalSpeed - timeAvailable
      const timeAtDashSpeed = timeWeNeedToSave / 2
      const midPosition = Math.fround(lastPosition + (h.x - lastPosition) * Math.fround(timeAtDashSpeed / timeAvailable))
      addFrame(h.time - timeAvailable + 1, lastPosition, true)
      addFrame(h.time - timeAvailable + timeAtDashSpeed, midPosition)
      addFrame(h.time, h.x)
    } else {
      const timeBefore = positionChange / BASE_WALK_SPEED
      addFrame(h.time - timeBefore, lastPosition)
      addFrame(h.time, h.x)
    }

    lastTime = h.time
    lastPosition = h.x
  }
  return frames
}

const MOVE_LEFT: CatchAction = 'moveLeft'
const MOVE_RIGHT: CatchAction = 'moveRight'
const DASH: CatchAction = 'dash'

function actionFrame(action: CatchAction, pressed: boolean, timeMs: number): ReplayFrame {
  const event: CatchInputEvent = { action, pressed, timeMs }
  return { timeMs, action: event }
}

/** `ruleset` 必须已经 `loadBeatmap()` 过（`objectStates` 才有内容，且已按时间升序——
 *  `convertBeatmapToCatchObjects` 的既有产出契约）。 */
export function generateCatchAutoplayFrames(ruleset: CatchRuleset): ReplayFrame[] {
  const objects: readonly CatchObjectState[] = ruleset.objectStates
  if (objects.length === 0) return []

  const autoFrames = generateAutoFrames(objects, ruleset.catchWidthHalfForRender)
  const out: ReplayFrame[] = []
  let held = new Set<CatchAction>()

  for (let i = 0; i < autoFrames.length; i++) {
    const f = autoFrames[i]!
    const next = autoFrames[i + 1]
    // 这一帧的动作集合（官方 `Actions`）：`Dashing` → Dash；位置比前一帧大 / 小 → 前一帧加 MoveRight / MoveLeft，
    // 也就是这一帧要和下一帧比（`CatchReplayFrame.cs:33-39`）。
    const actions = new Set<CatchAction>()
    if (f.dashing) actions.add(DASH)
    if (next && next.x > f.x) actions.add(MOVE_RIGHT)
    else if (next && next.x < f.x) actions.add(MOVE_LEFT)

    // 官方 `ReplayState` 的动作集合每帧整体替换；变化的才是按下 / 松开（按键计数器只数新按下的）。先松后按。
    for (const a of held) if (!actions.has(a)) out.push(actionFrame(a, false, f.timeMs))
    for (const a of actions) if (!held.has(a)) out.push(actionFrame(a, true, f.timeMs))
    held = actions

    const position: CatchPositionEvent = { action: 'position', x: f.x, timeMs: f.timeMs }
    if (next) position.glideTo = { x: next.x, timeMs: next.timeMs }
    out.push({ timeMs: f.timeMs, action: position })
  }
  return out
}

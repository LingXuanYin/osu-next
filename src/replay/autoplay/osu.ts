// osu! autoplay：为每个物件生成一组能让 `OsuRuleset` 判出满分（全部 Great/SS）的输入帧。
//
// 只读 `OsuRuleset` 已经算好的公开状态（`circleStates`/`sliderStates`/`spinnerStates`）——不重新
// 解析谱面、不重复难度换算，理由同 `mania.ts`/`taiko.ts` 头注释："直接读判定核心自己已经算好的值"
// 从根上排除了任何 mods/CS 换算分叉的风险。
//
// **本文件目标是"打出全连"**：判定一侧的帧（按下 / 抬键 / 滑条采样 / 转盘）只求稳定判满分；物件之间的光标移动（起始帧 (256, 500)、等待点、Out / In 缓动、1000/60 × rate 步长）
// 153 起照官方 `moveToHitObject`，见 `moveToHitObject`；按键的换手与重叠物件的删帧 / 改键 166 起照官方（`addClickFrames`）；转盘转速 67 起、起点 / 转向 / 坐标公式 / 步长 92 起照官方。circles 直接命中圆心；滑条按固定步长
// （8ms）沿路径连续采样光标位置，跟随圈半径是命中圈半径的 2.4 倍（`OsuRuleset.ts` 的
// `FOLLOW_AREA`），8ms 的采样间距在正常滑条速度下产生的路径位移远小于这个容差；转盘按固定角速度
// 画圆（起点、转向、步长见 `spinnerBody`）：官方 `OsuAutoGenerator.cs:344-347` 的 0.05 rad/ms（约 477rpm，`SPINNER_RADS_PER_MS`），高于官方 OD10 时的最高 bonus
// 门槛（430rpm），所以稳定越过 `spinsRequired`。这是墙钟转速：帧角度先除以 mod 速率（官方同款，见 `spinnerBody`），
// ruleset 计入时再乘回来，所以任何速率下计入的转速都是 0.05 rad/ms。
//
// **`advance()`-先于-`applyInput()` 的顺序陷阱**（`player.ts` 头注释、25 号票报告"最不确定的两处"
// 之一）：`ReplayPlayer.advanceTo()` 对每一帧先调 `ruleset.advance(frame.timeMs)` 再施加这一帧的
// 输入，所以如果在某个关键判定时刻 T 恰好放一个采样点，`advance(T)` 会用**上一个**采样点的（略微
// 滞后的）光标位置去判定这一刻——本文件因此不假设"在 T 有采样就等于判定时读到 T 的精确位置"，而是
// 依赖"采样足够密"这一更宽松的近似：滑条跟随圈/转盘角速度阈值都留了远超过一步滞后所需的裕量。

import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import { inQuad, outQuad } from '../../design/officialEasing.ts'
import type { OsuRuleset, OsuCircleState, OsuSliderState, OsuSpinnerState, OsuInputEvent } from '../../modes/osu/OsuRuleset.ts'
import type { OsuTrackedAction } from '../../modes/osu/cursorTrack.ts'
import type { ReplayFrame } from '../types.ts'

const SLIDER_SAMPLE_STEP_MS = 8
/**
 * 转盘角速度（rad/ms），照官方 `OsuAutoGenerator.cs:344-347`（pinned-b11b274d）：
 *
 *     // 0.05 rad/ms, or ~477 RPM, as per stable.
 *     const float spin_rpm = 0.05f / (2 * MathF.PI) * 60000;
 *     float radsPerMillisecond = float.DegreesToRadians(spin_rpm * 360) / 60000;
 *
 * 先换成 rpm 再换回 rad/ms（官方说是为了方便测自定义转速）；这些是 C# `float` 运算，每一步都舍入到单精度，这里逐步 `Math.fround` 保持一致，
 * 所以结果是 0.05f 附近的那个单精度数，不是双精度的 0.05。`float.DegreesToRadians(x)` = `x * float.Pi / 180`（`float.Pi` = `MathF.PI`）。
 * 477 rpm 高于官方 OD10 时 bonus tick 的最高门槛（430rpm，`OsuRuleset.ts` 的 `maxRps = difficultyRange(od,250,380,430)/60`），所以稳定越过 `spinsRequired`。
 */
const f32 = Math.fround
const SPINNER_PI = f32(Math.PI)
const SPINNER_RPM = f32(f32(f32(0.05) / f32(2 * SPINNER_PI)) * 60000)
const SPINNER_RADS_PER_MS = f32(f32(f32(f32(SPINNER_RPM * 360) * SPINNER_PI) / 180) / 60000)
const SPINNER_RADIUS = 50

// **这里曾经有一套"交错配对"的 workaround，2026-09-12 连同它绕开的那个 bug 一起删掉了**，
// 留档如下，因为它示范了一种很容易反复长回来的错误修法：
//
// 转盘旋转累积原先用 `CursorTrack.samplesBetween(processedUntilMs, upTo)`——一个左开右闭的
// **时间**窗口，而 `ReplayPlayer.advanceTo()` 对每一帧总是"先 `advance(frame.timeMs)` 再施加这一帧
// 自己的输入"。于是只要 `frame.timeMs === action.timeMs`，`advanceSpinner` 就会在这一帧的采样落地
// **之前**把 `processedUntilMs` 推到这个时刻，下一个窗口从"严格大于它"开始，样本精确落在边界上被
// 永久吞掉，`totalRotationDeg` 恒为 0。当时的修法是让第 k 帧的触发时刻用第 (k-1) 个采样点的时刻，
// 把触发与采样错开一格绕过窗口边界。
//
// **那是在症状那一侧打补丁，治不了根**：录制通路的 `frame.timeMs` 由 `action.timeMs` 直接派生
// （`recorder.ts`），它没有、也不可能有这层错位——所以本文件"修好了"，真人打的那一局录下来重看
// 仍然是转盘 0 度（实测：现场 SS / 5976°，回放 F / 0°）。25 号票的回放保真测试也照不出来，
// 因为它的 osu! 夹具只有圆圈和滑条，而 autoplay 的转盘用例直接喂生成器帧、根本不经过 recorder。
//
// 真正的修复在 `cursorTrack.ts`：采样该不该计入取决于**有没有被消费过**（序号游标
// `samplesAfterSeq`），不取决于它落在哪个时间区间。源头修好之后这套错位不但多余，还有害——
// 它让 autoplay 帧与录制帧形状不同，两条路径因此各差一个采样点。故删除，转盘帧与其它所有帧一样
// `frame.timeMs === action.timeMs`。
//
// 滑条跟踪从来不需要这套错位——`isTrackingAt` 用的是 `positionAt` 插值查询任意时刻的位置，不是
// 窗口累加，即使查询时刻本身的采样还没落地，插值/夹取到最近已知点的误差在正常滑条速度下也远小于
// 跟随圈半径，见 `framesForSlider`。

interface Pt {
  time: number
  x: number
  y: number
}

function down(x: number, y: number, timeMs: number, key: OsuTrackedAction): ReplayFrame {
  const action: OsuInputEvent = { kind: 'down', x, y, timeMs, action: key }
  return { timeMs, action }
}

/** 单个键松开（另一个键还按着）：与现场输入同一条信号（`InputCapture.handleRelease` 的 `onActionRelease`）。 */
function actionUp(x: number, y: number, timeMs: number, key: OsuTrackedAction): ReplayFrame {
  const action: OsuInputEvent = { kind: 'actionUp', x, y, timeMs, action: key }
  return { timeMs, action }
}

function move(x: number, y: number, timeMs: number): ReplayFrame {
  const action: OsuInputEvent = { kind: 'move', x, y, timeMs }
  return { timeMs, action }
}

function up(x: number, y: number, timeMs: number): ReplayFrame {
  const action: OsuInputEvent = { kind: 'up', x, y, timeMs }
  return { timeMs, action }
}

/** 复刻 `OsuRuleset` 私有的 `ballPositionAt`——同一份折返/跨段公式，读的是同一批公开字段
 *  （`spanDuration`/`spanCount`/`geometry`/`head`），不是重新推导一遍不同的近似。 */
function ballPositionAt(slider: OsuSliderState, timeMs: number): { x: number; y: number } {
  const clampedT = Math.min(Math.max(timeMs, slider.startTime), slider.endTime)
  const elapsed = clampedT - slider.startTime
  if (slider.spanDuration <= 0) {
    const rel = positionAtProgress(slider.geometry, 0)
    return { x: slider.head.x + rel.x, y: slider.head.y + rel.y }
  }
  const spanIndex = Math.min(slider.spanCount - 1, Math.floor(elapsed / slider.spanDuration))
  const spanStart = spanIndex * slider.spanDuration
  const timeProgress = Math.min(1, Math.max(0, (elapsed - spanStart) / slider.spanDuration))
  const reversed = spanIndex % 2 === 1
  const pathProgress = reversed ? 1 - timeProgress : timeProgress
  const rel = positionAtProgress(slider.geometry, pathProgress)
  return { x: slider.head.x + rel.x, y: slider.head.y + rel.y }
}

/** 滑条跟随用的采样帧（不含起点的按下帧，含 `endTime` 的末帧）。步长 8 ms 是判定一侧的取舍，不是官方的 60 Hz，见 `generateOsuAutoplayFrames` 头注释。 */
function sliderSamples(slider: OsuSliderState): Pt[] {
  const samples: Pt[] = []
  for (let t = slider.startTime + SLIDER_SAMPLE_STEP_MS; t < slider.endTime; t += SLIDER_SAMPLE_STEP_MS) {
    const pos = ballPositionAt(slider, t)
    samples.push({ time: t, x: pos.x, y: pos.y })
  }
  const tailPos = ballPositionAt(slider, slider.endTime)
  samples.push({ time: slider.endTime, x: tailPos.x, y: tailPos.y })
  return samples
}

/** 官方 `OsuAutoGeneratorBase.CirclePosition`（`:118`）：`(cos t · r, sin t · r)`，先算双精度再转 float。 */
function circleOffset(angleRad: number, radius: number): { x: number; y: number } {
  return { x: f32(Math.cos(angleRad) * radius), y: f32(Math.sin(angleRad) * radius) }
}

/**
 * 官方 `OsuAutoGenerator.calcSpinnerStartPosAndDirection`（`:187-228`，pinned-b11b274d）：从前一帧的光标位置 `prev` 定转盘的起点与转向。
 * 圈外：起点是从 prev 到圆的切线点，转向 -1（`asin(R/d) > 0` 恒成立）；圈内：圆上离 prev 最近的点，转向 +1；恰在圆心：圆心上方 R 处，转向 +1。
 * 逐行照抄，C# `float` 运算每步 `f32`。**旋转切线向量那两行是官方既有写法**（`:211-212`）：第二行的 `X` 已经是上一行改写之后的新值，不是标准旋转，
 * 照抄、不要「修正」成标准旋转（改了起点就和官方不同）。
 */
function spinnerStartAndDirection(centre: { x: number; y: number }, prev: { x: number; y: number }): { start: { x: number; y: number }; direction: 1 | -1 } {
  let ox = f32(centre.x - prev.x)
  let oy = f32(centre.y - prev.y)
  const length = f32(Math.sqrt(f32(f32(ox * ox) + f32(oy * oy))))
  if (length > SPINNER_RADIUS) {
    const distToTangentPoint = f32(Math.sqrt(f32(f32(length * length) - f32(SPINNER_RADIUS * SPINNER_RADIUS))))
    const angle = f32(Math.asin(f32(SPINNER_RADIUS / length)))
    const direction: 1 | -1 = angle > 0 ? -1 : 1
    const cos = f32(Math.cos(angle))
    const sin = f32(Math.sin(angle))
    ox = f32(f32(ox * cos) - f32(oy * sin))
    oy = f32(f32(ox * sin) + f32(oy * cos)) // 官方写法：这里的 ox 已是上一行的新值（:211-212）
    const norm = f32(Math.sqrt(f32(f32(ox * ox) + f32(oy * oy))))
    const scale = f32(1 / norm)
    ox = f32(f32(ox * scale) * distToTangentPoint)
    oy = f32(f32(oy * scale) * distToTangentPoint)
    return { start: { x: f32(prev.x + ox), y: f32(prev.y + oy) }, direction }
  }
  if (length > 0) {
    const k = f32(SPINNER_RADIUS / length)
    return { start: { x: f32(centre.x - f32(ox * k)), y: f32(centre.y - f32(oy * k)) }, direction: 1 }
  }
  return { start: { x: centre.x, y: f32(centre.y - SPINNER_RADIUS) }, direction: 1 }
}

/**
 * 转盘的光标帧，照官方 `OsuAutoGenerator.addHitObjectClickFrames` 的转盘分支（`:343-377`，pinned-b11b274d）：
 *   - 起点与转向：由调用方给（前一帧的光标位置经 `spinnerStartAndDirection`）；第一帧（按下）就在这个起点；
 *   - 起始角 = `atan2(起点 - 圆心)`（半径为 0 取 0）；每步 `angle += (float)t · 方向 · 角速度`；位置 = 圆心 + `CirclePosition(angle, 50)` = `(cos, sin) · 50`；
 *   - 步长 `GetFrameDelay(t)` = `1000/60 × rate(t)`（`OsuAutoGeneratorBase.cs:80`，`ModRateAdjust.cs:26` 是乘；即真实时间恒为 60 Hz），帧时刻取整（`(int)nextFrame`），最后一帧落在 `endTime`；
 *   - 角速度按墙钟算：每一步的谱面时间差 ÷ 上一帧时刻的 mod 速率（`ApplyModsToTimeDelta`，`OsuAutoGeneratorBase.cs:58-66`）× 角速度，单精度累加。ruleset 计入时再乘回速率
 *     （47v，`SpinnerRotationTracker.cs:106-107`），所以计入量恒为每谱面 ms `SPINNER_RADS_PER_MS`（0.05 rad/ms），与速率无关。
 * 判定一侧（`OsuRuleset.advanceSpinner`）按相邻采样的有符号角度差累加、折叠到 ±180°，转向不影响计数。
 */
function spinnerBody(spinner: OsuSpinnerState, rateAt: (trackTimeMs: number) => number, start: { x: number; y: number }, direction: 1 | -1): { mids: Pt[]; end: { x: number; y: number } } {
  const centre = { x: spinner.x, y: spinner.y }
  const mids: Pt[] = []

  const dx = f32(start.x - centre.x)
  const dy = f32(start.y - centre.y)
  const radius = f32(Math.sqrt(f32(f32(dx * dx) + f32(dy * dy))))
  let angleRad = radius === 0 ? 0 : f32(Math.atan2(dy, dx))
  const positionAtAngle = (a: number): { x: number; y: number } => {
    const o = circleOffset(a, SPINNER_RADIUS)
    return { x: f32(centre.x + o.x), y: f32(centre.y + o.y) }
  }
  const advance = (previous: number, t: number): void => {
    // (float)(ApplyModsToTimeDelta(previousFrame, t) * spinnerDirection) * radsPerMillisecond
    angleRad = f32(angleRad + f32(f32(((t - previous) / rateAt(previous)) * direction) * SPINNER_RADS_PER_MS))
  }

  let previous = spinner.startTime
  for (let next = spinner.startTime + (1000 / 60) * rateAt(spinner.startTime); next < spinner.endTime; next += (1000 / 60) * rateAt(next)) {
    advance(previous, next)
    const pos = positionAtAngle(angleRad)
    mids.push({ time: Math.trunc(next), x: pos.x, y: pos.y })
    previous = next
  }
  advance(previous, spinner.endTime)
  const end = positionAtAngle(angleRad)
  mids.push({ time: spinner.endTime, x: end.x, y: end.y })
  return { mids, end }
}

/** 官方 `AutoGenerator.KEY_UP_DELAY`（`AutoGenerator.cs:17`）：抬键帧比物件结束晚这么久。生成过程里用官方的时刻（移动帧的起点、重叠物件的删帧窗口都读它）；
 *  输出里那一下 `up` 只晚 1 ms（转盘 0 ms），见 `generateOsuAutoplayFrames` 头注释。 */
const KEY_UP_DELAY_MS = 50
/** 官方 `getReactionTime`（`:283`）的基数：`ApplyModsToRate(t, 100)`。 */
const REACTION_TIME_MS = 100
/** 官方 `Generate`（`:76`）：起始帧在第一个物件之前 1500 ms，位置 (256, 500)。 */
const START_FRAME_LEAD_MS = 1500
const START_POSITION = { x: 256, y: 500 }
/** 官方 `OsuAutoGenerator.MIN_FRAME_SEPARATION_FOR_ALTERNATING`（`:24`）：与上一帧的间隔小于它，就逐个换手。 */
const MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS = 266

/**
 * 官方 `Replay.Frames` 里的一帧（`OsuReplayFrame`）：时刻、位置、按着的键。`keyUp` 对应官方的 `OsuKeyUpReplayFrame`（`:400-406`，物件结束后 `KEY_UP_DELAY` 的那一帧），
 * `up` 是它在输出里那一下松开的时刻与位置。只在生成过程里存在，最后由 `toInputEvents` 变成输入事件。
 */
interface AutoFrame {
  time: number
  x: number
  y: number
  actions: OsuTrackedAction[]
  keyUp: boolean
  up?: Pt
}

/** 一次生成的状态：官方的 `Frames` 与 `buttonIndex`（`:67`，偶数左键、奇数右键）。 */
interface Generator {
  readonly frames: AutoFrame[]
  buttonIndex: number
  readonly rateAt: (trackTimeMs: number) => number
}

/** 官方 `FindInsertionIndex`（`OsuAutoGeneratorBase.cs:96-114`）：同时刻的帧之后第一个位置。 */
function insertionIndex(frames: readonly AutoFrame[], time: number): number {
  let lo = 0
  let hi = frames.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (frames[mid]!.time <= time) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** 官方 `AddFrameToReplay`（`OsuAutoGeneratorBase.cs:116`）。 */
function addFrame(frames: AutoFrame[], frame: AutoFrame): void {
  frames.splice(insertionIndex(frames, frame.time), 0, frame)
}

/**
 * 官方 `Interpolation.ValueAt(time, Vector2, Vector2, startTime, endTime, easing)`（osu-framework `Interpolation.cs:351-361`，`pinned-framework-2026.629.0`）：
 * `current`、`duration` 先落成 float，`t = (float)easing(current / duration)`（float 除法），`val1 + t * (val2 - val1)` 每步单精度。
 * `Easing.Out` = `t (2 − t)`、`Easing.In` = `t²`（`DefaultEasingFunction.cs:46-52`）。
 */
function easedPosition(time: number, from: { x: number; y: number }, to: { x: number; y: number }, startTime: number, endTime: number, easing: 'out' | 'in'): { x: number; y: number } {
  const current = f32(time - startTime)
  const duration = f32(endTime - startTime)
  if (duration === 0 || current === 0) return { x: f32(from.x), y: f32(from.y) }
  const p = f32(current / duration)
  const t = f32(easing === 'out' ? outQuad(p) : inQuad(p))
  return { x: f32(f32(from.x) + f32(t * f32(f32(to.x) - f32(from.x)))), y: f32(f32(from.y) + f32(t * f32(f32(to.y) - f32(from.y)))) }
}

/**
 * 官方 `OsuAutoGenerator.moveToHitObject`（`:232-275`，`pinned-b11b274d`），逐条照抄：
 *   1. 等到「看得见并反应过来」：`waitTime = StartTime − max(0, TimePreempt − 100 × rate(StartTime − TimePreempt))`，晚于上一帧就在那个时刻补一帧（位置不变、按键照上一帧）；
 *   2. 谱面时间差（`ApplyModsToTimeDelta`：÷ 上一帧时刻的速率）非负才移动。上一帧是抬键帧、且没有等待过：先把它的位置挪到
 *      「以 `Frames[^2]` 的时刻为起点、StartTime 为终点的缓动曲线」在它那一刻的位置，从那里接着缓动；
 *   3. 从上一帧起每 `GetFrameDelay`（1000/60 × rate）一帧，位置 = 以上一帧时刻为起点的缓动，帧时刻取整，按键照上一帧，直到 StartTime；
 *   4. 换手计数（`:270-274`）：谱面时间差在 [0, 266) 内 `buttonIndex++`，否则归 0。
 */
function moveToHitObject(gen: Generator, startTime: number, preemptMs: number, target: { x: number; y: number }, easing: 'out' | 'in'): void {
  const { frames, rateAt } = gen
  let lastFrame = frames[frames.length - 1]!

  const waitTime = startTime - Math.max(0, preemptMs - REACTION_TIME_MS * rateAt(startTime - preemptMs))
  let hasWaited = false
  if (waitTime > lastFrame.time) {
    lastFrame = { time: waitTime, x: lastFrame.x, y: lastFrame.y, actions: [...lastFrame.actions], keyUp: false }
    hasWaited = true
    addFrame(frames, lastFrame)
  }

  const timeDifference = (startTime - lastFrame.time) / rateAt(lastFrame.time)
  const lastLastFrame = frames.length >= 2 ? frames[frames.length - 2]! : null

  if (timeDifference >= 0) {
    if (lastLastFrame !== null && lastFrame.keyUp && !hasWaited) {
      const pos = easedPosition(lastFrame.time, lastFrame, target, lastLastFrame.time, startTime, easing)
      lastFrame.x = pos.x
      lastFrame.y = pos.y
    }
    const lastPosition = { x: lastFrame.x, y: lastFrame.y }
    const frameDelay = (time: number): number => (1000 / 60) * rateAt(time)
    for (let time = lastFrame.time + frameDelay(lastFrame.time); time < startTime; time += frameDelay(time)) {
      const pos = easedPosition(time, lastPosition, target, lastFrame.time, startTime, easing)
      addFrame(frames, { time: Math.trunc(time), x: pos.x, y: pos.y, actions: [...lastFrame.actions], keyUp: false })
    }
  }

  gen.buttonIndex = timeDifference >= 0 && timeDifference < MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS ? gen.buttonIndex + 1 : 0
}

interface ClickObject {
  startTime: number
  startPos: { x: number; y: number }
  /** 官方 `hEndTime (+ endDelay)`：抬键帧的时刻（物件结束 + `KEY_UP_DELAY`，转盘再 + 1）。 */
  keyUpTime: number
  /** 输出里那一下 `up` 的时刻。 */
  upTime: number
  endPos: { x: number; y: number }
  /** 物件自己的中间帧（滑条跟随、转盘转动），拿到这一次用的键；返回抬键帧的位置（不返回就是 `endPos`）。 */
  body?: (key: OsuTrackedAction) => { x: number; y: number }
}

/**
 * 官方 `OsuAutoGenerator.addHitObjectClickFrames`（`:286-396`，`pinned-b11b274d`）的键与帧：
 *   - 按下帧取键：`buttonIndex` 偶数左键、奇数右键（`:290`）；
 *   - 前一帧（按时刻，不晚于按下帧的最后一帧）还按着键：取到同一个键就换成另一个（`:314-319`）；
 *   - 然后「我们总是跟随最近的滑条 / 转盘」：删掉夹在这个物件按下帧与抬键帧时刻（含）之间的所有帧（`:321-325`），再把之后所有帧（最后一帧若是松开则不动）的键改成现在这个（`:327-338`）；
 *   - 抬键帧只在没有更晚的帧时才追加（`:394`），所以先结束的物件、被它盖住的抬键帧都不会出现。
 */
function addClickFrames(gen: Generator, o: ClickObject): void {
  const { frames } = gen
  let key: OsuTrackedAction = gen.buttonIndex % 2 === 0 ? 'primary' : 'secondary'
  const startFrame: AutoFrame = { time: o.startTime, x: o.startPos.x, y: o.startPos.y, actions: [key], keyUp: false }

  const index = insertionIndex(frames, startFrame.time) - 1
  if (index >= 0) {
    const previousActions = frames[index]!.actions
    if (previousActions.length > 0) {
      if (previousActions.includes(key)) {
        key = key === 'primary' ? 'secondary' : 'primary'
        startFrame.actions = [key]
      }
      const endIndex = insertionIndex(frames, o.keyUpTime)
      if (index < frames.length - 1) frames.splice(index + 1, Math.max(0, endIndex - (index + 1)))
      for (let j = index + 1; j < frames.length; j++) {
        const frame = frames[j]!
        // 不动那些「松开」的帧：最后一帧只有在它的键与前一帧相同时才改。
        if (j < frames.length - 1 || (frame.actions.length === previousActions.length && frame.actions.every((a, i) => a === previousActions[i]))) frame.actions = [key]
      }
    }
  }
  addFrame(frames, startFrame)

  const end = o.body?.(key) ?? o.endPos
  if (frames[frames.length - 1]!.time <= o.keyUpTime) {
    addFrame(frames, { time: o.keyUpTime, x: end.x, y: end.y, actions: [], keyUp: true, up: { time: o.upTime, x: end.x, y: end.y } })
  }
}

/**
 * 把官方的帧列表（时刻、位置、按着的键）变成输入事件：按键集合比前一帧多了键就是 `down`（带键），少了键：全松开是合并的 `up`、还剩一个键按着是 `actionUp`，没变就是 `move`。
 * 抬键帧的 `up` 用输出时刻（见 `ClickObject.upTime`），它的位置被 `moveToHitObject` 挪过的话另出一个 `move`。
 */
function toInputEvents(frames: readonly AutoFrame[]): ReplayFrame[] {
  const out: ReplayFrame[] = []
  let held: OsuTrackedAction[] = []
  for (const f of frames) {
    if (f.keyUp) {
      const u = f.up!
      if (held.length > 0) out.push(up(u.x, u.y, u.time))
      if (f.x !== u.x || f.y !== u.y) out.push(move(f.x, f.y, f.time))
      held = []
      continue
    }
    const gained = f.actions.filter((a) => !held.includes(a))
    const lost = held.filter((a) => !f.actions.includes(a))
    if (lost.length > 0) {
      if (f.actions.length === 0) out.push(up(f.x, f.y, f.time))
      else for (const a of lost) out.push(actionUp(f.x, f.y, f.time, a))
    }
    for (const a of gained) out.push(down(f.x, f.y, f.time, a))
    if (lost.length === 0 && gained.length === 0) out.push(move(f.x, f.y, f.time))
    held = f.actions
  }
  // 稳定排序：抬键的输出时刻早于它自己的帧时刻，其余帧本来就按时刻排好。
  return out.sort((a, b) => a.timeMs - b.timeMs)
}

/**
 * `ruleset` 必须已经 `loadBeatmap()` 过（`circleStates`/`sliderStates`/`spinnerStates` 才有内容）。
 * `rateAt`：谱面时刻上的 mod 速率（官方 `OsuAutoGenerator(beatmap, mods)` 读的 `IApplicableToRate` 连乘），由调用方按这一局的 mods 给；
 * 用户倍速不在里面。移动帧的等待点与步长、转盘的步长与角速度读它，不传就是 1。
 *
 * 结构照官方 `OsuAutoGenerator.Generate`（`:69-92`）：起始帧 (256, 500)（第一个物件之前 1500 ms）；然后按谱面顺序，每个物件先 `moveToHitObject`
 * 缓动过去，再出它自己的按下 / 滑条采样 / 转盘帧 / 抬键帧（`addClickFrames`）。`SpinsRequired == 0` 的转盘官方直接返回（`:156-158`），什么都不出，也不算「前一帧」。
 * 官方每个物件结束后 `Frames[^1]` 是它的抬键帧（物件结束 + 50 ms，转盘再 + 1 ms），位置是物件的末位置——后一个物件的移动从那里起步。
 *
 * 166：生成过程里维护的就是官方的帧列表（每帧带按着的键），重叠物件上「删掉夹在中间的帧、改写按键」（`:321-338`）、按键交替（`:270-274`、`:290`、`:314-319`）都在这个列表上照官方做；
 * 最后才把列表变成输入事件（`toInputEvents`）。与官方列表仍有两处刻意的不同，都是判定一侧的取舍：
 *   - 滑条的跟随帧是 8 ms 一帧（官方 `GetFrameDelay`，60 Hz），判定对光标位置的滞后留足了余量；
 *   - 抬键帧在输出里的 `up` 只比物件结束晚 1 ms（转盘 0 ms），官方是 50 ms（转盘 51）。生成过程里（移动起点、删帧窗口、换手的间隔）用的是官方的抬键帧时刻。
 */
export function generateOsuAutoplayFrames(ruleset: OsuRuleset, rateAt: (trackTimeMs: number) => number = () => 1): ReplayFrame[] {
  type Entry =
    | { order: number; kind: 'circle'; state: OsuCircleState }
    | { order: number; kind: 'slider'; state: OsuSliderState }
    | { order: number; kind: 'spinner'; state: OsuSpinnerState }
  const entries: Entry[] = []
  // `circleStates` 同时包含独立圆圈与滑条头（`sliderRef` 非 null 时是后者）——滑条头的按下帧
  // 由滑条一并生成（它需要把头按下的时刻当成跟踪区间的起点），这里跳过避免重复。
  for (const c of ruleset.circleStates) if (!c.sliderRef) entries.push({ order: c.beatmapOrder, kind: 'circle', state: c })
  for (const s of ruleset.sliderStates) entries.push({ order: s.beatmapOrder, kind: 'slider', state: s })
  for (const sp of ruleset.spinnerStates) if (sp.spinsRequired > 0) entries.push({ order: sp.beatmapOrder, kind: 'spinner', state: sp })
  entries.sort((a, b) => a.order - b.order)

  // 官方起始帧的时刻是 `HitObjects[0].StartTime − 1500`，第一个物件即便是不出帧的短转盘也算。
  let firstStart = Infinity
  let firstOrder = Infinity
  const consider = (order: number, startTime: number): void => {
    if (order < firstOrder) {
      firstOrder = order
      firstStart = startTime
    }
  }
  for (const c of ruleset.circleStates) consider(c.beatmapOrder, c.time)
  for (const s of ruleset.sliderStates) consider(s.beatmapOrder, s.startTime)
  for (const sp of ruleset.spinnerStates) consider(sp.beatmapOrder, sp.startTime)
  if (firstOrder === Infinity) return []

  const gen: Generator = { frames: [], buttonIndex: 0, rateAt }
  const { frames } = gen
  addFrame(frames, { time: firstStart - START_FRAME_LEAD_MS, x: START_POSITION.x, y: START_POSITION.y, actions: [], keyUp: false })

  for (const e of entries) {
    if (e.kind === 'circle') {
      const c = e.state
      moveToHitObject(gen, c.time, c.preemptMs, c, 'out')
      addClickFrames(gen, { startTime: c.time, startPos: c, keyUpTime: c.time + KEY_UP_DELAY_MS, upTime: c.time + 1, endPos: c })
    } else if (e.kind === 'slider') {
      const s = e.state
      moveToHitObject(gen, s.startTime, s.preemptMs, s.head, 'out')
      const samples = sliderSamples(s)
      const tail = samples[samples.length - 1]!
      addClickFrames(gen, {
        startTime: s.startTime,
        startPos: s.head,
        keyUpTime: s.endTime + KEY_UP_DELAY_MS,
        upTime: s.endTime + 1,
        endPos: tail,
        body: (key) => {
          for (const p of samples) addFrame(frames, { time: p.time, x: p.x, y: p.y, actions: [key], keyUp: false })
          return tail
        },
      })
    } else {
      const sp = e.state
      const centre = { x: sp.x, y: sp.y }
      const last = frames[frames.length - 1]!
      const { start, direction } = spinnerStartAndDirection(centre, last)
      // 官方 `:162-168`：从圈外进来用 In（不要缓出，移到位就开始转），否则用 Out。
      const offsetX = f32(centre.x - last.x)
      const offsetY = f32(centre.y - last.y)
      const outside = f32(Math.sqrt(f32(f32(offsetX * offsetX) + f32(offsetY * offsetY)))) > SPINNER_RADIUS
      moveToHitObject(gen, sp.startTime, sp.preemptMs, start, outside ? 'in' : 'out')
      const { mids, end } = spinnerBody(sp, rateAt, start, direction)
      addClickFrames(gen, {
        startTime: sp.startTime,
        startPos: start,
        keyUpTime: sp.endTime + KEY_UP_DELAY_MS + 1,
        // 最后一个采样点上松手：与最后那条 move 同刻，排序稳定所以仍排在它之后，
        // 那一次 `advance()` 会先把 move 的采样扫进积分再判定转盘。
        upTime: sp.endTime,
        endPos: end,
        body: (key) => {
          for (const p of mids) addFrame(frames, { time: p.time, x: p.x, y: p.y, actions: [key], keyUp: false })
          return end
        },
      })
    }
  }

  return toInputEvents(frames)
}

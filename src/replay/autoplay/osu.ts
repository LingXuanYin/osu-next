// osu! autoplay：为每个物件生成一组能让 `OsuRuleset` 判出满分（全部 Great/SS）的输入帧。
//
// 只读 `OsuRuleset` 已经算好的公开状态（`circleStates`/`sliderStates`/`spinnerStates`）——不重新
// 解析谱面、不重复难度换算，理由同 `mania.ts`/`taiko.ts` 头注释："直接读判定核心自己已经算好的值"
// 从根上排除了任何 mods/CS 换算分叉的风险。
//
// **本文件目标是"打出全连"，不是复刻官方 Autoplay 的运镜观感**（缓动曲线/225BPM 换手
// 都不在这里——见 25 号票最终报告"已知偏离"一节；转盘转速 67 起照官方）。circles 直接命中圆心；滑条按固定步长
// （8ms）沿路径连续采样光标位置，跟随圈半径是命中圈半径的 2.4 倍（`OsuRuleset.ts` 的
// `FOLLOW_AREA`），8ms 的采样间距在正常滑条速度下产生的路径位移远小于这个容差；转盘按固定角速度
// 画圆：官方 `OsuAutoGenerator.cs:344-347` 的 0.05 rad/ms（约 477rpm，`SPINNER_RADS_PER_MS`），高于官方 OD10 时的最高 bonus
// 门槛（430rpm），所以稳定越过 `spinsRequired`。这是墙钟转速：帧角度先除以 mod 速率（官方同款，见 `framesForSpinner`），
// ruleset 计入时再乘回来，所以任何速率下计入的转速都是 0.05 rad/ms。
//
// **`advance()`-先于-`applyInput()` 的顺序陷阱**（`player.ts` 头注释、25 号票报告"最不确定的两处"
// 之一）：`ReplayPlayer.advanceTo()` 对每一帧先调 `ruleset.advance(frame.timeMs)` 再施加这一帧的
// 输入，所以如果在某个关键判定时刻 T 恰好放一个采样点，`advance(T)` 会用**上一个**采样点的（略微
// 滞后的）光标位置去判定这一刻——本文件因此不假设"在 T 有采样就等于判定时读到 T 的精确位置"，而是
// 依赖"采样足够密"这一更宽松的近似：滑条跟随圈/转盘角速度阈值都留了远超过一步滞后所需的裕量。

import { positionAtProgress } from '../../beatmap/sliderPath.ts'
import type { OsuRuleset, OsuSliderState, OsuSpinnerState, OsuInputEvent } from '../../modes/osu/OsuRuleset.ts'
import type { ReplayFrame } from '../types.ts'

const SLIDER_SAMPLE_STEP_MS = 8
const SPINNER_SAMPLE_STEP_MS = 8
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

function down(x: number, y: number, timeMs: number): ReplayFrame {
  const action: OsuInputEvent = { kind: 'down', x, y, timeMs }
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

function framesForSlider(slider: OsuSliderState): ReplayFrame[] {
  const frames: ReplayFrame[] = [down(slider.head.x, slider.head.y, slider.startTime)]
  for (let t = slider.startTime + SLIDER_SAMPLE_STEP_MS; t < slider.endTime; t += SLIDER_SAMPLE_STEP_MS) {
    const pos = ballPositionAt(slider, t)
    frames.push(move(pos.x, pos.y, t))
  }
  const tailPos = ballPositionAt(slider, slider.endTime)
  frames.push(move(tailPos.x, tailPos.y, slider.endTime))
  frames.push(up(tailPos.x, tailPos.y, slider.endTime + 1))
  return frames
}

function spinnerPositionAt(spinner: OsuSpinnerState, angleRad: number): { x: number; y: number } {
  return { x: spinner.x + SPINNER_RADIUS * Math.sin(angleRad), y: spinner.y + SPINNER_RADIUS * Math.cos(angleRad) }
}

/**
 * 角速度按墙钟算：每一步的角度增量 = 谱面时间差 ÷ 上一步时刻的 mod 速率 × 角速度，照官方 `OsuAutoGenerator.cs:361-373`（`:357-370` 的循环，单精度累加：
 * `angle += (float)t * radsPerMillisecond`）的 `ApplyModsToTimeDelta(previousFrame, nextFrame)`（`OsuAutoGeneratorBase.cs:58-66`）。ruleset 计入时再乘回速率（47v，
 * `SpinnerRotationTracker.cs:106-107`），所以计入量恒为每谱面 ms `SPINNER_RADS_PER_MS`（0.05 rad/ms），与速率无关。
 */
function framesForSpinner(spinner: OsuSpinnerState, rateAt: (trackTimeMs: number) => number): ReplayFrame[] {
  const times: number[] = []
  for (let t = spinner.startTime; t < spinner.endTime; t += SPINNER_SAMPLE_STEP_MS) times.push(t)
  times.push(spinner.endTime)

  let angleRad = 0
  const first = spinnerPositionAt(spinner, angleRad)
  const frames: ReplayFrame[] = [down(first.x, first.y, times[0]!)]

  for (let k = 1; k < times.length; k++) {
    const previous = times[k - 1]!
    const t = times[k]!
    angleRad = f32(angleRad + f32(f32((t - previous) / rateAt(previous)) * SPINNER_RADS_PER_MS))
    const pos = spinnerPositionAt(spinner, angleRad)
    frames.push(move(pos.x, pos.y, t))
  }

  // 最后一个采样点上松手：它与上一条 move 同刻，排序稳定所以仍排在 move 之后，
  // 那一次 `advance()` 会先把 move 的采样扫进积分再判定转盘。
  const last = times[times.length - 1]!
  const lastPos = spinnerPositionAt(spinner, angleRad)
  frames.push(up(lastPos.x, lastPos.y, last))
  return frames
}

/**
 * `ruleset` 必须已经 `loadBeatmap()` 过（`circleStates`/`sliderStates`/`spinnerStates` 才有内容）。
 * `rateAt`：谱面时刻上的 mod 速率（官方 `OsuAutoGenerator(beatmap, mods)` 读的 `IApplicableToRate` 连乘），由调用方按这一局的 mods 给；
 * 用户倍速不在里面。只有转盘读它，不传就是 1。
 */
export function generateOsuAutoplayFrames(ruleset: OsuRuleset, rateAt: (trackTimeMs: number) => number = () => 1): ReplayFrame[] {
  const frames: ReplayFrame[] = []

  // `circleStates` 同时包含独立圆圈与滑条头（`sliderRef` 非 null 时是后者）——滑条头的按下帧
  // 由 `framesForSlider` 一并生成（它需要把头按下的时刻当成跟踪区间的起点），这里跳过避免重复。
  for (const c of ruleset.circleStates) {
    if (c.sliderRef) continue
    frames.push(down(c.x, c.y, c.time))
    frames.push(up(c.x, c.y, c.time + 1))
  }

  for (const s of ruleset.sliderStates) frames.push(...framesForSlider(s))
  for (const sp of ruleset.spinnerStates) frames.push(...framesForSpinner(sp, rateAt))

  frames.sort((a, b) => a.timeMs - b.timeMs)
  return withKeyActions(frames)
}

/** 官方 `OsuAutoGenerator.MIN_FRAME_SEPARATION_FOR_ALTERNATING`（`:24`）：与上一次抬键的间隔小于它，就逐个换手。 */
const MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS = 266

/**
 * 25e：给按下帧补上动作（`primary` = 左键、`secondary` = 右键），按键计数器在 autoplay 里靠它数左右键。规则照官方 `OsuAutoGenerator`（`pinned-b11b274d`）：
 * 默认左键（`:290` 的 `buttonIndex % 2 == 0`）；与上一次抬键的间隔小于 266 ms 则 `buttonIndex++`、否则归 0（`:271-274`）；上一个键还按着、
 * 且这次取到的是同一个键时换到另一个（`:306-320`）。
 * 简化：官方的抬键比物件末尾晚 `KEY_UP_DELAY`（50 ms），本文件的抬键帧只晚 1 ms，所以间隔的起点差一个常量，只影响交替边界附近落哪只手，计数以外没有任何读者。
 * 判定不受影响：`OsuRuleset` 对带动作的按下另记「按键分别的按住区间」，而合并的 `up` 帧会把它们一并闭合（`closeAllActionsAt`），等价于之前没有动作时的合并判据。
 */
function withKeyActions(frames: ReplayFrame[]): ReplayFrame[] {
  let buttonIndex = 0
  let lastUpMs: number | null = null
  let held: 'primary' | 'secondary' | null = null
  return frames.map((frame) => {
    const input = frame.action as OsuInputEvent
    if (input.kind === 'up') {
      held = null
      lastUpMs = frame.timeMs
      return frame
    }
    if (input.kind !== 'down') return frame
    const gap = lastUpMs === null ? Infinity : frame.timeMs - lastUpMs
    buttonIndex = gap >= 0 && gap < MIN_FRAME_SEPARATION_FOR_ALTERNATING_MS ? buttonIndex + 1 : 0
    let action: 'primary' | 'secondary' = buttonIndex % 2 === 0 ? 'primary' : 'secondary'
    if (held === action) action = action === 'primary' ? 'secondary' : 'primary'
    held = action
    return { timeMs: frame.timeMs, action: { ...input, action } satisfies OsuInputEvent }
  })
}

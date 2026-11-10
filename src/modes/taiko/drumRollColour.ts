// 18b 块 B5（票面「范围追加 D240」、裁定 5；设计 notes-05 §2 块 B5）：鼓卷颜色（按 tick 计数插值，100 ms 过渡）与判定后的淡出。
//
// 纯函数，只算数。颜色输出是 0xRRGGBB。
//
// 官方出处（`pinned-b11b274d`，路径相对 osu.Game.Rulesets.Taiko/）：
//   - Objects/Drawables/DrawableDrumRoll.cs:30 rolling_hits_for_engaged_colour = 5；:40 rollingHits；
//     :70-71 colourIdle = colours.YellowDark，colourEngaged = colours.YellowDarker；:97 OnFree 时 rollingHits = 0；
//     :140-153 onNewResult：只看 DrawableDrumRollTick 的结果，IsHit 则 rollingHits++，否则 rollingHits--，Math.Clamp(0, 5)，updateColour(100)；
//     :187-206 updateColour：newColour = Interpolation.ValueAt(rollingHits / 5, colourIdle, colourEngaged, 0, 1)；
//       fadeDuration == 0（RecreatePieces 调用，:90）直接写 AccentColour；否则 FadeAccent(newColour, fadeDuration)（:204-205）。
//     :166-175 UpdateHitStateTransforms：Hit 或 Miss → this.FadeOut(100)，起点 HitStateUpdateTime（容器的 TimeAbsolute，即 endTime）。
//   - Graphics/IHasAccentColour.cs:26-28 FadeAccent(colour, duration = 0, easing = Easing.None)：TransformTo(AccentColour)，线性。
//   - Graphics/OsuColour.cs:332-333 YellowDark = #eeaa00，YellowDarker = #cc6600。
//   - 框架 `osu.Framework/Utils/Interpolation.cs:258-279`：Color4 插值在线性光空间（ToLinear → 线性插值 → ToSRGB），
//     sRGB 的换算是 `osu.Framework/Extensions/Color4Extensions/Color4Extensions.cs:23`（c ≤ 0.04045 ? c/12.92 : ((c+0.055)/1.055)^2.4）
//     与 :39（c < 0.0031308 ? 12.92c : 1.055·c^(1/2.4) − 0.055）。设计 notes-05 写的『逐通道线性』与官方不一致，这里按官方做。
//   - 过渡的起点：每次计数变化时，若上一段过渡还没走完，框架 TargetGroupingTransformTracker 把它冻结在新变化的时刻（u.Apply(t.StartTime)），
//     新过渡从冻结值出发（:128-143、:153-157）。下面的 `valueAt` 按这个递推。

/** 进入『完全投入』颜色需要的连续命中数（DrawableDrumRoll.cs:30）。 */
export const DRUM_ROLL_ENGAGED_HITS = 5
/** YellowDark，idle 颜色（OsuColour.cs:332）。 */
export const DRUM_ROLL_IDLE_COLOUR = 0xeeaa00
/** YellowDarker，engaged 颜色（OsuColour.cs:333）。 */
export const DRUM_ROLL_ENGAGED_COLOUR = 0xcc6600
/** 每次计数变化的颜色过渡时长（DrawableDrumRoll.cs:152 `updateColour(100)`）。 */
export const DRUM_ROLL_COLOUR_FADE_MS = 100
/** 判定后的淡出时长（DrawableDrumRoll.cs:172 `FadeOut(100)`）。 */
export const DRUM_ROLL_FADE_OUT_MS = 100

/** 一个已判定的鼓卷 tick：`isHit` 为 SmallBonus（命中），漏判为 IgnoreMiss（false）。 */
export interface DrumRollTickJudgement {
  readonly judgedAtMs: number
  readonly isHit: boolean
}

type Linear = readonly [number, number, number]

function hexToLinear(hex: number): Linear {
  return [toLinear(((hex >> 16) & 0xff) / 255), toLinear(((hex >> 8) & 0xff) / 255), toLinear((hex & 0xff) / 255)]
}

/** framework `Color4Extensions.ToLinear`（Color4Extensions.cs:23，GAMMA = 2.4）。 */
function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
}

/** framework `Color4Extensions.ToSRGB`（Color4Extensions.cs:39）。 */
function toSRGB(c: number): number {
  return c < 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055
}

function linearToHex(c: Linear): number {
  const ch = (v: number): number => Math.min(255, Math.max(0, Math.round(toSRGB(v) * 255)))
  return (ch(c[0]) << 16) | (ch(c[1]) << 8) | ch(c[2])
}

function lerpLinear(a: Linear, b: Linear, f: number): Linear {
  return [a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]
}

/** 计数为 rollingHits 时的目标颜色（线性光插值，f = rollingHits / 5，Interpolation.ValueAt 的 easing 为 None）。 */
function engagedTargetFor(rollingHits: number): Linear {
  const idle = hexToLinear(DRUM_ROLL_IDLE_COLOUR)
  if (rollingHits <= 0) return idle
  return lerpLinear(idle, hexToLinear(DRUM_ROLL_ENGAGED_COLOUR), rollingHits / DRUM_ROLL_ENGAGED_HITS)
}

/**
 * 鼓卷在 `trackTimeMs` 的颜色（0xRRGGBB）。`tickJudgements` 是已判定的 tick；输入顺序即判定顺序，
 * 内部按 `judgedAtMs` 稳定排序后逐个应用计数变化（只算时刻 ≤ trackTimeMs 的）。
 *
 * 计数：命中 +1，漏判 −1，夹在 [0, 5]（DrawableDrumRoll.cs:145-150）。每次变化在该时刻起 100 ms 线性过渡到新目标，
 * 起点是变化那一刻的显示颜色（框架替换规则，见文件头）。
 */
export function drumRollColourAt(tickJudgements: readonly DrumRollTickJudgement[], trackTimeMs: number): number {
  const ordered = tickJudgements.map((j, i) => ({ ...j, i })).sort((a, b) => a.judgedAtMs - b.judgedAtMs || a.i - b.i)

  let rollingHits = 0
  let segmentStart: Linear = hexToLinear(DRUM_ROLL_IDLE_COLOUR)
  let segmentTarget: Linear = segmentStart
  let segmentStartAt = Number.NEGATIVE_INFINITY

  const valueAt = (t: number): Linear => {
    const elapsed = t - segmentStartAt
    if (elapsed <= 0) return segmentStart
    if (elapsed >= DRUM_ROLL_COLOUR_FADE_MS) return segmentTarget
    return lerpLinear(segmentStart, segmentTarget, elapsed / DRUM_ROLL_COLOUR_FADE_MS)
  }

  for (const j of ordered) {
    if (j.judgedAtMs > trackTimeMs) break
    rollingHits = Math.min(DRUM_ROLL_ENGAGED_HITS, Math.max(0, rollingHits + (j.isHit ? 1 : -1)))
    const startNow = valueAt(j.judgedAtMs)
    segmentStart = startNow
    segmentTarget = engagedTargetFor(rollingHits)
    segmentStartAt = j.judgedAtMs
  }
  return linearToHex(valueAt(trackTimeMs))
}

/**
 * 鼓卷 alpha。容器判定时刻 `containerJudgedAtMs`（null 为未判定）之后 100 ms 线性淡出：alpha = 1 − clamp((t − judgedAt) / 100)。
 * 起点是 `HitStateUpdateTime = Result.TimeAbsolute`（`DrawableHitObject.cs:688`）= endTime + TimeOffset，即判定发生的时刻
 * （`DrawableDrumRoll.cs:166-175` 的 `FadeOut(100)`）。官方在 endTime 当帧就判定，所以那里恒等于 endTime；本仓的容器判定要等最后一个 tick
 * 定型，可能晚几十毫秒，起点跟着判定时刻走，不会在判定那一帧突然跳到半透明。
 */
export function drumRollAlphaAt(containerJudgedAtMs: number | null, trackTimeMs: number): number {
  if (containerJudgedAtMs === null || trackTimeMs < containerJudgedAtMs) return 1
  const p = (trackTimeMs - containerJudgedAtMs) / DRUM_ROLL_FADE_OUT_MS
  return 1 - (p < 0 ? 0 : p > 1 ? 1 : p)
}

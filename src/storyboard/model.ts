// osu! storyboard AST — the data model produced by src/storyboard/parseStoryboard.ts.
//
// Field names and enum values mirror the reference decoder so the parser stays a direct mapping:
//   - Layers:   osu.Game.Beatmaps.Legacy.LegacyStoryLayer
//   - Origins:  osu.Game.Beatmaps.Legacy.LegacyOrigins → osu.Framework Anchor (parseOrigin)
//   - Commands: osu.Game.Beatmaps.Formats.LegacyStoryboardDecoder.handleEvents
//   - Anim loop: osu.Game.Storyboards.AnimationLoopType
// Coordinates are in the fixed 640×480 osu! storyboard space; WidescreenStoryboard
// ([General]) only decides whether the two sides are widened at render time (a rendering
// concern, not encoded here).

/** Storyboard coordinate space width in osu! storyboard pixels (4:3 nominal). */
export const STORYBOARD_WIDTH = 640
/** Storyboard coordinate space height in osu! storyboard pixels. */
export const STORYBOARD_HEIGHT = 480

/**
 * Storyboard layer (LegacyStoryLayer). Numeric values are the on-disk enum values, so both the
 * name (`Foreground`) and the number (`3`) forms of a layer token map here. `Video` is normally
 * driven by the beatmap's `videoFile`; sprites/animations tagged onto it are still preserved.
 */
export enum StoryboardLayer {
  Background = 0,
  Fail = 1,
  Pass = 2,
  Foreground = 3,
  Overlay = 4,
  Video = 5,
}

/**
 * Nine-point origin/anchor (LegacyOrigins mapped to an osu!framework Anchor, per parseOrigin).
 * `LegacyOrigins.Custom` and anything unrecognised collapse to `TopLeft` (the switch default).
 */
export type StoryboardOrigin =
  | 'TopLeft' | 'TopCentre' | 'TopRight'
  | 'CentreLeft' | 'Centre' | 'CentreRight'
  | 'BottomLeft' | 'BottomCentre' | 'BottomRight'

/** Animation frame-loop behaviour (AnimationLoopType). `LoopForever` is the on-disk default. */
export enum AnimationLoopType {
  LoopForever = 0,
  LoopOnce = 1,
}

/** Which stream an element came from — the `.osu`'s own `[Events]` (`beatmap`) or a shared
 *  sibling `.osb` (`shared`). Mirrors StoryboardElementSource; informational only. */
export type StoryboardSource = 'beatmap' | 'shared'

export interface Vec2 {
  x: number
  y: number
}

/** RGB colour with each channel normalised to `[0, 1]` (on-disk 0–255 values divided by 255). */
export interface Colour {
  r: number
  g: number
  b: number
}

/**
 * osu!framework `Easing` enum index (0 = `None`, i.e. linear; 1 = `Out`, 2 = `In`, … up to ~34).
 * Stored raw rather than mapped to an easing function so the renderer owns curve evaluation.
 */
export type Easing = number

interface CommandBase {
  easing: Easing
  startTime: number
  endTime: number
}

/** Scalar-valued animation commands: `F` fade/alpha, `S` uniform scale, `R` rotation (degrees),
 *  `MX`/`MY` single-axis movement. */
export interface ScalarCommand extends CommandBase {
  type: 'fade' | 'scale' | 'rotate' | 'moveX' | 'moveY'
  startValue: number
  endValue: number
}

/** Vector-valued commands: `M` move (x,y) and `V` vector scale (x,y). Note the reference decoder
 *  splits `M` into independent X/Y transforms internally; we keep it as one command for the AST. */
export interface VectorCommand extends CommandBase {
  type: 'move' | 'vectorScale'
  startValue: Vec2
  endValue: Vec2
}

/** `C` colour tint. Channels are normalised to `[0, 1]`. */
export interface ColourCommand extends CommandBase {
  type: 'colour'
  startValue: Colour
  endValue: Colour
}

/** Discrete parameter kinds from the `P` command: additive blending, horizontal / vertical flip. */
export type ParamKind = 'additive' | 'flipH' | 'flipV'

/**
 * `P` parameter command. Unlike the interpolated commands, `P` toggles a discrete effect. Per the
 * reference decoder the effect is `true` from `startTime`; `endValue` is `true` only when
 * `startTime === endTime` (an instant, permanent toggle) and otherwise `false` (reverts /
 * "inherits" at `endTime`).
 */
export interface ParamCommand extends CommandBase {
  type: 'param'
  param: ParamKind
  startValue: boolean
  endValue: boolean
}

export type Command = ScalarCommand | VectorCommand | ColourCommand | ParamCommand

/**
 * A `L` looping group. `iterationCount` is the total number of playbacks of the body (already
 * `max(1, onDiskRepeatCount)`; the reference stores `AddLoopingGroup(start, max(0, repeat-1))`
 * then reports `TotalIterations = that + 1`). Each command's `startTime`/`endTime` inside a loop
 * is RELATIVE to the loop's `startTime`.
 */
export interface StoryboardLoop {
  startTime: number
  iterationCount: number
  commands: Command[]
}

/**
 * A `T` trigger group. Parsed for fidelity but NOT evaluated — trigger activation depends on
 * gameplay events (hitsounds, pass/fail) that this model does not track. Renderers should treat
 * a trigger group's commands as inactive until trigger support lands. `startTime`/`endTime`
 * default to ±Infinity (the reference's `double.MinValue` / `double.MaxValue`).
 */
export interface StoryboardTrigger {
  triggerName: string
  startTime: number
  endTime: number
  groupNumber: number
  commands: Command[]
}

interface StoryboardElementBase {
  source: StoryboardSource
  layer: StoryboardLayer
  origin: StoryboardOrigin
  /** Image path, quote-stripped and forward-slash-normalised (CleanFilename), archive-relative. */
  path: string
  /** Initial position in 640×480 storyboard space. */
  initialPosition: Vec2
  /** Root-level commands (depth-1 in the file), in file order. */
  commands: Command[]
  /** `L` looping groups attached to this element. */
  loops: StoryboardLoop[]
  /** `T` trigger groups attached to this element (parsed, not evaluated — see StoryboardTrigger). */
  triggers: StoryboardTrigger[]
}

/** A static `Sprite` element. */
export interface StoryboardSprite extends StoryboardElementBase {
  kind: 'sprite'
}

/** An `Animation` element — a sprite whose `path` is a frame-numbered template played back at
 *  `frameDelay` ms/frame across `frameCount` frames. */
export interface StoryboardAnimation extends StoryboardElementBase {
  kind: 'animation'
  frameCount: number
  frameDelay: number
  loopType: AnimationLoopType
}

export type StoryboardElement = StoryboardSprite | StoryboardAnimation

/** A `Sample` event — a one-shot audio sample fired at `time` on a storyboard layer. */
export interface StoryboardSample {
  source: StoryboardSource
  layer: StoryboardLayer
  path: string
  time: number
  /** Volume percentage (0–100); defaults to 100 when omitted on disk. */
  volume: number
}

/**
 * A parsed storyboard. `elements` are in file order (with `.osu`-embedded elements before shared
 * `.osb` ones, matching the reference merge order); each carries its own `layer`, so a renderer
 * draws by grouping/sorting on `layer` while keeping insertion order within a layer.
 */
export interface Storyboard {
  elements: StoryboardElement[]
  samples: StoryboardSample[]
}

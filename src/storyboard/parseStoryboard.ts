// Storyboard parser — turns `.osb` text and/or a `.osu`'s `[Events]` section into the AST in
// ./model.ts. Ported line-for-line against the reference decoder
// (osu.Game.Beatmaps.Formats.LegacyStoryboardDecoder.handleEvents, master branch) so command
// syntax, split-index usage, easing numbering, loop expansion and the `$variable` substitution
// all match osu!stable/lazer for the common storyboard corpus.
//
// Scope / honest limitations:
//   - Trigger groups (`T`) are parsed into StoryboardTrigger but NOT evaluated — their activation
//     depends on gameplay events (hitsounds, pass/fail) this layer doesn't see. Their commands are
//     retained so no data is silently dropped.
//   - `[Variables]` substitution is applied from the `.osb`'s own `[Variables]` section only. A
//     `.osu` that declares variables inline is not covered here, because this function only
//     receives the `.osu`'s already-extracted `[Events]` lines, not its `[Variables]` section
//     (variables essentially always live in the `.osb` in practice).
//   - The format-version < 6 animation frame-delay correction uses the version from the `.osb`
//     header if present, else assumes a modern version (14). Sub-v6 storyboards are effectively
//     extinct, so this is a non-issue in practice.

import {
  AnimationLoopType,
  type Colour,
  type Command,
  type Storyboard,
  type StoryboardAnimation,
  type StoryboardElement,
  type StoryboardLoop,
  StoryboardLayer,
  type StoryboardOrigin,
  type StoryboardSample,
  type StoryboardSource,
  type StoryboardSprite,
  type StoryboardTrigger,
  type Vec2,
} from './model'

// ---------------------------------------------------------------------------------------------
// Numeric / string helpers
// ---------------------------------------------------------------------------------------------

/** Tolerant number parse: non-finite input (missing field, garbage) becomes 0 rather than
 *  throwing. The reference throws and drops the whole line; we lean tolerant but still guard the
 *  minimum field count for commands (see below), which covers the meaningful malformed cases. */
function num(value: string | undefined): number {
  if (value === undefined) return 0
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

function intNum(value: string | undefined): number {
  return Math.trunc(num(value))
}

const DEG_PER_RAD = 180 / Math.PI

/** CleanFilename: collapse doubled backslashes, strip surrounding quotes, then standardise `\`→`/`
 *  (LegacyDecoder.CleanFilename → ToStandardisedPath). */
function cleanFilename(raw: string | undefined): string {
  return (raw ?? '')
    .replace(/\\\\/g, '\\')
    .replace(/^"+|"+$/g, '')
    .replace(/\\/g, '/')
}

// ---------------------------------------------------------------------------------------------
// Enum token parsing (name OR number, matching Enum.Parse behaviour)
// ---------------------------------------------------------------------------------------------

const LAYER_BY_NAME: Record<string, StoryboardLayer> = {
  Background: StoryboardLayer.Background,
  Fail: StoryboardLayer.Fail,
  Pass: StoryboardLayer.Pass,
  Foreground: StoryboardLayer.Foreground,
  Overlay: StoryboardLayer.Overlay,
  Video: StoryboardLayer.Video,
}

function parseLayer(value: string | undefined): StoryboardLayer {
  const token = (value ?? '').trim()
  if (/^-?\d+$/.test(token)) {
    const n = Number(token) // LegacyStoryLayer values are 0 (Background) … 5 (Video).
    return n >= StoryboardLayer.Background && n <= StoryboardLayer.Video ? (n as StoryboardLayer) : StoryboardLayer.Background
  }
  return LAYER_BY_NAME[token] ?? StoryboardLayer.Background
}

// LegacyOrigins declaration order — index maps a numeric origin token to its name. Note this
// ordering differs from the Anchor enum's; `Custom` (index 6) has no 9-point anchor and falls back
// to TopLeft, exactly as parseOrigin's switch default does.
const LEGACY_ORIGIN_ORDER = [
  'TopLeft', 'Centre', 'CentreLeft', 'TopRight', 'BottomCentre',
  'TopCentre', 'Custom', 'CentreRight', 'BottomLeft', 'BottomRight',
]

const ORIGIN_NAMES = new Set<StoryboardOrigin>([
  'TopLeft', 'TopCentre', 'TopRight',
  'CentreLeft', 'Centre', 'CentreRight',
  'BottomLeft', 'BottomCentre', 'BottomRight',
])

function parseOrigin(value: string | undefined): StoryboardOrigin {
  const token = (value ?? '').trim()
  const name = /^-?\d+$/.test(token) ? (LEGACY_ORIGIN_ORDER[Number(token)] ?? 'TopLeft') : token
  return ORIGIN_NAMES.has(name as StoryboardOrigin) ? (name as StoryboardOrigin) : 'TopLeft'
}

function parseAnimationLoopType(value: string | undefined): AnimationLoopType {
  const token = (value ?? '').trim()
  // Enum.IsDefined fallback: anything other than a valid LoopOnce token becomes LoopForever.
  if (/^-?\d+$/.test(token)) {
    return Number(token) === AnimationLoopType.LoopOnce ? AnimationLoopType.LoopOnce : AnimationLoopType.LoopForever
  }
  return token === 'LoopOnce' ? AnimationLoopType.LoopOnce : AnimationLoopType.LoopForever
}

const EVENT_TYPE_BY_NAME: Record<string, number> = {
  Background: 0, Video: 1, Break: 2, Colour: 3, Sprite: 4, Sample: 5, Animation: 6,
}

function parseEventType(value: string | undefined): number | null {
  const token = (value ?? '').trim()
  if (/^-?\d+$/.test(token)) return Number(token)
  return EVENT_TYPE_BY_NAME[token] ?? null
}

// ---------------------------------------------------------------------------------------------
// Line normalisation & section splitting (LegacyDecoder.ParseStreamInto rules)
// ---------------------------------------------------------------------------------------------

/**
 * Mirror LegacyDecoder's per-line handling: skip blank/whitespace-only lines and `//`-comment
 * lines, strip an inline `//` comment (only when not at index 0), then TrimEnd. Crucially, leading
 * whitespace is PRESERVED — storyboard command depth depends on it. Returns null for skipped lines.
 */
function normalizeLine(raw: string): string | null {
  if (raw.trim() === '') return null
  if (raw.trimStart().startsWith('//')) return null
  let line = raw
  const comment = line.indexOf('//')
  if (comment > 0) line = line.slice(0, comment)
  return line.replace(/\s+$/, '')
}

/**
 * Split LegacyDecoder-format text into sections, preserving each content line's leading whitespace.
 * Section headers are `[Name]` lines (checked on the TrimEnd'd line, which has no leading space in
 * practice).
 */
function splitSectionsRaw(text: string): Map<string, string[]> {
  const sections = new Map<string, string[]>()
  let current: string[] | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = normalizeLine(raw)
    if (line === null) continue
    if (line.startsWith('[') && line.endsWith(']')) {
      current = []
      sections.set(line.slice(1, -1), current)
      continue
    }
    current?.push(line)
  }
  return sections
}

/**
 * Extract the raw `[Events]` lines (leading whitespace intact) from a full `.osu`/`.osb` text —
 * the correct input to pass as `osuEventsSection`. The beatmap parser's own section splitter trims
 * leading whitespace and therefore CANNOT be used to feed storyboard parsing.
 */
export function extractEventsSection(fileText: string): string[] {
  return splitSectionsRaw(fileText).get('Events') ?? []
}

// ---------------------------------------------------------------------------------------------
// Variable substitution ([Variables] section → `$name` replacement)
// ---------------------------------------------------------------------------------------------

function extractVariables(sections: Map<string, string[]>): Map<string, string> {
  const variables = new Map<string, string>()
  for (const line of sections.get('Variables') ?? []) {
    // SplitKeyVal(line, '=', shouldTrim: false): split on first '=', neither side trimmed.
    const eq = line.indexOf('=')
    if (eq === -1) continue
    variables.set(line.slice(0, eq), line.slice(eq + 1))
  }
  return variables
}

/** decodeVariables: repeatedly replace every `$name` key with its value until the line stabilises
 *  or contains no more `$`. Applied to each event line BEFORE depth/comma parsing. */
function decodeVariables(line: string, variables: Map<string, string>): string {
  if (variables.size === 0) return line
  let out = line
  while (out.includes('$')) {
    const before = out
    for (const [key, value] of variables) out = out.split(key).join(value)
    if (out === before) break
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Command parsing (depth > 0 lines)
// ---------------------------------------------------------------------------------------------

function vec(x: string | undefined, y: string | undefined): Vec2 {
  return { x: num(x), y: num(y) }
}

function colour(r: string | undefined, g: string | undefined, b: string | undefined): Colour {
  return { r: num(r) / 255, g: num(g) / 255, b: num(b) / 255 }
}

/**
 * Parse one timed command line (`F`/`S`/`V`/`R`/`M`/`MX`/`MY`/`C`/`P`) into a Command, or null if
 * it's unrecognised / too short. `split[0]` is the command letter, `[1]` easing, `[2]` startTime,
 * `[3]` endTime (defaults to startTime when empty), values from `[4]` onward.
 */
function parseCommand(split: string[]): Command | null {
  const commandType = split[0]
  // Every timed command needs at least type,easing,start,end,value → 5 fields. Anything shorter is
  // malformed (the reference would throw an index/format error and drop it); we drop it too.
  if (split.length < 5) return null

  const easing = intNum(split[1])
  const startTime = num(split[2])
  // "if IsNullOrEmpty(split[3]) split[3] = split[2]" — endTime defaults to startTime.
  const endTime = num(split[3] === undefined || split[3] === '' ? split[2] : split[3])

  switch (commandType) {
    case 'F': {
      const startValue = num(split[4])
      const endValue = split.length > 5 ? num(split[5]) : startValue
      return { type: 'fade', easing, startTime, endTime, startValue, endValue }
    }
    case 'S': {
      const startValue = num(split[4])
      const endValue = split.length > 5 ? num(split[5]) : startValue
      return { type: 'scale', easing, startTime, endTime, startValue, endValue }
    }
    case 'R': {
      // Radians on disk → degrees (float.RadiansToDegrees).
      const startValue = num(split[4]) * DEG_PER_RAD
      const endValue = (split.length > 5 ? num(split[5]) : num(split[4])) * DEG_PER_RAD
      return { type: 'rotate', easing, startTime, endTime, startValue, endValue }
    }
    case 'MX': {
      const startValue = num(split[4])
      const endValue = split.length > 5 ? num(split[5]) : startValue
      return { type: 'moveX', easing, startTime, endTime, startValue, endValue }
    }
    case 'MY': {
      const startValue = num(split[4])
      const endValue = split.length > 5 ? num(split[5]) : startValue
      return { type: 'moveY', easing, startTime, endTime, startValue, endValue }
    }
    case 'M': {
      const startValue = vec(split[4], split[5])
      const endValue: Vec2 = {
        x: split.length > 6 ? num(split[6]) : num(split[4]),
        y: split.length > 7 ? num(split[7]) : num(split[5]),
      }
      return { type: 'move', easing, startTime, endTime, startValue, endValue }
    }
    case 'V': {
      const startValue = vec(split[4], split[5])
      const endValue: Vec2 = {
        x: split.length > 6 ? num(split[6]) : num(split[4]),
        y: split.length > 7 ? num(split[7]) : num(split[5]),
      }
      return { type: 'vectorScale', easing, startTime, endTime, startValue, endValue }
    }
    case 'C': {
      const startValue = colour(split[4], split[5], split[6])
      const endValue: Colour = {
        r: (split.length > 7 ? num(split[7]) : num(split[4])) / 255,
        g: (split.length > 8 ? num(split[8]) : num(split[5])) / 255,
        b: (split.length > 9 ? num(split[9]) : num(split[6])) / 255,
      }
      return { type: 'colour', easing, startTime, endTime, startValue, endValue }
    }
    case 'P': {
      // Discrete parameter. endValue is true only for an instant toggle (start == end), which the
      // reference encodes as Additive/true persisting rather than reverting to Inherit/false.
      const permanent = startTime === endTime
      switch (split[4]) {
        case 'A': return { type: 'param', param: 'additive', easing, startTime, endTime, startValue: true, endValue: permanent }
        case 'H': return { type: 'param', param: 'flipH', easing, startTime, endTime, startValue: true, endValue: permanent }
        case 'V': return { type: 'param', param: 'flipV', easing, startTime, endTime, startValue: true, endValue: permanent }
        default: return null
      }
    }
    default:
      return null
  }
}

// ---------------------------------------------------------------------------------------------
// Stream parsing
// ---------------------------------------------------------------------------------------------

function parseEventLines(
  lines: string[],
  variables: Map<string, string>,
  formatVersion: number,
  source: StoryboardSource,
  storyboard: Storyboard,
): void {
  let currentSprite: StoryboardElement | null = null
  // The command sink for the current depth context: the sprite's own command list, or a loop /
  // trigger group's command list. Reset to null at each new event header.
  let currentGroup: Command[] | null = null

  for (const raw of lines) {
    const normalized = normalizeLine(raw)
    if (normalized === null) continue

    try {
      const line = decodeVariables(normalized, variables)

      let depth = 0
      while (depth < line.length && (line[depth] === ' ' || line[depth] === '_')) depth++
      const split = line.slice(depth).split(',')

      if (depth === 0) {
        currentSprite = null
        currentGroup = null

        const type = parseEventType(split[0])
        if (type === null) continue

        switch (type) {
          case 4: { // Sprite
            const sprite: StoryboardSprite = {
              kind: 'sprite', source,
              layer: parseLayer(split[1]),
              origin: parseOrigin(split[2]),
              path: cleanFilename(split[3]),
              initialPosition: vec(split[4], split[5]),
              commands: [], loops: [], triggers: [],
            }
            storyboard.elements.push(sprite)
            currentSprite = sprite
            break
          }
          case 6: { // Animation
            let frameDelay = num(split[7])
            if (formatVersion < 6) {
              // Straight from osu-stable's legacy frame-delay conversion.
              frameDelay = Math.round(0.015 * frameDelay) * 1.186 * (1000 / 60)
            }
            const animation: StoryboardAnimation = {
              kind: 'animation', source,
              layer: parseLayer(split[1]),
              origin: parseOrigin(split[2]),
              path: cleanFilename(split[3]),
              initialPosition: vec(split[4], split[5]),
              frameCount: intNum(split[6]),
              frameDelay,
              loopType: split.length > 8 ? parseAnimationLoopType(split[8]) : AnimationLoopType.LoopForever,
              commands: [], loops: [], triggers: [],
            }
            storyboard.elements.push(animation)
            currentSprite = animation
            break
          }
          case 5: { // Sample
            const sample: StoryboardSample = {
              source,
              time: num(split[1]),
              layer: parseLayer(split[2]),
              path: cleanFilename(split[3]),
              volume: split.length > 4 ? num(split[4]) : 100,
            }
            storyboard.samples.push(sample)
            // Samples take no commands; currentSprite stays null.
            break
          }
          // Background (0) / Video (1) / Break (2) / Colour (3): not storyboard sprites. Video is
          // surfaced via the beatmap's videoFile; the rest are handled by the beatmap parser.
          default:
            break
        }
      } else {
        // A command line with no owning sprite (e.g. indented under a Sample/Video/Background) is
        // dropped, matching the reference's null-conditional `storyboardSprite?.…`.
        if (currentSprite === null) continue

        // depth < 2 re-anchors to the sprite's root command list before dispatch; deeper lines keep
        // whatever group the enclosing L/T header set (this is how loop/trigger nesting works).
        if (depth < 2) currentGroup = currentSprite.commands

        const commandType = split[0]
        if (commandType === 'T') {
          const trigger: StoryboardTrigger = {
            triggerName: split[1] ?? '',
            startTime: split.length > 2 ? num(split[2]) : -Infinity,
            endTime: split.length > 3 ? num(split[3]) : Infinity,
            groupNumber: split.length > 4 ? -intNum(split[4]) : 0,
            commands: [],
          }
          currentSprite.triggers.push(trigger)
          currentGroup = trigger.commands
        } else if (commandType === 'L') {
          const loop: StoryboardLoop = {
            startTime: num(split[1]),
            // On-disk repeatCount → total playbacks: max(0, repeat-1)+1 = max(1, repeat).
            iterationCount: Math.max(1, intNum(split[2])),
            commands: [],
          }
          currentSprite.loops.push(loop)
          currentGroup = loop.commands
        } else {
          const command = parseCommand(split)
          if (command !== null) currentGroup?.push(command)
        }
      }
    } catch {
      // Per-line tolerance, matching the reference's try/catch around ParseLine: a single malformed
      // line is skipped without aborting the rest of the storyboard.
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------------------------

/**
 * Parse a storyboard from a `.osb`'s full text and/or a `.osu`'s `[Events]` section lines.
 *
 * @param osbText          Full text of the sibling `.osb` file, or null if there is none.
 * @param osuEventsSection Raw `[Events]` lines from the `.osu` (leading whitespace PRESERVED — use
 *                         `extractEventsSection(osuText)` to obtain them), or null.
 *
 * The two sources are merged with the `.osu`-embedded elements first, then the shared `.osb` ones,
 * matching the reference decoder's stream order. Draw order within a layer follows insertion order.
 */
export function parseStoryboard(osbText: string | null, osuEventsSection: string[] | null): Storyboard {
  const storyboard: Storyboard = { elements: [], samples: [] }

  const osbSections = osbText !== null ? splitSectionsRaw(osbText) : null
  const variables = osbSections !== null ? extractVariables(osbSections) : new Map<string, string>()

  let formatVersion = 14
  if (osbText !== null) {
    const header = /^osu file format v(\d+)/m.exec(osbText)
    if (header) formatVersion = Number(header[1])
  }

  // Primary stream (.osu embedded) first, then shared (.osb) — see model.ts Storyboard docs.
  if (osuEventsSection !== null) {
    parseEventLines(osuEventsSection, variables, formatVersion, 'beatmap', storyboard)
  }
  if (osbSections !== null) {
    parseEventLines(osbSections.get('Events') ?? [], variables, formatVersion, 'shared', storyboard)
  }

  return storyboard
}

// Maps a logical skin element name (see skin/types.ts SkinSource.getTextureUrl) to a generated
// SVG data URI. Matching is deliberately forgiving (case-insensitive, tolerant of naming variants)
// because this is the *fallback of last resort* every mode/UI consumer relies on — it must resolve
// sensible art for the conventional osu! skin element names even if a caller's exact spelling
// differs slightly from what's documented in docs/FORMATS.md Part 3.
//
// Unmatched / obscure names (HUD chrome, digit fonts, storyboard elements, combo bursts, ...)
// return null — see DefaultSkin.ts doc comment for the full list of known gaps.

import { svgDataUri } from './svgShapes'
import {
  MANIA_COLUMN_COLOURS,
  approachCircleTexture,
  bananaTexture,
  catcherTexture,
  cursorMiddleTexture,
  cursorRippleTexture,
  cursorSmokeTexture,
  cursorTexture,
  cursorTrailTexture,
  dropletTexture,
  followPointTexture,
  fruitTexture,
  hitcircleOverlayTexture,
  hitcircleTexture,
  judgementBurstTexture,
  lightingTexture,
  maniaKeyTexture,
  maniaNoteTexture,
  maniaStageBarTexture,
  maniaStageHintTexture,
  maniaWarningArrowTexture,
  particleTexture,
  reverseArrowTexture,
  sliderBallHighlightTexture,
  sliderBallShadowTexture,
  sliderBallTexture,
  sliderFollowCircleTexture,
  sliderScorePointTexture,
  spinnerBackgroundTexture,
  spinnerBadgeTexture,
  spinnerBottomTexture,
  spinnerGlowTexture,
  spinnerMetreTexture,
  spinnerMiddle2Texture,
  spinnerMiddleTexture,
  spinnerTopTexture,
  taikoBalloonTexture,
  taikoDonTexture,
  taikoDrumInnerTexture,
  taikoDrumOuterTexture,
  taikoDrumrollBodyTexture,
  taikoDrumrollEndTexture,
  taikoKatTexture,
} from './textureLibrary'

export function resolveTexture(rawName: string): string | null {
  const svg = buildSvgFor(normalize(rawName))
  return svg === null ? null : svgDataUri(svg)
}

function normalize(name: string): string {
  return name.trim().replace(/@[12]x$/i, '')
}

function buildSvgFor(name: string): string | null {
  const lower = name.toLowerCase()

  return (
    matchOsuStandard(lower) ??
    matchSpinner(lower) ??
    matchJudgement(lower) ??
    matchCursor(lower) ??
    matchMania(lower) ??
    matchTaiko(lower) ??
    matchCatch(lower) ??
    null
  )
}

// ---- osu!standard hit-object family -----------------------------------------------------------

function matchOsuStandard(lower: string): string | null {
  if (/^hitcircle(select)?$/.test(lower)) return hitcircleTexture()
  if (/^hitcircleoverlay$/.test(lower)) return hitcircleOverlayTexture()
  if (/^approachcircle$/.test(lower)) return approachCircleTexture()

  const sliderEndMatch = lower.match(/^slider(?:start|end)circle(overlay)?$/)
  if (sliderEndMatch) return sliderEndMatch[1] ? hitcircleOverlayTexture() : hitcircleTexture()

  if (/^sliderb-?nd$/.test(lower)) return sliderBallShadowTexture()
  if (/^sliderb-?spec$/.test(lower)) return sliderBallHighlightTexture()
  if (/^sliderb\d*$/.test(lower)) return sliderBallTexture()
  if (/^sliderfollowcircle(-\d+)?$/.test(lower)) return sliderFollowCircleTexture()
  if (/^reversearrow$/.test(lower)) return reverseArrowTexture()
  if (/^sliderscorepoint$/.test(lower)) return sliderScorePointTexture()
  if (/^followpoint(-\d+)?$/.test(lower)) return followPointTexture()
  if (/^lighting[nl]?(-\d+)?$/.test(lower)) return lightingTexture()

  return null
}

// ---- spinner -----------------------------------------------------------------------------------

function matchSpinner(lower: string): string | null {
  const m = lower.match(/^spinner-(approachcircle|circle|background|metre|rpm|clear|spin|glow|bottom|top|middle2|middle)$/)
  if (!m) return null
  switch (m[1]) {
    case 'approachcircle':
      return approachCircleTexture()
    case 'circle':
      return hitcircleTexture()
    case 'background':
      return spinnerBackgroundTexture()
    case 'metre':
      return spinnerMetreTexture()
    case 'rpm':
      return spinnerBadgeTexture('RPM', '#141414', '#ffffff')
    case 'clear':
      return spinnerBadgeTexture('CLEAR!', '#ffd93d', '#141414')
    case 'spin':
      return spinnerBadgeTexture('SPIN!', '#141414', '#ffffff')
    case 'glow':
      return spinnerGlowTexture()
    case 'bottom':
      return spinnerBottomTexture()
    case 'top':
      return spinnerTopTexture()
    case 'middle2':
      return spinnerMiddle2Texture()
    case 'middle':
      return spinnerMiddleTexture()
    default:
      return null
  }
}

// ---- judgement particles / bursts (shared osu!std + osu!mania) ---------------------------------

function matchJudgement(lower: string): string | null {
  const particle = lower.match(/^particle(50|100|300)$/)
  if (particle) return particleTexture(particle[1])

  const burst = lower.match(/^(?:mania-)?hit(0|50|100|200|300|300g)(-\d+)?$/)
  if (burst) return judgementBurstTexture(burst[1])

  return null
}

// ---- cursor --------------------------------------------------------------------------------

function matchCursor(lower: string): string | null {
  if (/^cursor$/.test(lower)) return cursorTexture()
  if (/^cursormiddle$/.test(lower)) return cursorMiddleTexture()
  if (/^cursortrail$/.test(lower)) return cursorTrailTexture()
  if (/^cursor-smoke$/.test(lower)) return cursorSmokeTexture()
  if (/^cursor-ripple$/.test(lower)) return cursorRippleTexture()
  return null
}

// ---- osu!mania ----------------------------------------------------------------------------------

function maniaColumnColour(col: string): string {
  if (col === 's') return MANIA_COLUMN_COLOURS.special
  const n = Number.parseInt(col, 10)
  return n % 2 === 0 ? MANIA_COLUMN_COLOURS.normalB : MANIA_COLUMN_COLOURS.normalA
}

function matchMania(lower: string): string | null {
  const note = lower.match(/^mania-note(\d+|s)([hlt])?(-\d+)?$/)
  if (note) {
    const colour = maniaColumnColour(note[1])
    const variant = note[2] === 'h' ? 'head' : note[2] === 'l' ? 'body' : note[2] === 't' ? 'tail' : 'tap'
    return maniaNoteTexture(colour, variant)
  }

  const key = lower.match(/^mania-key(\d+|s)(d)?(-\d+)?$/)
  if (key) return maniaKeyTexture(maniaColumnColour(key[1]), Boolean(key[2]))

  if (/^mania-stage-(left|right)(-\d+)?$/.test(lower)) return maniaStageBarTexture()
  if (/^mania-stage-(bottom|hint|light)(-\d+)?$/.test(lower)) return maniaStageHintTexture()
  if (/^mania-warningarrow$/.test(lower)) return maniaWarningArrowTexture()

  return null
}

// ---- osu!taiko ----------------------------------------------------------------------------------

function matchTaiko(lower: string): string | null {
  const isTaikoish = lower.includes('taiko')

  if (isTaikoish && /(drum-?roll|roll).*end/.test(lower)) return taikoDrumrollEndTexture()
  if (isTaikoish && /(drum-?roll|roll)/.test(lower)) return taikoDrumrollBodyTexture()
  if (isTaikoish && /drum.*outer/.test(lower)) return taikoDrumOuterTexture()
  if (isTaikoish && /drum/.test(lower)) return taikoDrumInnerTexture()
  if (isTaikoish && /(balloon|denden)/.test(lower)) return taikoBalloonTexture()
  if (isTaikoish && /hitcircleoverlay/.test(lower)) return hitcircleOverlayTexture()
  if (isTaikoish && /hitcircle/.test(lower)) return hitcircleTexture()
  if (lower === 'don' || (isTaikoish && lower.includes('don'))) return taikoDonTexture()
  if (lower === 'kat' || (isTaikoish && lower.includes('kat'))) return taikoKatTexture()

  return null
}

// ---- osu!catch ----------------------------------------------------------------------------------

const FRUIT_KINDS = ['apple', 'orange', 'grape', 'pear'] as const

function matchCatch(lower: string): string | null {
  if (lower.includes('catcher')) return catcherTexture()
  if (lower.includes('banana')) return bananaTexture()
  if (lower.includes('droplet')) return dropletTexture()
  if (lower.startsWith('fruit')) {
    const kind = FRUIT_KINDS.find((k) => lower.includes(k)) ?? 'apple'
    return fruitTexture(kind)
  }
  return null
}

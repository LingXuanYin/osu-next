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
  maniaColumnLightTexture,
  maniaHitTargetTexture,
  maniaKeyIconTexture,
  maniaKeyLineTexture,
  maniaKeyTexture,
  maniaNoteOverlayTexture,
  maniaNoteTexture,
  maniaStageBarTexture,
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

// Every mania fill texture is authored on a pure-white base (see textureLibrary.ts's osu!mania
// section header) so ManiaRuleset's own per-column `.tint` is what actually colours a note/receptor —
// the `colour` argument the builders below accept only exists to satisfy this file's shared
// (name, colour) → texture matcher signature, and is ignored (`void colour`) by every one of them.
const MANIA_WHITE_BASE = '#ffffff'

function matchMania(lower: string): string | null {
  // The UNTINTED half of a note/hold cap — an inset keyline for a head/tail, edge hairlines for a
  // body (see maniaNoteOverlayTexture's own doc). A synthetic logical name, not an official osu! skin
  // element: an imported real skin has no matching file for it, so `getTextureUrl` returns null and
  // ManiaRuleset's overlay Sprite simply never gets a texture there — correct, since a real skin's
  // own note image already bakes its own markings into the art. Checked before the plain note match
  // below since '-overlay' would otherwise fail that regex's own end anchor.
  const overlay = lower.match(/^mania-note(\d+|s)([hlt])?-overlay(-\d+)?$/)
  if (overlay) return maniaNoteOverlayTexture(overlay[2] === 'l' ? 'body' : overlay[2] === 't' ? 'tail' : 'head')

  const note = lower.match(/^mania-note(\d+|s)([hlt])?(-\d+)?$/)
  if (note) {
    const variant = note[2] === 'h' ? 'head' : note[2] === 'l' ? 'body' : note[2] === 't' ? 'tail' : 'tap'
    return maniaNoteTexture(MANIA_WHITE_BASE, variant)
  }

  const key = lower.match(/^mania-key(\d+|s)(d)?(-\d+)?$/)
  if (key) return maniaKeyTexture(MANIA_WHITE_BASE, Boolean(key[2]))

  // A receptor's own two sub-pieces (hit-target-edge line + paired dots) for an imported skin's own
  // lookup — synthetic names, same deal as '-overlay' above: an imported skin has no file for them
  // and simply renders its own `mania-key*` art instead.
  if (/^mania-key-line$/.test(lower)) return maniaKeyLineTexture()
  if (/^mania-key-icon$/.test(lower)) return maniaKeyIconTexture()

  if (/^mania-stage-(left|right)(-\d+)?$/.test(lower)) return maniaStageBarTexture()
  // Conventional osu! skin element names: '-hint'/'-bottom' is the hit-target bar notes land on,
  // '-light' is the per-column key-press wash. Neither is used by this project's own default-skin
  // render path (ManiaRuleset draws both as flat Graphics — see its LANDING_ZONE_*/JUDGEMENT_LINE_*
  // constants); these exist only so an imported real skin's own request for either name resolves to
  // *something* instead of silently rendering nothing.
  if (/^mania-stage-(bottom|hint)(-\d+)?$/.test(lower)) return maniaHitTargetTexture()
  if (/^mania-stage-light(-\d+)?$/.test(lower)) return maniaColumnLightTexture()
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

import type { SkinSource } from './types'
import { comboColourAt, type RgbColour } from './default/comboColours'
import { DEFAULT_SKIN_CONFIG } from './default/config'
import { resolveSample } from './default/resolveSample'
import { resolveTexture } from './default/resolveTexture'

/**
 * osu!web's built-in default skin. Every element is generated procedurally at runtime — flat
 * geometric SVG shapes turned into data URIs for textures, short synthesized WAV envelopes for
 * hitsounds — so there are zero binary assets shipped and zero copyright risk (this is an
 * original skin, not a port of osu-resources). See src/skin/default/ for the generators.
 *
 * As the last link in the skin fallback chain (docs/FORMATS.md §3.8: beatmap skin → user skin →
 * this default skin), every *conventional* osu! element name should resolve to something usable;
 * element-name matching (src/skin/default/resolveTexture.ts) is deliberately forgiving about
 * naming variants for exactly that reason.
 *
 * Known gaps / simplifications (be aware of these before relying on this skin for anything beyond
 * "always renders, never crashes"):
 * - Hitsounds are short synthesized placeholder tones (osc-style envelopes rendered to PCM), not
 *   sampled audio — see default/wavSynth.ts. They are audible, not silent, but do not resemble
 *   real osu! hit sound timbres.
 * - No animation frames: any "-{n}" / "sliderb{n}" frame request resolves to one static texture
 *   (no per-frame variation), and AnimationFramerate is reported but not actually used anywhere
 *   in this module — animating skinnable elements is the mode renderer's responsibility.
 * - No HUD/interface chrome (scorebar, rank badges, mode-select icons, digit fonts, pause/fail
 *   overlays, storyboard elements, combo bursts) — getTextureUrl returns null for these; out of
 *   scope for a gameplay-element skin.
 * - osu!catch's catcher is an abstract flat "plate" shape, not a character sprite — deliberate,
 *   per the "simple geometric visuals, no fabricated character art" brief.
 * - Real skin.ini element filenames for osu!taiko/osu!catch are not fully documented in
 *   docs/FORMATS.md (taiko has no dedicated skin.ini section; catch's per-fruit filenames weren't
 *   captured by the research pass), so matching for those two modes leans on a generous set of
 *   conventional aliases (see resolveTexture.ts matchTaiko/matchCatch) rather than verified
 *   filenames. Widen those matchers if the taiko/catch mode implementations end up requesting
 *   different logical names.
 * - Combo colour palette is an original 8-colour cycle, intentionally different from osu!'s
 *   classic orange/green/blue/red default so this doesn't read as a reskin.
 */
export class DefaultSkin implements SkinSource {
  private readonly textureCache = new Map<string, string | null>()
  private readonly sampleCache = new Map<string, string | null>()

  getTextureUrl(elementName: string): string | null {
    return cachedLookup(this.textureCache, elementName, resolveTexture)
  }

  getSampleUrl(sampleName: string): string | null {
    return cachedLookup(this.sampleCache, sampleName, resolveSample)
  }

  getComboColour(index: number): RgbColour {
    return comboColourAt(index)
  }

  getConfig<T>(key: string): T | undefined {
    const shortKey = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1) : key
    return DEFAULT_SKIN_CONFIG[shortKey] as T | undefined
  }
}

function cachedLookup(
  cache: Map<string, string | null>,
  name: string,
  resolve: (name: string) => string | null,
): string | null {
  const cached = cache.get(name)
  if (cached !== undefined) return cached
  const value = resolve(name)
  cache.set(name, value)
  return value
}

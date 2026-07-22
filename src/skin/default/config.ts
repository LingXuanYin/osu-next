// Default skin.ini-equivalent configuration this skin exposes via SkinSource.getConfig().
// Values mirror the documented skin.ini defaults (docs/FORMATS.md §3.2-3.4) so mode/UI code that
// reads e.g. "CursorExpand" or "SliderBorder" behaves the same as it would against a real
// unconfigured legacy skin. Booleans are real JS booleans (not the ini 0/1 text form) and colours
// are {r,g,b} objects, since callers go through the typed getConfig<T>() generic, not raw ini text.

export const DEFAULT_SKIN_CONFIG: Record<string, unknown> = {
  // [General]
  Name: 'osu!web default',
  Author: 'osu!web',
  Version: 'latest',
  AnimationFramerate: -1,
  AllowSliderBallTint: false,
  ComboBurstRandom: false,
  CursorCentre: true,
  CursorExpand: true,
  CursorRotate: true,
  CursorTrailRotate: true,
  HitCircleOverlayAboveNumber: true,
  LayeredHitSounds: true,
  SliderBallFlip: true,
  SpinnerFadePlayfield: false,
  SpinnerFrequencyModulate: true,
  SpinnerNoBlink: false,

  // [Fonts]
  HitCirclePrefix: 'default',
  HitCircleOverlap: -2,
  ScorePrefix: 'score',
  ScoreOverlap: 0,
  ComboPrefix: 'score',
  ComboOverlap: 0,

  // [Colours] (non-combo)
  InputOverlayText: { r: 0, g: 0, b: 0 },
  SliderBall: { r: 2, g: 170, b: 255 },
  SliderBorder: { r: 255, g: 255, b: 255 },
  SpinnerBackground: { r: 100, g: 100, b: 100 },
  StarBreakAdditive: { r: 255, g: 182, b: 193 },

  // [CatchTheBeat]
  HyperDash: { r: 255, g: 32, b: 32 },
  HyperDashFruit: { r: 255, g: 32, b: 32 },
  HyperDashAfterImage: { r: 255, g: 32, b: 32 },
}

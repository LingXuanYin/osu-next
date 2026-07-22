// Minimal contract mode renderers depend on. Concrete skin loading/fallback-chain logic
// lives in skin/ (skin.ini parsing, default CC0 skin, user-imported skin), but every
// consumer (modes/*, ui/*) only ever talks to this interface — never a concrete class —
// so skin work and mode-rendering work can proceed independently.

export interface SkinSource {
  /** Resolves a logical element name (e.g. "hitcircle", "mania-note1H") to a usable image URL, or null if truly absent from every fallback layer. */
  getTextureUrl(elementName: string): string | null
  /** Resolves a logical sample name (e.g. "normal-hitnormal") to a usable audio URL, or null. */
  getSampleUrl(sampleName: string): string | null
  getComboColour(index: number): { r: number; g: number; b: number }
  getConfig<T>(key: string): T | undefined
}

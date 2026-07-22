// osu!web's original combo colour cycle. Deliberately NOT the classic osu! orange/green/blue/red
// sequence (that reads as "the stable default skin") — this is our own palette so the built-in
// skin has its own identity rather than looking like a reskin of osu-resources.

export interface RgbColour {
  r: number
  g: number
  b: number
}

export const DEFAULT_COMBO_COLOURS: readonly RgbColour[] = [
  { r: 0xff, g: 0x6b, b: 0x6b }, // coral red
  { r: 0x4e, g: 0xcd, b: 0xc4 }, // teal
  { r: 0xff, g: 0xd9, b: 0x3d }, // yellow
  { r: 0x6c, g: 0x5c, b: 0xe7 }, // violet
  { r: 0x1d, g: 0xd1, b: 0xa1 }, // mint green
  { r: 0x54, g: 0xa0, b: 0xff }, // sky blue
  { r: 0xff, g: 0x9f, b: 0xf3 }, // pink
  { r: 0xfe, g: 0xca, b: 0x57 }, // amber
]

export function comboColourAt(index: number): RgbColour {
  const n = DEFAULT_COMBO_COLOURS.length
  const i = ((index % n) + n) % n
  return DEFAULT_COMBO_COLOURS[i]
}

export function rgbToCss(colour: RgbColour): string {
  return `rgb(${colour.r},${colour.g},${colour.b})`
}

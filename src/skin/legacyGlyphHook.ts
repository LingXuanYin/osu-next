// 39e 段 2：皮肤数字字形的测试钩子 `window.__owLegacyGlyphs()`（osu 命中圈数字、catch 接盘区连击数共用同一个名字与形状；taiko 摇铃数字挂载后（39j）同样接入）。
//
// 纪律同 `modes/shared/visibilityHook.ts` / `failDropHook.ts`：只读、产品里除安装 / 卸载外没有任何读取方；读数是从真实 Pixi 对象上读回来的（`LegacyGlyphRow.read()`、`Text`），
// 不是公式的副本。同一时刻只有一个渲染器在场：钩子由在场的渲染器挂、`dispose()` 时摘。不 import pixi。

import type { RulesetId } from '../beatmap/types.ts'

export interface LegacyGlyphRect {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface LegacyGlyphReading {
  /** 挂载点：`hitCircle`（osu 命中圈）、`catchCombo`（catch 接盘区连击数的主体）、`catchComboExplosion`（它的加色放大副本）。 */
  readonly mount: string
  /** 同一挂载点里的哪一个：osu 是圈的序号（点击序号）；catch 恒 `counter`。 */
  readonly key: string
  /** `glyphs`：皮肤字形精灵；`builtin`：内置外观的画布文字。 */
  readonly kind: 'glyphs' | 'builtin'
  /** 要显示的文字（`builtin` 是 Text 的文字；`glyphs` 是设给字形行的文字，字形可能因缺图被跳过）。 */
  readonly text: string
  /** 整行容器当前的透明度 / 缩放（局部值，不含父层）。 */
  readonly alpha: number
  readonly scale: number
  /** `glyphs`：每个可见字形精灵实际用的贴图名与世界包围盒（画布像素）；`builtin` 为空数组。 */
  readonly glyphs: readonly { readonly textureName: string; readonly bounds: LegacyGlyphRect }[]
  /** 整行的世界包围盒；没有可见内容时为 null。 */
  readonly bounds: LegacyGlyphRect | null
  /** 48g：整行容器的 Pixi `tint`（0xRRGGBB）。只有 catch 连击数的两行填（爆开副本着刚接到的物件的颜色，`CatchComboDisplay.cs:63`）；其余挂载点不填。 */
  readonly tint?: number
}

export interface LegacyGlyphSnapshot {
  readonly mode: RulesetId
  readonly entries: readonly LegacyGlyphReading[]
}

type HookWindow = { __owLegacyGlyphs?: () => LegacyGlyphSnapshot }

/** 装钩子，返回成对的卸载函数（只在钩子仍是自己装的那个时才删）。非浏览器环境（node 单测）什么也不做。 */
export function installLegacyGlyphHook(read: () => LegacyGlyphSnapshot): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owLegacyGlyphs = read
  return () => {
    if (w.__owLegacyGlyphs === read) delete w.__owLegacyGlyphs
  }
}

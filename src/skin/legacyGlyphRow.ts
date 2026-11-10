// 39e 段 2：一行皮肤字形的场景图（Pixi）。排版由 `layoutLegacyKitText` 给（回落、字距、定宽照官方 TextBuilder），这里只管把字形精灵摆出来。
//
// 整行以容器原点为中心（官方 LegacySpriteText 放在 Anchor.Centre / Origin.Centre 的位置上，各挂载点都是这样用）：
// 行内各字形上边对齐（legacy 字形的 yOffset 与 baseline 都是 0，TextBuilder 里没有纵向偏移）。
// 精灵池化：字符变少时多出来的隐藏、不销毁，变多时再用，稳态每帧零新分配。纹理是皮肤共享的，销毁精灵不销毁纹理。
// 缩放、透明度、位置由调用方设在 `container` 上。

import { Container, Sprite } from 'pixi.js'
import { layoutLegacyKitText, type LegacyFontKit } from './legacyFontKit.ts'
import type { LegacyTextLayout } from './legacyFont.ts'
import type { LegacyGlyphRect } from './legacyGlyphHook.ts'

export interface LegacyGlyphRowReading {
  readonly text: string
  readonly alpha: number
  readonly scale: number
  readonly glyphs: readonly { readonly textureName: string; readonly bounds: LegacyGlyphRect }[]
  readonly bounds: LegacyGlyphRect | null
}

export class LegacyGlyphRow {
  readonly container = new Container()
  readonly #kit: LegacyFontKit
  readonly #fixedWidth: boolean
  #text: string | null = null
  #layout: LegacyTextLayout = { glyphs: [], width: 0, height: 0 }

  constructor(kit: LegacyFontKit, fixedWidth: boolean) {
    this.#kit = kit
    this.#fixedWidth = fixedWidth
  }

  get layout(): LegacyTextLayout {
    return this.#layout
  }

  /** 设文字。同样的文字不重排；返回排版结果（整行宽高，调用方需要时用）。 */
  setText(text: string): LegacyTextLayout {
    if (text === this.#text) return this.#layout
    this.#text = text
    const layout = layoutLegacyKitText(this.#kit, text, this.#fixedWidth)
    this.#layout = layout
    const children = this.container.children as Sprite[]
    for (let i = 0; i < layout.glyphs.length; i++) {
      const placed = layout.glyphs[i]!
      const glyph = this.#kit.glyphs.get(placed.textureName)
      if (!glyph) continue // 排版只会放表里有的字形；防御只为类型收窄
      let sprite = children[i]
      if (!sprite) {
        sprite = new Sprite(glyph.texture)
        this.container.addChild(sprite)
      }
      sprite.texture = glyph.texture
      sprite.label = placed.textureName
      sprite.width = placed.width
      sprite.height = placed.height
      sprite.position.set(placed.x - layout.width / 2, -layout.height / 2)
      sprite.visible = true
    }
    for (let i = layout.glyphs.length; i < children.length; i++) children[i]!.visible = false
    return layout
  }

  /** 测试钩子的读数（`legacyGlyphHook.ts`）：每个可见字形用的贴图名与世界包围盒、整行包围盒、容器的 alpha 与缩放，都读自真实的 Pixi 对象。 */
  read(): LegacyGlyphRowReading {
    const glyphs: { textureName: string; bounds: LegacyGlyphRect }[] = []
    for (const child of this.container.children as Sprite[]) {
      if (!child.visible) continue
      const b = child.getBounds()
      glyphs.push({ textureName: child.label, bounds: { x: b.x, y: b.y, width: b.width, height: b.height } })
    }
    let bounds: LegacyGlyphRect | null = null
    if (glyphs.length > 0) {
      const b = this.container.getBounds()
      bounds = { x: b.x, y: b.y, width: b.width, height: b.height }
    }
    return { text: this.#text ?? '', alpha: this.container.alpha, scale: this.container.scale.x, glyphs, bounds }
  }

  /** 销毁精灵本身，不销毁共享的字形纹理。 */
  destroy(): void {
    this.container.destroy({ children: true })
  }
}

// 一个 Argon 物件的 Pixi 精灵组（19f-b）：预分配全部部件的 `Sprite`，每帧只改 `texture` / 尺寸 / 位置 / 旋转 / tint / alpha，
// 稳态零分配（与渲染器类头注释「可视对象一律池化复用」同一条纪律）。部件表与时间函数在 `argonPieces.ts`，图集在 `argonAtlasTexture.ts`。
//
// **分层（裁定 7）**：`blend === 'normal'` 的部件挂在 `normalParent`（调用方的普通混合子层里的节点），`blend === 'add'` 的挂在
// `addParent`（加法子层里的节点），所以同一容器里所有普通部件先画、所有加法部件后画，draw call 数与物件数无关。香蕉光晕里
// `stabilised` 的三件（椭圆、左右渐变线）再包一层 `stabiliser`（官方 `stabilisedPieceContainer`：反向旋转 + X 缩放）。

import { Container, Sprite, type Texture } from 'pixi.js'
import type { ArgonTileKey } from './argonAtlas.ts'
import { argonLayerRotationDeg, argonPartAlpha, argonPieceParts, bananaFlareScaleX, type ArgonPart, type ArgonPieceRandom } from './argonPieces.ts'
import { argonLook, argonPartTileKey, argonPartTint, type CatchKindName } from './catchArgonLook.ts'

/** 精灵组里的一个槽位：`template` 是 banana 超集里的那条部件（id、blend、stabilised 固定），`sprite` 是它的精灵。 */
interface RigSlot {
  readonly template: ArgonPart
  readonly sprite: Sprite
}

/** 每帧传给 `update` 的参数（都是纯值，没有对象引用）。 */
export interface ArgonRigFrame {
  readonly kind: CatchKindName
  /** `StartTime`：随机量的种子来源（`RandomSeed = trunc(StartTime)`）。 */
  readonly objectTimeMs: number
  /** `AccentColour`（连击色 / 香蕉固定色）。 */
  readonly accent: number
  readonly isHyper: boolean
  readonly trackTimeMs: number
  /** piece 实例的创建时刻：下落物件 = 出现时刻；盘上 / 掉落物件 = 接住时刻（`CaughtObject` 重新 `SkinnableDrawable`）。层转速的起点。 */
  readonly originMs: number
  /** 一个局部单位（物件 128 盒子的 1/128）在 osu!px 下的长度 = `csScaleNoFudge(CS) × kindScaleFactor`（不含香蕉外层缩放，那一项在 scaler 上）。 */
  readonly localUnitPx: number
  /** 只有「下落中的香蕉」有光晕；其余为 `null`（盘上 / 掉落的香蕉 `DisplayStartTime = StartTime`，窗口长度 0 ⇒ 没有光晕）。 */
  readonly flare: { readonly alpha: number; readonly displayScale: number; readonly counterRotationRad: number } | null
}

export interface ArgonPartSnapshot {
  id: string
  visible: boolean
  alpha: number
  tint: number
  blend: string
  /** 精灵在其父节点局部坐标里的宽高（局部单位 × `localUnitPx`，不含任何祖先的缩放）。 */
  width: number
  height: number
  x: number
  y: number
  rotation: number
  mirrored: boolean
  /** 图集 tile 的 key（`Texture.label`）。 */
  tile: string
  layer: 'normal' | 'add'
  stabilised: boolean
  /** 真实父子关系里，这个精灵所在的物件子层的标签（如 `catch-objects/add`）与该子层在其父层里的绘制次序（小的先画）。 */
  sublayer: string
  sublayerOrder: number
}

const DEG_TO_RAD = Math.PI / 180
const SUPERSET: readonly ArgonPart[] = argonPieceParts('banana')

const PARTS_BY_ID: Record<'fruit' | 'droplet' | 'banana', ReadonlyMap<string, ArgonPart>> = {
  fruit: new Map(argonPieceParts('fruit').map((p) => [p.id, p])),
  droplet: new Map(argonPieceParts('droplet').map((p) => [p.id, p])),
  banana: new Map(SUPERSET.map((p) => [p.id, p])),
}

export class ArgonPieceRig {
  readonly stabiliser = new Container()
  private readonly slots: RigSlot[]
  private readonly tiles: ReadonlyMap<ArgonTileKey, Texture>
  // 同一个物件（kind + 种子）在池里被复用到下一帧时不重算随机量与 tile
  private lookKind: CatchKindName | null = null
  private lookTimeMs = Number.NaN
  private random: ArgonPieceRandom | null = null
  private partOf: (ArgonPart | null)[] = []
  private textureOf: (Texture | null)[] = []
  // 每帧复用的参数对象（稳态不分配）
  private readonly alphaState = { hyper: false, hitAlpha: 1, flareAlpha: 0 }
  private readonly colours = { accent: 0 }

  constructor(normalParent: Container, addParent: Container, tiles: ReadonlyMap<ArgonTileKey, Texture>) {
    this.tiles = tiles
    this.slots = SUPERSET.map((template) => {
      const sprite = new Sprite()
      sprite.anchor.set(0.5)
      sprite.visible = false
      sprite.blendMode = template.blend // 'normal' 也显式写（Pixi 默认 'inherit'），钩子读到的就是真实混合模式
      ;(template.blend === 'normal' ? normalParent : template.stabilised ? this.stabiliser : addParent).addChild(sprite)
      return { template, sprite }
    })
    // 官方绘制顺序：blob 层在最下，`fadeContent`（光晕组 + 描边环）在上（`ArgonBananaPiece` 先加 `layers`、后加 `fadeContent`）。
    // 所以 `stabiliser`（光晕组）要在全部加法部件之后 addChild。
    addParent.addChild(this.stabiliser)
  }

  private assign(kind: CatchKindName, objectTimeMs: number): void {
    const look = argonLook(kind, objectTimeMs)
    const byId = PARTS_BY_ID[look.pieceKind]
    this.lookKind = kind
    this.lookTimeMs = objectTimeMs
    this.random = look.random
    this.partOf = this.slots.map((slot) => byId.get(slot.template.id) ?? null)
    this.textureOf = this.partOf.map((part) => (part ? (this.tiles.get(argonPartTileKey(part, look.random)) ?? null) : null))
  }

  /** 全部部件隐藏（走导入皮肤贴图路径时）。 */
  hide(): void {
    for (const slot of this.slots) slot.sprite.visible = false
    this.stabiliser.visible = false
  }

  update(f: ArgonRigFrame): void {
    if (this.lookKind !== f.kind || this.lookTimeMs !== f.objectTimeMs || this.random === null) this.assign(f.kind, f.objectTimeMs)
    const random = this.random!
    const pieceKind = f.kind === 'tinyDroplet' || f.kind === 'droplet' ? 'droplet' : f.kind === 'banana' ? 'banana' : 'fruit'
    const unit = f.localUnitPx
    const alphaState = this.alphaState
    alphaState.hyper = f.isHyper
    alphaState.flareAlpha = f.flare ? f.flare.alpha : 0 // hitAlpha 恒 1：判定淡出由外层 container.alpha 给（hook 的 effectiveAlpha = 两者之积）
    this.colours.accent = f.accent
    this.stabiliser.visible = f.flare !== null
    if (f.flare) {
      // `ArgonBananaPiece.cs:100-110`：旋转 `-DisplayRotation`、X 缩放 `0.4 + 0.6 / 显示缩放`。显示缩放过 0 时光晕 alpha 早已为 0，
      // 这里仍要保证不是 NaN / Infinity（`bananaFlareScaleX` 在 0 处除零）。
      const sx = f.flare.displayScale > 1e-6 ? bananaFlareScaleX(f.flare.displayScale) : 1
      this.stabiliser.rotation = f.flare.counterRotationRad
      this.stabiliser.scale.set(sx, 1)
    }
    for (let i = 0; i < this.slots.length; i++) {
      const slot = this.slots[i]!
      const part = this.partOf[i]
      const texture = this.textureOf[i]
      const sprite = slot.sprite
      if (!part || !texture || (part.hyperOnly && !f.isHyper) || (part.flare && !f.flare)) {
        sprite.visible = false
        continue
      }
      sprite.visible = true
      sprite.texture = texture
      sprite.alpha = argonPartAlpha(part, alphaState)
      sprite.tint = argonPartTint(part, this.colours)
      sprite.width = part.width * unit
      sprite.height = part.height * unit
      sprite.position.set(part.offsetX * unit, part.offsetY * unit)
      if (part.tile.kind === 'flareLine' && part.tile.mirror) sprite.scale.x = -Math.abs(sprite.scale.x)
      sprite.rotation = part.layerIndex >= 0 ? argonLayerRotationDeg(pieceKind, part.layerIndex, random.rotationRandomness, f.trackTimeMs, f.originMs) * DEG_TO_RAD : 0
    }
  }

  /** 测试钩子用：每个槽位当前的真实 Pixi 状态（不是公式副本）。 */
  snapshot(): ArgonPartSnapshot[] {
    return this.slots.map((slot) => {
      const s = slot.sprite
      // 沿真实父链向上找「物件子层」（标签含 `/`，见渲染器构造函数里的 `subLayer`）：分层结论读自场景树，不读模板。
      let holder: Container | null = s.parent
      while (holder && !(holder.label ?? '').includes('/')) holder = holder.parent
      return {
        sublayer: holder?.label ?? '',
        sublayerOrder: holder?.parent ? holder.parent.children.indexOf(holder) : -1,
        id: slot.template.id,
        visible: s.visible,
        alpha: s.alpha,
        tint: s.tint,
        blend: s.blendMode,
        width: Math.abs(s.scale.x) * s.texture.orig.width,
        height: Math.abs(s.scale.y) * s.texture.orig.height,
        x: s.position.x,
        y: s.position.y,
        rotation: s.rotation,
        mirrored: s.scale.x < 0,
        tile: s.texture.label ?? '',
        layer: slot.template.blend,
        stabilised: slot.template.stabilised,
      }
    })
  }

  destroy(): void {
    for (const slot of this.slots) slot.sprite.destroy()
    this.stabiliser.destroy({ children: false })
  }
}

// 48w：osu 判定光的视图（皮肤元素 `lighting`，官方 `DrawableOsuJudgement.Lighting` 即 `SkinnableLighting`）。曲线与规则在 `osuLegacyFeedbackCurves.ts`（纯函数、有单测），
// 解码在 `osuLegacySkin.ts`；这里只负责把它们写进 Pixi 节点。
//
// 官方（`pinned-b11b274d`，`DrawableOsuJudgement.cs`）：
//   - 光是判定自己的子节点（`:29-35`）：居中、加色、`Depth = float.MaxValue`（画在判定其余部分后面）。判定整体在物件层之下（`judgementLayer`），只有判定文字（与旧版的叠层）代理到物件层之上，
//     所以光留在 `below`，且排在 `below` 里最前（在环爆、旧版主体与粒子后面）：本视图把自己的节点放进一个专属容器，容器插在 `below` 的第 0 位。
//   - 位置取物件（`:48-57`）；缩放 = 物件缩放（`:59`）× 光自己的缩放曲线（`:82`）；颜色取判定那一刻物件的强调色（`:46`、`SkinnableLighting.cs:46`）。
// 贴图按显示尺寸（原生像素 / `@2x` 倍率）画在判定中心，不裁（`SkinnableLighting` 没有 `maxSize`）。
//
// 池化与逐帧零分配同 `osuJudgementLayer.ts`、`osuLegacyJudgementView.ts`：节点经渲染器的计数工厂建，池只增不减，记录池化，「本帧还看见谁」用帧号戳，回收遍历数组。
// 强调色只在出生（或判定结果变了）时问皮肤取一次：`getComboColour` 每次新建对象，不在逐帧路径上调。

import type { Container, Sprite } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import type { RgbColour } from '../../skin/types.ts'
import { accentOf, type OsuComboIndices } from './osuAccent.ts'
import { writeJudgementLighting } from './osuLegacyFeedbackCurves.ts'
import type { OsuJudgementLightingReading, OsuNodeFactory } from './osuFeedbackStats.ts'
import type { LegacyFrame } from './osuLegacySkin.ts'

interface LightingRecord {
  key: number
  seenFrame: number
  result: HitResult
  hitMs: number
  /** 出生（或结果变了）时算好的 0xRRGGBB。 */
  tint: number
  /** 本帧写进精灵的光缩放，给读数钩子。 */
  scale: number
  /** 出生那一刻「命中光效」关着的判定没有精灵（`null`）：记录留着，只是为了让这条判定在寿命内不再被重新问设置（见 `update` 的 `enabled`）。 */
  sprite: Sprite | null
}

export class OsuJudgementLightingView {
  private readonly nodes: OsuNodeFactory
  private readonly below: Container
  private readonly layer: Container
  private readonly frameSkin: LegacyFrame

  private readonly active = new Map<number, LightingRecord>()
  private readonly activeList: LightingRecord[] = []
  private readonly recordFree: LightingRecord[] = []
  private readonly spriteFree: Sprite[] = []
  private liveCount = 0
  private frame = 0

  /** 逐帧复用的曲线输出，不建新对象。 */
  private readonly state = { alpha: 0, scale: 1 }

  /** 只在皮肤带 `lighting` 时建；容器插在 `below` 的第 0 位。「命中光效」关着时容器是空的（不建精灵）。 */
  constructor(nodes: OsuNodeFactory, below: Container, frame: LegacyFrame) {
    this.nodes = nodes
    this.below = below
    this.frameSkin = frame
    this.layer = nodes.container()
    this.layer.label = 'osu-judgement-lighting'
    below.addChildAt(this.layer, 0)
  }

  /** 每帧开始调一次（在这一帧的第一次 `update` 之前）。 */
  beginFrame(): void {
    this.frame += 1
  }

  /**
   * 摆一条判定光。`x`、`y` 是画布坐标的物件位置，`objectScale` 是物件缩放（半径 / `OBJECT_RADIUS`），`canvasScale` 是画布比例。
   * 调用方已判过：这个结果有颜色（`judgementLightingLit`）、`dt` 在 `[0, JUDGEMENT_LIGHTING_LIFETIME_MS)` 内。
   * `accent` / `combo` 是物件的强调色来源（开 SY 取 `accent`，否则按物件的两种连击序号取皮肤的连击色，48g）。
   *
   * `enabled` 是设置「命中光效」此刻的值，**只在这条判定第一次被看见（出生）时采用**：官方 `DrawableOsuJudgement.ApplyHitAnimations`（`:73-79`）每次判定读一次设置，
   * 关着就 `Lighting.Alpha = 0` 不播过渡——之后再改设置，这一条判定不受影响（开着出生的放完，关着出生的不补）。关着出生的判定留一条没有精灵的记录，让它寿命内不再被重新问。
   */
  update(
    key: number,
    result: HitResult,
    hitMs: number,
    tMs: number,
    x: number,
    y: number,
    objectScale: number,
    canvasScale: number,
    accent: RgbColour | null,
    combo: OsuComboIndices,
    enabled: boolean,
  ): void {
    let record = this.active.get(key)
    if (record === undefined) {
      record = this.birth(key, enabled)
      if (record.sprite !== null) this.recolour(record, result, accent, combo)
    } else if (record.sprite !== null && record.result !== result) {
      this.recolour(record, result, accent, combo)
    }
    record.seenFrame = this.frame
    record.hitMs = hitMs
    const sprite = record.sprite
    if (sprite === null) return // 出生时设置是关的：没有光
    const out = this.state
    if (!writeJudgementLighting(out, tMs - hitMs, true)) {
      sprite.alpha = 0 // 还没到判定时刻（调用方不该走到这里）：不显示
      return
    }
    record.scale = out.scale
    const frame = this.frameSkin
    const unit = objectScale * canvasScale * out.scale
    sprite.tint = record.tint
    sprite.width = (frame.texture.width / frame.scale) * unit
    sprite.height = (frame.texture.height / frame.scale) * unit
    sprite.position.set(x, y)
    sprite.alpha = out.alpha
  }

  /** 每帧结束调一次：这一帧没被 `update` 看见的回池（从后往前，换尾删除，不建迭代器）。 */
  endFrame(): void {
    const list = this.activeList
    for (let i = list.length - 1; i >= 0; i--) {
      const record = list[i]!
      if (record.seenFrame === this.frame) continue
      list[i] = list[list.length - 1]!
      list.pop()
      this.active.delete(record.key)
      this.release(record)
    }
  }

  /** 池的 live / free（给 `__owOsuFeedbackStats` 钩子）。 */
  pools(): { live: number; free: number } {
    return { live: this.liveCount, free: this.spriteFree.length }
  }

  /** 测试钩子 `__owOsuFeedback().lightings`：在场的每条判定光当前写进 Pixi 的值。调用时才分配。 */
  readings(): OsuJudgementLightingReading[] {
    const out: OsuJudgementLightingReading[] = []
    for (const record of this.activeList) {
      const sprite = record.sprite
      if (sprite === null) continue
      out.push({
        result: record.result,
        hitMs: record.hitMs,
        x: sprite.position.x,
        y: sprite.position.y,
        alpha: sprite.alpha,
        scale: record.scale,
        widthPx: sprite.width,
        heightPx: sprite.height,
        tint: sprite.tint as number,
        blend: String(sprite.blendMode),
        layer: this.layer.parent === this.below ? 'below' : 'above',
      })
    }
    return out
  }

  dispose(): void {
    for (const record of this.activeList) this.release(record)
    this.active.clear()
    this.activeList.length = 0
    for (const sprite of this.spriteFree) sprite.destroy()
    this.spriteFree.length = 0
    this.layer.destroy({ children: false })
  }

  // ---------------------------------------------------------------------------------------------

  private recolour(record: LightingRecord, result: HitResult, accent: RgbColour | null, combo: OsuComboIndices): void {
    const c = accentOf(accent, combo)
    record.result = result
    record.tint = (c.r << 16) | (c.g << 8) | c.b
  }

  private birth(key: number, enabled: boolean): LightingRecord {
    const record = this.recordFree.pop() ?? { key, seenFrame: 0, result: HitResult.None, hitMs: 0, tint: 0xffffff, scale: 1, sprite: null }
    record.key = key
    record.sprite = enabled ? this.acquire() : null
    this.active.set(key, record)
    this.activeList.push(record)
    return record
  }

  private release(record: LightingRecord): void {
    const sprite = record.sprite
    if (sprite) {
      sprite.visible = false
      sprite.alpha = 1
      this.spriteFree.push(sprite)
      this.liveCount -= 1
      record.sprite = null
    }
    this.recordFree.push(record)
  }

  private acquire(): Sprite {
    this.liveCount += 1
    const pooled = this.spriteFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(this.frameSkin.texture)
    sprite.anchor.set(0.5)
    sprite.blendMode = 'add' // `DrawableOsuJudgement.cs:33` Blending = Additive
    this.layer.addChild(sprite)
    return sprite
  }
}

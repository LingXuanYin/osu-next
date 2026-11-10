// 39m：osu 旧版皮肤判定的视图（判定贴图 hit0 / hit50 / hit100 / hit300、粒子、slidertickmiss / sliderendmiss、sliderpoint30 / 10）。
// 曲线与规则在 `osuLegacyFeedbackCurves.ts`、`osuLegacyJudgementPlan.ts`（纯函数、有单测）；解码在 `osuLegacySkin.ts`；这里只负责把它们写进 Pixi 节点。
//
// 层序（`DrawableJudgement.cs:43-56`、`LegacyJudgementPieceOld.cs:97`、`LegacyJudgementPieceNew.cs:107`）：判定整体在物件层之下（`judgementLayer`），
//   - 旧式（`LegacyJudgementPieceOld`）与滑条 tick / 尾命中（`LegacyJudgementPieceSliderTickHit`）整个代理到物件层之上（`GetAboveHitObjectsProxiedContent` = `CreateProxy()`）：画在 `above`；
//   - 新式（`LegacyJudgementPieceNew`）只有叠的那层临时旧式显示代理到物件层之上：叠层（加色）画在 `above`，主体与粒子（加色）留在 `below`，粒子在主体后面（`Depth = float.MaxValue`）。
// 尺寸：判定整体的缩放是物件缩放（`DrawableOsuJudgement.cs:59`）；贴图按显示尺寸（原生像素 / `@2x` 倍率）画在判定中心，不裁（判定贴图没有 `WithMaximumSize`）。
//
// 池化与逐帧零分配同 `osuJudgementLayer.ts`：节点经渲染器的计数工厂建，记录（含 150 个粒子规格）池化，「本帧还看见谁」用帧号戳，回收遍历数组。
// 一条判定「出生」那一帧（取记录、抽粒子与 miss 旋转）是一次性的，不在逐帧路径上。随机源可注入（节点单测用固定序列）。

import { Texture, type Container, type Sprite } from 'pixi.js'
import { HitResult } from '../../scoring/hitResult.ts'
import {
  LEGACY_JUDGEMENT_LIFETIME_MS,
  LEGACY_PARTICLE_COUNT,
  LEGACY_TICK_HIT_LIFETIME_MS,
  drawLegacyParticle,
  legacyAnimationFrameIndex,
  legacyJudgementNewAlpha,
  legacyJudgementNewMainScale,
  legacyJudgementOverlayAlpha,
  legacyJudgementOverlayScale,
  writeLegacyJudgementOld,
  writeLegacyParticle,
  writeLegacyTickHit,
  type LegacyJudgementPieceState,
  type LegacyParticleSpec,
} from './osuLegacyFeedbackCurves.ts'
import type { LegacyAnimation, LegacyFrame, LegacyJudgementSkin } from './osuLegacySkin.ts'
import type { OsuJudgementReading, OsuNodeFactory } from './osuFeedbackStats.ts'

/** 一条会出东西的旧版判定（`none` 在调用方就被挡掉了）。 */
export type LegacyJudgementDraw = Exclude<LegacyJudgementSkin, { kind: 'none' }>

/** 这条判定最长在场多久（ms）：旧式 / 新式是 1100（淡入后 500 ms 起 600 ms 淡出），tick / 尾命中是 360。 */
export function legacyJudgementLifetimeMs(skin: LegacyJudgementDraw): number {
  return skin.kind === 'tickHit' ? LEGACY_TICK_HIT_LIFETIME_MS : LEGACY_JUDGEMENT_LIFETIME_MS
}

type Style = 'old' | 'new' | 'tick'

interface LegacyRecord {
  key: number
  seenFrame: number
  style: Style
  result: HitResult
  hitMs: number
  skin: LegacyJudgementDraw
  /** miss 的旋转角（度），出生时抽（`LegacyJudgementPieceOld.cs:78`）。 */
  rotationDeg: number
  main: Sprite | null
  overlay: Sprite | null
  readonly particles: Sprite[]
  /** 粒子规格（只增不减，`particles.length` 是这条记录在用的个数）。 */
  readonly specs: LegacyParticleSpec[]
  /** 本帧写进主体的帧序号（给读数钩子）。 */
  frame: number
}

export class OsuLegacyJudgementView {
  private readonly nodes: OsuNodeFactory
  private readonly below: Container
  private readonly above: Container
  private readonly random: () => number

  private readonly active = new Map<number, LegacyRecord>()
  private readonly activeList: LegacyRecord[] = []
  private readonly recordFree: LegacyRecord[] = []
  private frame = 0

  private readonly oldFree: Sprite[] = []
  private readonly newMainFree: Sprite[] = []
  private readonly overlayFree: Sprite[] = []
  private readonly particleFree: Sprite[] = []

  /** 逐帧复用的输出，不建新对象。 */
  private readonly pieceState: LegacyJudgementPieceState = { alpha: 0, scale: 1, offsetY: 0, rotationDeg: 0 }
  private readonly tickState = { alpha: 0, offsetY: 0 }
  private readonly particleState = { x: 0, y: 0, alpha: 0 }

  constructor(nodes: OsuNodeFactory, below: Container, above: Container, random: () => number) {
    this.nodes = nodes
    this.below = below
    this.above = above
    this.random = random
  }

  /** 每帧开始调一次（在这一帧的第一次 `update` 之前）。 */
  beginFrame(): void {
    this.frame += 1
  }

  /**
   * 摆一条判定。`x`、`y` 是画布坐标的判定中心，`objectScale` 是物件缩放（半径 / `OBJECT_RADIUS`），`canvasScale` 是画布比例。
   * 调用方已按 `legacyJudgementLifetimeMs` 判过 `dt` 在寿命内。
   */
  update(
    skin: LegacyJudgementDraw,
    key: number,
    result: HitResult,
    hitMs: number,
    tMs: number,
    x: number,
    y: number,
    objectScale: number,
    canvasScale: number,
    version: number | undefined,
  ): void {
    const record = this.active.get(key) ?? this.birth(skin, key, result, hitMs)
    record.seenFrame = this.frame
    const dt = tMs - hitMs
    const unit = objectScale * canvasScale
    if (skin.kind === 'tickHit') {
      this.updateTick(record, skin.frame, dt, x, y, unit)
    } else if (record.style === 'old') {
      this.updateOld(record, skin.animation, dt, tMs, x, y, unit, version)
    } else {
      this.updateNew(record, skin.animation, skin.particle!, dt, tMs, x, y, unit)
    }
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

  /** 测试钩子 `__owOsuFeedback().judgements` 的旧版部分：在场的每条旧版判定当前写进 Pixi 的值。调用时才分配。 */
  readings(): OsuJudgementReading[] {
    const out: OsuJudgementReading[] = []
    for (const record of this.activeList) {
      const main = record.main!
      const overlay = record.overlay
      let particleCount = 0
      let particleAlphaMax = 0
      for (const p of record.particles) {
        if (p.visible) particleCount += 1
        if (p.alpha > particleAlphaMax) particleAlphaMax = p.alpha
      }
      const animation = record.skin.kind === 'piece' ? record.skin.animation : null
      out.push({
        kind: 'legacy',
        result: record.result,
        hitMs: record.hitMs,
        text: '',
        x: main.position.x,
        y: main.position.y,
        scale: 1,
        alpha: main.alpha,
        rotation: main.rotation,
        sizePx: main.width,
        tint: main.tint as number,
        rings: [],
        legacy: {
          style: record.style,
          frame: record.frame,
          frameCount: animation ? animation.frames.length : 1,
          widthPx: main.width,
          heightPx: main.height,
          layer: main.parent === this.above ? 'above' : 'below',
          blend: String(main.blendMode),
          overlay: overlay ? { alpha: overlay.alpha, widthPx: overlay.width, y: overlay.position.y, blend: String(overlay.blendMode), layer: overlay.parent === this.above ? 'above' : 'below' } : null,
          particles:
            record.style === 'new'
              ? { count: particleCount, alphaMax: particleAlphaMax, widthPx: record.particles[0]?.width ?? 0, blend: String(record.particles[0]?.blendMode ?? ''), layer: record.particles[0]?.parent === this.above ? 'above' : 'below' }
              : null,
        },
      })
    }
    return out
  }

  dispose(): void {
    for (const record of this.activeList) this.release(record)
    this.active.clear()
    this.activeList.length = 0
    for (const pool of [this.oldFree, this.newMainFree, this.overlayFree, this.particleFree]) {
      for (const s of pool) s.destroy()
      pool.length = 0
    }
  }

  // ---------------------------------------------------------------------------------------------

  private birth(skin: LegacyJudgementDraw, key: number, result: HitResult, hitMs: number): LegacyRecord {
    const record = this.recordFree.pop() ?? { key, seenFrame: 0, style: 'old' as Style, result, hitMs, skin, rotationDeg: 0, main: null, overlay: null, particles: [], specs: [], frame: 0 }
    record.key = key
    record.result = result
    record.hitMs = hitMs
    record.skin = skin
    record.rotationDeg = 0
    record.frame = 0
    if (skin.kind === 'tickHit') {
      record.style = 'tick'
      record.main = this.acquireOld()
    } else if (skin.particle === null) {
      record.style = 'old'
      record.main = this.acquireOld()
      // miss 的旋转角：`RNG.NextSingle(-8.6f, 8.6f)`，只有非 tick 的 miss 才用（`:78`）；抽一次，不论用不用，保持随机序列与出生一一对应。
      if (result === HitResult.Miss) record.rotationDeg = -8.6 + this.random() * 17.2
    } else {
      record.style = 'new'
      // 顺序：粒子先建（在主体后面），再是主体，叠层最后（`LegacyJudgementPieceNew.cs:37-60`）。粒子的随机抽取在 `Restart()`，早于任何旋转（新式没有 miss 的旋转）。
      for (let i = 0; i < LEGACY_PARTICLE_COUNT; i++) {
        let spec = record.specs[i]
        if (!spec) {
          spec = { distance: 0, durationMs: 0, direction: 0 }
          record.specs.push(spec)
        }
        drawLegacyParticle(this.random, spec)
        record.particles.push(this.acquireParticle())
      }
      record.main = this.acquireNewMain()
      record.overlay = this.acquireOverlay()
    }
    this.active.set(key, record)
    this.activeList.push(record)
    return record
  }

  private release(record: LegacyRecord): void {
    const main = record.main
    if (main) {
      this.hideSprite(main)
      if (record.style === 'new') this.newMainFree.push(main)
      else this.oldFree.push(main)
      record.main = null
    }
    if (record.overlay) {
      this.hideSprite(record.overlay)
      this.overlayFree.push(record.overlay)
      record.overlay = null
    }
    for (const p of record.particles) {
      this.hideSprite(p)
      this.particleFree.push(p)
    }
    record.particles.length = 0
    this.recordFree.push(record)
  }

  private hideSprite(sprite: Sprite): void {
    sprite.visible = false
    sprite.alpha = 1
    sprite.rotation = 0
  }

  private setFrameTexture(sprite: Sprite, frame: LegacyFrame, unit: number, scale: number): void {
    if (sprite.texture !== frame.texture) sprite.texture = frame.texture
    sprite.width = (frame.texture.width / frame.scale) * unit * scale
    sprite.height = (frame.texture.height / frame.scale) * unit * scale
  }

  private pickFrame(animation: LegacyAnimation, tMs: number, hitMs: number): number {
    // 判定贴图 `GetAnimation(名, true, false)`：不循环；`GotoFrame(0)` 后从判定时刻起播（`LegacyJudgementPieceOld.cs:42-43`、`LegacyJudgementPieceNew.cs:63-64`）。
    return legacyAnimationFrameIndex(tMs, hitMs, animation.frames.length, animation.frameLengthMs, false)
  }

  private updateOld(record: LegacyRecord, animation: LegacyAnimation, dt: number, tMs: number, x: number, y: number, unit: number, version: number | undefined): void {
    const s = this.pieceState
    writeLegacyJudgementOld(s, { result: record.result, version, rotationDeg: record.rotationDeg, multiFrame: animation.frames.length > 1, forceTransforms: false, finalScale: 1 }, dt)
    const index = this.pickFrame(animation, tMs, record.hitMs)
    record.frame = index
    const main = record.main!
    this.setFrameTexture(main, animation.frames[index]!, unit, s.scale)
    main.position.set(x, y + s.offsetY * unit)
    main.rotation = (s.rotationDeg * Math.PI) / 180
    main.alpha = s.alpha
  }

  private updateNew(record: LegacyRecord, animation: LegacyAnimation, particle: LegacyFrame, dt: number, tMs: number, x: number, y: number, unit: number): void {
    const multiFrame = animation.frames.length > 1
    const pieceAlpha = legacyJudgementNewAlpha(dt)
    const index = this.pickFrame(animation, tMs, record.hitMs)
    record.frame = index
    const frame = animation.frames[index]!
    const main = record.main!
    this.setFrameTexture(main, frame, unit, legacyJudgementNewMainScale(dt, multiFrame))
    main.position.set(x, y)
    main.alpha = pieceAlpha
    // 叠层：旧式非 miss 的缩放时间线（多帧动画也播），自己的透明度再乘整体（父层）的透明度。
    const overlay = record.overlay!
    this.setFrameTexture(overlay, frame, unit, legacyJudgementOverlayScale(dt))
    overlay.position.set(x, y)
    overlay.alpha = legacyJudgementOverlayAlpha(dt) * pieceAlpha
    // 粒子：位置以判定中心起算，透明度再乘整体的透明度。
    const p = this.particleState
    const sizeW = (particle.texture.width / particle.scale) * unit
    const sizeH = (particle.texture.height / particle.scale) * unit
    for (let i = 0; i < record.particles.length; i++) {
      const sprite = record.particles[i]!
      writeLegacyParticle(p, record.specs[i]!, dt)
      if (sprite.texture !== particle.texture) sprite.texture = particle.texture
      sprite.width = sizeW
      sprite.height = sizeH
      sprite.position.set(x + p.x * unit, y + p.y * unit)
      sprite.alpha = p.alpha * pieceAlpha
    }
  }

  private updateTick(record: LegacyRecord, frame: LegacyFrame, dt: number, x: number, y: number, unit: number): void {
    const s = this.tickState
    writeLegacyTickHit(s, dt)
    const main = record.main!
    this.setFrameTexture(main, frame, unit, 1)
    main.position.set(x, y + s.offsetY * unit)
    main.alpha = s.alpha
  }

  private acquireOld(): Sprite {
    const pooled = this.oldFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(Texture.EMPTY)
    sprite.anchor.set(0.5)
    this.above.addChild(sprite)
    return sprite
  }

  private acquireNewMain(): Sprite {
    const pooled = this.newMainFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(Texture.EMPTY)
    sprite.anchor.set(0.5)
    this.below.addChild(sprite)
    return sprite
  }

  private acquireOverlay(): Sprite {
    const pooled = this.overlayFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(Texture.EMPTY)
    sprite.anchor.set(0.5)
    sprite.blendMode = 'add' // `LegacyJudgementPieceNew.cs:57` 叠层 Blending = Additive
    this.above.addChild(sprite)
    return sprite
  }

  private acquireParticle(): Sprite {
    const pooled = this.particleFree.pop()
    if (pooled) {
      pooled.visible = true
      return pooled
    }
    const sprite = this.nodes.sprite(Texture.EMPTY)
    sprite.anchor.set(0.5)
    sprite.blendMode = 'add' // `ParticleExplosion.cs:25` Blending = Additive
    this.below.addChild(sprite)
    return sprite
  }
}

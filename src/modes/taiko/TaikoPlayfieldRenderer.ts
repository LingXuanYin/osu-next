// taiko playfield 的 Pixi 渲染器：把 `TaikoRuleset.objectStates` 的只读快照画成通栏顶部条 +
// 咚/咔音符 + 鼓卷 + 摇铃 + 判定反馈。镜像 `src/modes/osu/OsuPlayfieldRenderer.ts` 的既有分层
// （纯渲染，不认识判定逻辑本身），布局换算见 `layout.ts` 头注释——taiko 不复用
// `src/engine/PlayfieldTransform.ts`，直接在真实屏幕像素里排版。
//
// **可视对象一律池化复用，稳态每帧零新分配**：`acquireHit`/`acquireDrumRoll`/`acquireSwell`/
// `acquireFloatingText` 是各自唯一会 `new` 出新 Pixi 对象的地方，只在各自池空时才发生；
// `release*` 把对象放回池前先做同步重置。销毁遵守"皮肤纹理共享、自烘几何自毁"：note/鼓面用的
// 是 `skinTextureBridge` 缓存的共享 Texture，`sprite.destroy()` 用默认参数（不销毁纹理本身）；
// 摇铃的进度环是本实例自己烘的 `Graphics`，必须显式销毁。
//
// **输入管线的一处已知接缝缺口**（写进最终报告，不是本文件的"设计选择"）：
// `src/engine/InputCapture.ts` 只认 Z/X 两个键与 M1/M2 两个鼠标键，且把它们全部折叠成同一个
// 不带"按下的是哪个"信息、也没有"松开"事件的 `onPress({canvasX,canvasY,timeMs})`——这是给
// osu!"点哪都一样，任意合法键都行"的输入模型设计的，taiko 需要区分四个独立键位 + 松开事件
// （大音符第二击的"必须持续按住"语义，见 `TaikoRuleset.ts` 头注释）。本文件不允许修改
// `src/engine/`，采用两条并行输入通道弥补：
//   1. `toModelInput()` 服务于 `Gameplay.svelte` 现有的 `attachInputCapture` 管线（Z/X 与点击）——
//      只能拿到光标位置，按点击落在鼓面的"内圈(咚)/外圈(咔)"来分类，且永远只产出 `type:'press'`
//      （拿不到松开事件）。这条通道下的大音符第二击仍然能正常触发（因为"持续按住"在没有松开事件
//      的前提下天然满足），只是无法复现"松开后再按不算数"这一负向分支。
//   2. 本渲染器在 `create()` 时**独立**挂了一份 `window` 的 `keydown`/`keyup` 监听，键位对照官方
//      默认绑定（`TaikoRuleset.cs.GetDefaultKeyBindings`：D=LeftRim, F=LeftCentre, J=RightCentre,
//      K=RightRim），与 `InputCapture.ts` 的 `KEY_BINDINGS`(z/x) 完全不相交、不会重复响应同一次
//      按键。这条通道能拿到真正的按键身份与松开事件，是`四键都能玩、且大音符持续按住语义完整`
//      的主路径；`toModelInput` 的点击通道是它的降级后备。
//   两条通道共享的"喂给 ruleset 的时间戳"都没有 `InputCapture.ts` 那份"墙钟排队延迟回推"的修正
//   （那段逻辑是私有函数，本文件拿不到，也不允许把它挪到 `src/engine/` 之外复制一份并宣称
//   "就是它"）——本文件退而求其次，用最近一次 `render()` 拿到的 `trackTimeMs` 做时间戳，
//   引入至多一帧（约 16ms）的抖动，量级与被省略的那份排队延迟修正接近，但没有真正做那份修正。
//   这条差距需要 `src/engine/InputCapture.ts` 的所有者扩展"键身份 + keyup"之后才能收口，
//   本票范围内无法在不越界改 `src/engine/` 的前提下彻底解决。

import { Container, Graphics, Sprite, Text } from 'pixi.js'
import { TaikoRuleset, type TaikoAction, type TaikoObjectState, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from './TaikoRuleset.ts'
import { getSkinTexture, getSkinTextureSync } from './skinTextureBridge.ts'
import { computeTaikoLayout, type TaikoLayout } from './layout.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'

/** `TaikoStrongableHitObject.STRONG_SCALE`——大音符比普通音符放大这个倍率，官方源码字面常量。 */
const STRONG_SCALE = 1 / 0.65

const DON_TINT = 0xe0334d
const KAT_TINT = 0x2f9fe0

/** 命中反馈淡出时长（`HitAnimations` 开启时）——纯观感缓冲，判定早已由 `TaikoRuleset` 定型。 */
const HIT_FADE_MS = 260
/** `HitAnimations` 关闭时 miss 的淡出时长（2.10 节：100ms→60ms）。 */
const MISS_FADE_MS_ANIM_OFF = 60
const MISS_FADE_MS_ANIM_ON = 100
/** 飘字反馈存活时长。 */
const FLOATING_TEXT_MS = 600

const KEY_TO_ACTION: Record<string, TaikoAction> = {
  d: 'rimLeft',
  f: 'centreLeft',
  j: 'centreRight',
  k: 'rimRight',
}

interface HitVisual {
  readonly container: Container
  readonly sprite: Sprite
}

interface DrumRollVisual {
  readonly container: Container
  readonly body: Sprite
}

interface SwellVisual {
  readonly container: Container
  readonly ring: Graphics
  readonly icon: Sprite
}

interface FloatingTextVisual {
  readonly text: Text
}

function judgementLabel(result: HitResult | null): string {
  switch (result) {
    case HitResult.Great:
      return 'GREAT'
    case HitResult.Ok:
      return 'OK'
    case HitResult.Miss:
      return 'MISS'
    default:
      return ''
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

export class TaikoPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  private readonly bar: Graphics
  private readonly hitTargetLine: Graphics
  private readonly drumBody: Container
  private readonly drumCentre: Sprite
  private readonly drumRim: Sprite

  private layout: TaikoLayout

  private readonly hitPool: HitVisual[] = []
  private readonly hitAssigned = new Map<number, HitVisual>()
  private readonly drumRollPool: DrumRollVisual[] = []
  private readonly drumRollAssigned = new Map<number, DrumRollVisual>()
  private readonly swellPool: SwellVisual[] = []
  private readonly swellAssigned = new Map<number, SwellVisual>()
  private readonly floatingTextPool: FloatingTextVisual[] = []
  private readonly floatingTextActive: { visual: FloatingTextVisual; spawnedAtMs: number; baseY: number }[] = []
  private readonly spawnedFloatingText = new Set<string>()

  private lastTrackTimeMs = 0
  private baseScrollPxPerMs = 1
  private lastObjectsRef: readonly TaikoObjectState[] | null = null
  private currentRuleset: TaikoRuleset | null = null
  private readonly flashUntilWallMs: Record<'centre' | 'rim', number> = { centre: 0, rim: 0 }

  /** 2.10 节：命中动画总开关，默认开。关闭时 miss 淡出缩短、命中态跳过弹跳序列。 */
  hitAnimations = true

  /** 见 `ModeRenderer.setInputEnabled`。默认 true——本渲染器的键盘监听挂在构造函数里、整局只挂
   *  一次（不随暂停 detach/re-attach），所以必须有这么一个闸门，否则暂停/重看期间按键照样点亮鼓面。
   *  判定那一半由 `replay/patch.ts` 统一挡，不靠这个标志。 */
  private inputEnabled = true

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled
  }

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (!this.inputEnabled || e.repeat) return
    const action = KEY_TO_ACTION[e.key.toLowerCase()]
    if (!action) return
    this.flashDrum(action)
    this.currentRuleset?.applyInput({ type: 'press', action, timeMs: this.lastTrackTimeMs })
  }

  private readonly onKeyUp = (e: KeyboardEvent): void => {
    if (!this.inputEnabled) return
    const action = KEY_TO_ACTION[e.key.toLowerCase()]
    if (!action) return
    this.currentRuleset?.applyInput({ type: 'release', action, timeMs: this.lastTrackTimeMs })
  }

  private constructor(stage: Container, initialWidth: number, initialHeight: number) {
    this.stage = stage
    this.layout = computeTaikoLayout(initialWidth, initialHeight)

    this.bar = new Graphics()
    this.hitTargetLine = new Graphics()
    this.drumBody = new Container()
    this.drumCentre = new Sprite(getSkinTextureSync('taiko-don'))
    this.drumRim = new Sprite(getSkinTextureSync('taiko-kat'))
    this.drumCentre.anchor.set(0.5)
    this.drumRim.anchor.set(0.5)
    this.drumCentre.tint = DON_TINT
    this.drumRim.tint = KAT_TINT
    this.drumBody.addChild(this.drumRim, this.drumCentre)

    this.stage.addChild(this.bar, this.hitTargetLine, this.drumBody)

    window.addEventListener('keydown', this.onKeyDown, true)
    window.addEventListener('keyup', this.onKeyUp, true)

    this.layoutStatic()
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number): Promise<TaikoPlayfieldRenderer> {
    await Promise.all([getSkinTexture('taiko-don'), getSkinTexture('taiko-kat'), getSkinTexture('taiko-rollbody'), getSkinTexture('taiko-swell')])
    return new TaikoPlayfieldRenderer(stage, initialWidth, initialHeight)
  }

  resize(width: number, height: number): void {
    this.layout = computeTaikoLayout(width, height)
    this.layoutStatic()
  }

  /** 降级通道（见文件头注释）：只有光标位置，按落在鼓面的内圈/外圈分类，恒 `type:'press'`。 */
  toModelInput(canvasX: number, canvasY: number, timeMs: number): { type: 'press'; action: TaikoAction; timeMs: number } {
    const cx = this.layout.drumWidth / 2
    const cy = this.layout.barTop + this.layout.barHeight / 2
    const dx = canvasX - cx
    const dy = canvasY - cy
    const dist = Math.sqrt(dx * dx + dy * dy)
    const radius = this.layout.drumWidth / 2
    const action: TaikoAction = dist <= radius * 0.55 ? 'centreLeft' : 'rimLeft'
    this.flashDrum(action)
    return { type: 'press', action, timeMs }
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const taiko = ruleset as TaikoRuleset
    this.currentRuleset = taiko
    this.lastTrackTimeMs = trackTimeMs

    const objects = taiko.objectStates
    if (objects !== this.lastObjectsRef) {
      this.lastObjectsRef = objects
      const first = objects[0]
      this.baseScrollPxPerMs = first ? first.scrollPxPerMs : 1
    }

    const trackWidth = Math.max(1, this.currentCanvasWidth - this.layout.hitTargetX)
    const screenPxPerOsuPxMs = trackWidth / Math.max(1e-6, this.baseScrollPxPerMs * this.layout.timeRangeMs)

    const stillVisibleHits = new Set<number>()
    const stillVisibleRolls = new Set<number>()
    const stillVisibleSwells = new Set<number>()

    for (const obj of objects) {
      if (obj.kind === 'hit') this.renderHit(obj, trackTimeMs, screenPxPerOsuPxMs, stillVisibleHits)
      else if (obj.kind === 'drumroll') this.renderDrumRoll(obj, trackTimeMs, screenPxPerOsuPxMs, stillVisibleRolls)
      else this.renderSwell(obj, trackTimeMs, screenPxPerOsuPxMs, stillVisibleSwells)
    }

    for (const [index, visual] of this.hitAssigned) {
      if (stillVisibleHits.has(index)) continue
      this.hitAssigned.delete(index)
      this.releaseHit(visual)
    }
    for (const [index, visual] of this.drumRollAssigned) {
      if (stillVisibleRolls.has(index)) continue
      this.drumRollAssigned.delete(index)
      this.releaseDrumRoll(visual)
    }
    for (const [index, visual] of this.swellAssigned) {
      if (stillVisibleSwells.has(index)) continue
      this.swellAssigned.delete(index)
      this.releaseSwell(visual)
    }

    this.updateFloatingText(trackTimeMs)
    this.updateDrumFlash()
  }

  dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown, true)
    window.removeEventListener('keyup', this.onKeyUp, true)
    this.currentRuleset = null

    for (const visual of this.hitAssigned.values()) this.releaseHit(visual)
    this.hitAssigned.clear()
    while (this.hitPool.length > 0) {
      const v = this.hitPool.pop()!
      v.container.destroy({ children: false })
      v.sprite.destroy()
    }

    for (const visual of this.drumRollAssigned.values()) this.releaseDrumRoll(visual)
    this.drumRollAssigned.clear()
    while (this.drumRollPool.length > 0) {
      const v = this.drumRollPool.pop()!
      v.container.destroy({ children: false })
      v.body.destroy()
    }

    for (const visual of this.swellAssigned.values()) this.releaseSwell(visual)
    this.swellAssigned.clear()
    while (this.swellPool.length > 0) {
      const v = this.swellPool.pop()!
      v.container.destroy({ children: false })
      v.ring.destroy() // 自烘几何，必须销毁
      v.icon.destroy()
    }

    for (const entry of this.floatingTextActive) this.floatingTextPool.push(entry.visual)
    this.floatingTextActive.length = 0
    while (this.floatingTextPool.length > 0) {
      const v = this.floatingTextPool.pop()!
      v.text.destroy()
    }
    this.spawnedFloatingText.clear()

    this.bar.destroy()
    this.hitTargetLine.destroy()
    this.drumBody.destroy({ children: true })
  }

  private get currentCanvasWidth(): number {
    // `layout.ts` 不单独保留 canvasWidth——由 `resize()`/构造时传入的宽高换算出的
    // `hitTargetX`/`timeRangeMs` 已经把宽度信息编码进去；这里只需要一个"轨道右边界"，
    // 用 stage 的 hitArea 或最近一次 resize 的宽度都行，取更简单的：drumWidth 之外的可用宽度
    // 由 `bar` 的宽度代表（`layoutStatic` 里已经把 `bar.width` 设成画布宽度）。
    return this.bar.width
  }

  private layoutStatic(): void {
    const { barTop, barHeight, drumWidth } = this.layout
    const width = this.bar.width > 0 ? this.bar.width : 800 // 首次布局前的占位，随后 resize() 会覆盖

    this.bar.clear()
    this.bar.rect(0, barTop, Math.max(width, 1), barHeight).fill({ color: 0x14141c, alpha: 0.92 })
    this.bar.width = width // 记录当前画布宽度供 render() 换算轨道宽度使用（见 currentCanvasWidth）

    this.hitTargetLine.clear()
    const hitTargetX = drumWidth + barHeight * 0.15
    this.hitTargetLine.rect(hitTargetX - 2, barTop, 4, barHeight).fill({ color: 0xffffff, alpha: 0.6 })

    this.drumBody.position.set(drumWidth / 2, barTop + barHeight / 2)
    this.drumRim.width = this.drumRim.height = drumWidth
    this.drumCentre.width = this.drumCentre.height = drumWidth * 0.62
  }

  // --- 音符 ---

  private renderHit(obj: TaikoHitState, trackTimeMs: number, screenPxPerOsuPxMs: number, visible: Set<number>): void {
    const appearAt = obj.time - this.layout.timeRangeMs
    const disappearAt = obj.time + HIT_FADE_MS + 100
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.hitAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireHit()
      this.hitAssigned.set(obj.index, visual)
      visual.sprite.texture = getSkinTextureSync(obj.hitType === 'centre' ? 'taiko-don' : 'taiko-kat')
      visual.sprite.tint = obj.hitType === 'centre' ? DON_TINT : KAT_TINT
    }

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const diameter = this.layout.barHeight * (obj.isStrong ? 0.5 * STRONG_SCALE : 0.5)
    visual.container.position.set(x, this.layout.barTop + this.layout.barHeight / 2)

    if (!obj.judged) {
      visual.sprite.alpha = 1
      visual.sprite.width = visual.sprite.height = diameter
    } else {
      const fadeMs = this.hitAnimations ? HIT_FADE_MS : obj.result === HitResult.Miss ? MISS_FADE_MS_ANIM_OFF : HIT_FADE_MS * 0.4
      const progress = clamp01((trackTimeMs - obj.time) / fadeMs)
      visual.sprite.alpha = 1 - progress
      const bounce = this.hitAnimations && obj.result !== HitResult.Miss ? 1 + 0.25 * Math.sin(progress * Math.PI) : 1
      visual.sprite.width = visual.sprite.height = diameter * bounce
      if (this.hitAnimations && obj.result !== HitResult.Miss) {
        visual.container.position.y = this.layout.barTop + this.layout.barHeight / 2 - 24 * Math.sin(progress * Math.PI)
      }
    }

    this.maybeSpawnFloatingText(`hit:${obj.index}`, obj.judged, obj.result, x, this.layout.barTop - 8, trackTimeMs, obj.time)
  }

  private renderDrumRoll(obj: TaikoDrumRollState, trackTimeMs: number, screenPxPerOsuPxMs: number, visible: Set<number>): void {
    const appearAt = obj.time - this.layout.timeRangeMs
    const disappearAt = obj.endTime + 200
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.drumRollAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireDrumRoll()
      this.drumRollAssigned.set(obj.index, visual)
    }

    const startX = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const endX = this.layout.hitTargetX + (obj.endTime - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const height = this.layout.barHeight * (obj.isStrong ? 0.5 * STRONG_SCALE : 0.5)
    visual.container.position.set(startX, this.layout.barTop + this.layout.barHeight / 2 - height / 2)
    visual.body.width = Math.max(2, endX - startX)
    visual.body.height = height

    const hitCount = obj.ticks.filter((t) => t.judged && t.result !== HitResult.IgnoreMiss).length
    const ratio = obj.ticks.length > 0 ? hitCount / obj.ticks.length : 0
    // 故事 5：命中速度是否跟得上节奏，在暗色/亮色之间过渡——用已命中比例近似"当前打得够不够快"。
    visual.body.alpha = obj.containerJudged ? Math.max(0, 1 - clamp01((trackTimeMs - obj.endTime) / 200)) : 0.45 + 0.55 * ratio
  }

  private renderSwell(obj: TaikoSwellState, trackTimeMs: number, screenPxPerOsuPxMs: number, visible: Set<number>): void {
    const appearAt = obj.time - this.layout.timeRangeMs
    const disappearAt = obj.endTime + 300
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.swellAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireSwell()
      this.swellAssigned.set(obj.index, visual)
    }

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const clampedX = obj.judged || trackTimeMs >= obj.time ? this.layout.hitTargetX : x // 命中开始后原地不动
    const radius = this.layout.barHeight * 0.42
    visual.container.position.set(clampedX, this.layout.barTop + this.layout.barHeight / 2)

    const progress = clamp01(obj.hitsSoFar / Math.max(1, obj.requiredHits))
    visual.ring.clear()
    visual.ring.circle(0, 0, radius).stroke({ width: 6, color: 0x2f9fe0, alpha: 0.25 })
    if (progress > 0) {
      // 官方形状：连续扩张的环形进度（Q19 裁定收敛回官方，不用数字倒计时）。
      visual.ring.arc(0, 0, radius, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2).stroke({ width: 6, color: 0xffe066 })
    }
    visual.icon.rotation = (trackTimeMs / 250) % (Math.PI * 2)
    visual.icon.width = visual.icon.height = radius * 1.1

    const fadeOut = obj.judged ? clamp01((trackTimeMs - obj.endTime) / 300) : 0
    visual.container.alpha = 1 - fadeOut
  }

  // --- 池 ---

  private acquireHit(): HitVisual {
    const pooled = this.hitPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const sprite = new Sprite(getSkinTextureSync('taiko-don'))
    sprite.anchor.set(0.5)
    container.addChild(sprite)
    this.stage.addChild(container)
    return { container, sprite }
  }

  private releaseHit(visual: HitVisual): void {
    visual.container.visible = false
    visual.container.position.y = 0
    visual.sprite.alpha = 1
    this.hitPool.push(visual)
  }

  private acquireDrumRoll(): DrumRollVisual {
    const pooled = this.drumRollPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const body = new Sprite(getSkinTextureSync('taiko-rollbody'))
    body.anchor.set(0, 0.5)
    body.tint = 0xffb84d
    container.addChild(body)
    this.stage.addChild(container)
    return { container, body }
  }

  private releaseDrumRoll(visual: DrumRollVisual): void {
    visual.container.visible = false
    visual.body.alpha = 1
    this.drumRollPool.push(visual)
  }

  private acquireSwell(): SwellVisual {
    const pooled = this.swellPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const ring = new Graphics()
    const icon = new Sprite(getSkinTextureSync('taiko-swell'))
    icon.anchor.set(0.5)
    icon.tint = 0xffe066
    container.addChild(ring, icon)
    this.stage.addChild(container)
    return { container, ring, icon }
  }

  private releaseSwell(visual: SwellVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
    visual.ring.clear()
    this.swellPool.push(visual)
  }

  private acquireFloatingText(): FloatingTextVisual {
    const pooled = this.floatingTextPool.pop()
    if (pooled) {
      pooled.text.visible = true
      return pooled
    }
    const text = new Text({ text: '', style: { fill: 0xffffff, fontFamily: 'sans-serif', fontWeight: 'bold', fontSize: 20 } })
    text.anchor.set(0.5)
    this.stage.addChild(text)
    return { text }
  }

  private releaseFloatingText(visual: FloatingTextVisual): void {
    visual.text.visible = false
    visual.text.alpha = 1
  }

  private maybeSpawnFloatingText(key: string, judged: boolean, result: HitResult | null, x: number, y: number, trackTimeMs: number, anchorTimeMs: number): void {
    if (!judged || this.spawnedFloatingText.has(key)) return
    this.spawnedFloatingText.add(key)
    const visual = this.acquireFloatingText()
    visual.text.text = judgementLabel(result)
    visual.text.tint = result === HitResult.Miss ? 0xff6b6b : result === HitResult.Ok ? 0xffe066 : 0x6be07a
    visual.text.position.set(x, y)
    this.floatingTextActive.push({ visual, spawnedAtMs: anchorTimeMs, baseY: y })
  }

  private updateFloatingText(trackTimeMs: number): void {
    for (let i = this.floatingTextActive.length - 1; i >= 0; i--) {
      const entry = this.floatingTextActive[i]!
      const progress = clamp01((trackTimeMs - entry.spawnedAtMs) / FLOATING_TEXT_MS)
      entry.visual.text.alpha = 1 - progress
      entry.visual.text.y = entry.baseY - progress * 24 // 向上飘一段后淡出（故事 14）
      if (progress >= 1) {
        this.releaseFloatingText(entry.visual)
        this.floatingTextActive.splice(i, 1)
      }
    }
  }

  private flashDrum(action: TaikoAction): void {
    const isCentre = action === 'centreLeft' || action === 'centreRight'
    this.flashUntilWallMs[isCentre ? 'centre' : 'rim'] = performance.now() + 120
  }

  private updateDrumFlash(): void {
    const now = performance.now()
    this.drumCentre.alpha = now < this.flashUntilWallMs.centre ? 1 : 0.75
    this.drumRim.alpha = now < this.flashUntilWallMs.rim ? 1 : 0.75
  }
}

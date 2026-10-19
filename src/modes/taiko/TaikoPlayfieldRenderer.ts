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
// **25b 号票收口了此前的输入接缝缺口**（原头注释描述的"两条并行通道、taiko 键盘监听整局只挂一次、
// 时间戳没有排队延迟修正"）：
//   1. `toModelInput()` 现在**恒返回 `null`**，与 `CatchPlayfieldRenderer.ts` 同一处理——不是
//      "降级后备"。原先的设计是"按点击落在鼓面内圈/外圈猜 centreLeft/rimLeft"，但
//      `TAIKO_DEFAULTS`（`keybinds.ts`）本身就把 `mouseleft`/`mouseright` 绑到了
//      `centreLeft`/`rimLeft`——`src/engine/InputCapture.ts` 固定用 osu! 作用域，而 osu!
//      默认键位同样把 `mouseleft`/`mouseright` 绑到 `leftButton`/`rightButton`
//      （两边都是"默认键位"，不是玩家改键后才冲突）。一次鼠标点击会同时触发这里的猜测式 fallback
//      与 `attachInput()` 的真实键位解析，对 `ruleset.applyInput()` 各调一次——同一次物理点击
//      判两次（`TaikoRuleset` 头注释"25b 号票文件头注释：本仓不区分具体按键"排除不了这种重复，
//      两次调用是完全独立的两次判定输入）。`attachInput()` 已经用真实键位覆盖了鼠标输入（含
//      `mouseleft`/`mouseright` 默认绑定），不再需要这条基于画布坐标猜测的后备。
//   2. 真正的四键（含鼠标左右键）输入是 `attachInput()`——由 `registry.ts` 的
//      `attachModeSpecificInput('taiko', ...)` 在每次装配/重开时调用，随 `Gameplay.svelte` 的
//      `input`/`modeInput` 生命周期一起 attach/detach（不再是"整局只挂一次"）。键位读 32 号票
//      `resolveRulesetBindings(taikoScope, overrides)` + `matchActions`（不再硬编码 D/F/J/K），
//      时间戳用 `InputCapture.ts` 导出的 `correctedTrackTimeMs(eventTimeStampMs, clock)`——与
//      `InputCapture.ts`/`modes/catch/input.ts`/`modes/mania/input.ts` 共用同一份公式，
//      不再是"用上一帧 `trackTimeMs` 近似"的至多一帧抖动。

import { Container, Graphics, NineSliceSprite, Sprite, Text, Texture } from 'pixi.js'
import { TaikoRuleset, type TaikoAction, type TaikoObjectState, type TaikoHitState, type TaikoDrumRollState, type TaikoSwellState } from './TaikoRuleset.ts'
import { getSkinTexture, getSkinTextureSync, getSkinTextureScale } from './skinTextureBridge.ts'
import { computeTaikoLayout, type TaikoLayout } from './layout.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import type { ModeRenderer } from '../../engine/ModeRenderer.ts'
import type { ModeRuleset } from '../types.ts'
import { correctedTrackTimeMs, HeldActionTracker, PointerButtonsTracker } from '../../engine/InputCapture.ts'
import type { AudioClock } from '../../engine/AudioClock.ts'
import type { TaikoSingleTapGate, TaikoGateAction } from '../../mods/taikoSingleTapGate.ts'

/**
 * 24b 号票修复轮：`checkAction` 第三参——逐字对应
 * `playfield.HitObjectContainer.AliveObjects.FirstOrDefault(h => h.Result?.HasResult != true)`
 * （`TaikoModSingleTap.cs:90-93`，`pinned-b11b274d`）。核实方 verify-24b 报告 §4 指出的两处偏差
 * 已按官方源码改正：
 *   1. **判定完成的定义**：官方看的是 `Result?.HasResult`（主判定是否已出），不要求强音符的第二击
 *      也定型——`TaikoHitState.judged` 就是主判定（对照 `TaikoRuleset.ts` 的 `TaikoHitState` 字段
 *      注释："第一次命中主音符……"），不再 `&& obj.strongJudged`。改了之后：强音符主判已出、
 *      第二击还没打时，官方已经把"下一个物件"推进到后面那个普通音符（锁键恢复），本仓现在同样如此。
 *   2. **Alive 与否**：官方只看"已经滚入 playfield"的物件，不是谱面剩余的全部物件。本仓没有
 *      `AliveObjects` 概念，但渲染器算物件"出现"时刻的公式已经有了（见 `renderHit` 里
 *      `appearAt = obj.time - taikoObjectAppearLeadMs(…)`，三处 `render*` 与本函数共用同一条公式；22h-2 之前是
 *      `obj.time - timeRangeMs`（D207），18d（D225）起再加官方保守包围盒的 100 单位出场余量——官方的 `AliveObjects`
 *      就是按含余量的 `LifetimeStart` 判的，不是按 HD 的淡出起点 `S − preempt`）——
 *      直接复用它当"是否已存活"的判据：`trackTimeMs < obj.time - preempt_i` 时视为还没滚入，
 *      按官方语义此时 `AliveObjects` 里没有它，`FirstOrDefault` 落空 ⇒ 直接放行任意键的通道不成立，
 *      落回下面的同键/换键锁判断——修的正是"谱面中段出现空档时官方仍锁键、本仓误放行"那条偏差。
 *      物件按 `time` 升序排列（`objectStates` 既有不变量），第一个未判定物件不存活时，后面的
 *      物件同样不存活，直接返回 `false` 是安全的。
 */
export function nextUnjudgedIsStrongNonDrumRoll(objects: readonly TaikoObjectState[], trackTimeMs: number, timeRangeMs: number, entryRatio: number): boolean {
  // 22h-2（D207）：存活起点与渲染器的出现时刻同一条公式（每个物件按自己的滚动速度算 preempt）；基准同渲染器：第一个物件的滚动速度。
  // 18d（D225）：`entryRatio` = 出场余量 / 轨道宽（`taikoEntryMarginPx(barHeight) / (画布宽 − hitTargetX)`），与渲染器同一个量。
  const baseScrollPxPerMs = objects[0] ? objects[0].scrollPxPerMs : 1
  for (const obj of objects) {
    // `Result?.HasResult`：hit 用主判定 `judged`（不看 `strongJudged`），drumroll 用
    // `containerJudged`，swell 用 `judged`——与 `TaikoRuleset.ts` 的 `isFullyResolved` 不再同形状
    // 是刻意的，官方这里没有"强音符第二击"这层区分。
    const resolved = obj.kind === 'hit' ? obj.judged : obj.kind === 'drumroll' ? obj.containerJudged : obj.judged
    if (resolved) continue
    if (trackTimeMs < obj.time - taikoObjectAppearLeadMs(timeRangeMs, baseScrollPxPerMs, obj.scrollPxPerMs, entryRatio)) return false
    return obj.kind === 'hit' && obj.isStrong
  }
  return false
}
import { resolveRulesetBindings, type RulesetScope } from '../../settings/keybinds.ts'
import { physicalKeyFromKeyboardEvent, buttonIndexToButtonsBit } from '../../settings/inputEvents.ts'
import { getSetting, subscribeSetting } from '../../settings/store.ts'
import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
import { flashlightShapeOf, flashlightSmoothness, taikoHdAlphaForObject, visibilityIsBreakTime, type VisibilityConfig } from '../../mods/visibility.ts'
import { FlashlightField } from '../shared/flashlightField.ts'
import { FlashlightSizeDriver } from '../shared/flashlightDriver.ts'
import { installVisibilityHook, type DrumRollPixelRect, type DrumRollReading, type VisibilityObjectReading, type VisibilitySnapshot } from '../shared/visibilityHook.ts'
import { NO_VISIBILITY, type RendererOptions } from '../shared/visibilityWiring.ts'
import { TAIKO_PLAYFIELD_BASE_HEIGHT, taikoEntryMarginPx, taikoObjectAppearLeadMs, taikoObjectPreemptMs } from './taikoPreempt.ts'

/** `TaikoStrongableHitObject.STRONG_SCALE`——大音符比普通音符放大这个倍率，官方源码字面常量。 */
const STRONG_SCALE = 1 / 0.65

/** 官方 LegacyCirclePiece.cs circle_piece_size.Y——底色/overlay 各自显示尺寸相对这个基准做统一缩放。 */
const CIRCLE_PIECE_BASE = 128

const DON_TINT = 0xe0334d
const KAT_TINT = 0x2f9fe0

/** 命中反馈淡出时长（`HitAnimations` 开启时）——纯观感缓冲，判定早已由 `TaikoRuleset` 定型。 */
const HIT_FADE_MS = 260
/** `HitAnimations` 关闭时 miss 的淡出时长（2.10 节：100ms→60ms）。 */
const MISS_FADE_MS_ANIM_OFF = 60
const MISS_FADE_MS_ANIM_ON = 100
/** 飘字反馈存活时长。 */
const FLOATING_TEXT_MS = 600

const TAIKO_SCOPE: RulesetScope = { ruleset: 'taiko', variant: 1 }

export interface TaikoInputHandle {
  detach(): void
  /** 强制松开当前所有持有中的键位（暂停/失焦时用）——大音符第二击的"必须持续按住"语义如果不在
   *  暂停前补发松开，恢复后会一直算"仍按住"。 */
  releaseAll(): void
}

interface HitVisual {
  readonly container: Container
  readonly sprite: Sprite
  readonly overlaySprite: Sprite
}

/**
 * 鼓卷的可视对象（18d）。容器原点 = 头部圆心（物件时刻的位置、轨道中线）；三个子对象互斥地显示：
 *   - 内置皮肤：`capsule`（九宫格，两端半圆按屏上半高、中段拉伸；官方 `ArgonElongatedCirclePiece` 的胶囊）；
 *   - 导入皮肤（`taiko-roll-middle` 存在，对应官方 `TaikoLegacySkinTransformer.cs:115-117` 的门）：`legacyBody` 拉满
 *     `[0, L]`，`legacyTail` 是可选的 `taiko-roll-end` 尾盖（缺图时官方的 `tailCircle` 是空纹理，什么也不画，本仓同样隐藏）。
 * 三者的 alpha 都挂在 `container` 上（亮暗过渡与淡出一处写）。
 */
interface DrumRollVisual {
  readonly container: Container
  readonly capsule: NineSliceSprite
  readonly legacyBody: Sprite
  readonly legacyTail: Sprite
}

/** 鼓卷的几何（画布像素）：`computeDrumRollShape` 的结果。 */
export interface DrumRollShape {
  /** 头部半圆圆心 x = 物件时刻的位置。 */
  readonly headX: number
  /** 头尾圆心距离，恒 ≥ 0。 */
  readonly length: number
  /** 半径 = 半高；与 `length` 无关（端头不随长度变形）。 */
  readonly radius: number
  /** 胶囊的左右缘与总宽（`length + 2·radius` = 官方主件宽 `Parent.DrawSize.X + DrawHeight`）。 */
  readonly capsuleLeft: number
  readonly capsuleRight: number
  readonly capsuleWidth: number
}

/**
 * 18d（D224）：鼓卷胶囊的几何。官方：`DrawableTaikoHitObject.cs:129` 的 `OriginPosition => (DrawHeight/2, DrawHeight/2)`、
 * `DrawableDrumRoll.cs:182` 的 `Content.X = DrawHeight/2`、`ArgonElongatedCirclePiece.cs:30` 的 `Width = Parent.DrawSize.X + DrawHeight`
 * 三者叠加后，胶囊 = `[X − H/2, X + L + H/2]`，头尾半圆的圆心恰为物件时刻 `X` 与结束时刻 `X + L`（逐行推导见交付报告 ①）。
 * 竖直方向由容器 y（轨道中线）与精灵锚点 `0.5` 各出一半——**不再**额外减 `height/2`（D224 的双扣）。
 */
export function computeDrumRollShape(headX: number, tailX: number, height: number): DrumRollShape {
  const radius = Math.max(0, height) / 2
  const length = Math.max(0, tailX - headX)
  return { headX, length, radius, capsuleLeft: headX - radius, capsuleRight: headX + length + radius, capsuleWidth: length + 2 * radius }
}

/** 导入皮肤尾盖（`LegacyDrumRoll.cs:49-56`：`FillMode.Fit`、`Anchor = CentreRight`、`Origin = CentreLeft`）的显示尺寸。
 *  `Fit` 在 `L × H` 的父盒里保持贴图长宽比 `ar`：宽 = `min(L, H·ar)`，高 = 宽 / `ar`（`Drawable.cs:920-927`）。尾盖的左缘落在 `x = L`（结束时刻）。 */
export function computeLegacyRollTailSize(length: number, height: number, textureAspect: number): { width: number; height: number } {
  if (!(textureAspect > 0) || !Number.isFinite(textureAspect)) return { width: 0, height: 0 }
  const width = Math.min(Math.max(0, length), height * textureAspect)
  return { width, height: width / textureAspect }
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

/** 39d 修复轮 2：overlay 与大鼓贴图都是可选的（很多导入皮肤不提供，本仓默认皮肤完全没有）——
 *  用 `getSkinTexture()` 的必得路径会在解析不到时抛错，这里包一层 try/catch，解析不到就返回
 *  `null`（不是编码错误，是官方"这张图不存在"的正常路径，见 `LegacyCirclePiece.cs:53-64`
 *  `getDrawableFor` 可能返回 `null` 的语义）。 */
async function tryLoadOptionalTexture(elementName: string): Promise<Texture | null> {
  try {
    return await getSkinTexture(elementName)
  } catch {
    return null
  }
}

export class TaikoPlayfieldRenderer implements ModeRenderer {
  private readonly stage: Container
  /** 22h-2：所有池化物件（音符、鼓卷、摇铃、飘字）挂在这一层，FL 层是它的兄弟、在其上（裁定第 8 条）。 */
  private readonly objectsLayer: Container
  private readonly bar: Graphics
  private readonly hitTargetLine: Graphics
  private readonly drumBody: Container
  private readonly drumCentre: Sprite
  private readonly drumRim: Sprite

  private layout: TaikoLayout
  /** 画布宽度（CSS 像素）：构造与 `resize()` 传进来的值，是轨道右缘 `layoutStatic()`、音符进场位置 `render()` 的唯一来源。
   *  18c（D219）之前这个量靠 `bar` 图形的宽度「代表」，首次布局时图形为空、落到占位值 800，`resize()` 又从不更新它，轨道于是恒停在 x = 800。 */
  private canvasWidth: number

  private readonly hitPool: HitVisual[] = []
  private readonly hitAssigned = new Map<number, HitVisual>()
  /** 39d 修复轮 2：overlay/大鼓是可选贴图，解析不到时值是 `null`——跟 `hitAssigned`/`hitPool`
   *  这类"确定存在"的资源分开存，取值时要判空。只在 `create()` 里 await 一次，渲染帧内同步读。 */
  private readonly optionalTextures: Map<string, Texture | null>
  private readonly drumRollPool: DrumRollVisual[] = []
  private readonly drumRollAssigned = new Map<number, DrumRollVisual>()
  /** 18d：鼓卷是否走导入皮肤的 legacy 形态（`taiko-roll-middle` 存在）。皮肤在构造时就已定，游玩中不会换（换皮肤会让同步取纹理抛错，既有约束）。
   *  官方对应：`TaikoLegacySkinTransformer.cs:115-117`，`taiko-roll-middle` 存在才返回 `LegacyDrumRoll`，否则回落默认实现。 */
  private readonly legacyRoll: boolean
  /** 尾盖贴图（`taiko-roll-end`）；只在 `legacyRoll` 为真且皮肤带这张图时非空。缺图时官方的 `tailCircle` 是空纹理，什么也不画。 */
  private readonly rollEndTexture: Texture | null
  private readonly swellPool: SwellVisual[] = []
  private readonly swellAssigned = new Map<number, SwellVisual>()
  private readonly floatingTextPool: FloatingTextVisual[] = []
  private readonly floatingTextActive: { visual: FloatingTextVisual; spawnedAtMs: number; baseY: number }[] = []
  private readonly spawnedFloatingText = new Set<string>()

  private baseScrollPxPerMs = 1
  private lastObjectsRef: readonly TaikoObjectState[] | null = null
  /** D208：每帧复用的「本帧仍可见」集合（`render()` 开头 `.clear()`），不再每帧 `new Set`。 */
  private readonly stillVisibleHits = new Set<number>()
  private readonly stillVisibleRolls = new Set<number>()
  private readonly stillVisibleSwells = new Set<number>()
  /** 22h-2：可见性配置（HD / FL）；没有可见性类 mod 时是 `NO_VISIBILITY`，渲染行为与 22h-2 之前一致（D207 的出现时刻除外）。 */
  private readonly visibility: VisibilityConfig
  private readonly flField: FlashlightField | null
  private readonly flDriver: FlashlightSizeDriver | null
  /** 最近一次 `render()` 收到的 ruleset 与谱面时间，只供测试钩子读。 */
  private lastObjects: readonly TaikoObjectState[] = []
  private lastTrackTimeMs = 0
  private readonly removeVisibilityHook: () => void
  private readonly flashUntilWallMs: Record<'centre' | 'rim', number> = { centre: 0, rim: 0 }

  /** 2.10 节：命中动画总开关，默认开。关闭时 miss 淡出缩短、命中态跳过弹跳序列。 */
  hitAnimations = true

  /** 见 `ModeRenderer.setInputEnabled`。默认 true——`attachInput()` 装配的键盘监听不看
   *  `playState`（那不是它的职责，判定那一半由 `replay/patch.ts` 统一挡），这个闸门单独负责
   *  "暂停/重看期间按键不该把鼓面点亮"这个纯观感问题。 */
  private inputEnabled = true

  setInputEnabled(enabled: boolean): void {
    this.inputEnabled = enabled
  }

  /** 24b 号票：taiko Single Tap（SG）门——`Gameplay.svelte` 在装配/重开/关闭 mod 时调用，
   *  `null` 即关闭（`attachInput()` 里读到 `null` 直接放行，等价于未装 mod）。 */
  private singleTapGate: TaikoSingleTapGate | null = null
  private lastGateTrackTimeMs = -Infinity

  setSingleTapGate(gate: TaikoSingleTapGate | null): void {
    this.singleTapGate = gate
    this.lastGateTrackTimeMs = -Infinity
  }

  private constructor(stage: Container, initialWidth: number, initialHeight: number, optionalTextures: Map<string, Texture | null>, visibility: VisibilityConfig = NO_VISIBILITY) {
    this.stage = stage
    this.canvasWidth = initialWidth
    this.layout = computeTaikoLayout(initialWidth, initialHeight)
    this.optionalTextures = optionalTextures
    this.visibility = visibility
    this.legacyRoll = getSkinTextureScale('taiko-rollbody') !== undefined
    this.rollEndTexture = this.legacyRoll ? optionalTextures.get('taiko-roll-end') ?? null : null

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

    this.objectsLayer = new Container()
    this.objectsLayer.label = 'taiko-objects'
    this.stage.addChild(this.bar, this.hitTargetLine, this.drumBody, this.objectsLayer)
    const fl = visibility.flashlight
    if (fl) {
      this.flField = new FlashlightField(this.stage, flashlightShapeOf('taiko'), flashlightSmoothness('taiko'), initialWidth, initialHeight)
      this.flDriver = new FlashlightSizeDriver('taiko', fl)
    } else {
      this.flField = null
      this.flDriver = null
    }

    this.layoutStatic()
    this.removeVisibilityHook = installVisibilityHook(() => this.visibilitySnapshot())
  }

  static async create(stage: Container, initialWidth: number, initialHeight: number, options?: RendererOptions): Promise<TaikoPlayfieldRenderer> {
    await Promise.all([getSkinTexture('taiko-don'), getSkinTexture('taiko-kat'), getSkinTexture('taiko-rollbody'), getSkinTexture('taiko-swell')])
    // `taiko-roll-end`：导入皮肤的鼓卷尾盖（`LegacyDrumRoll.cs:54`），内置皮肤没有这张图——解析不到就是 `null`。
    const optionalNames = ['taiko-hit-overlay', 'taiko-big', 'taiko-big-overlay', 'taiko-roll-end']
    const optionalTextures = new Map<string, Texture | null>()
    await Promise.all(
      optionalNames.map(async (name) => {
        optionalTextures.set(name, await tryLoadOptionalTexture(name))
      }),
    )
    return new TaikoPlayfieldRenderer(stage, initialWidth, initialHeight, optionalTextures, options?.visibility)
  }

  resize(width: number, height: number): void {
    this.canvasWidth = width
    this.layout = computeTaikoLayout(width, height)
    this.layoutStatic()
    this.flField?.resize(width, height)
  }

  /** 降级通道（见文件头注释）：只有光标位置，按落在鼓面的内圈/外圈分类，永远只有 `'down'`。
   *  非 `'down'` 的 `kind` 恒返回 `null`（这条通道天生没有"松开"语义，见 `ModeRenderer.ts` 头注释）。 */
  /** 恒返回 `null`——见文件头注释"25b 号票收口"第 1 条：`attachInput()` 已经用真实键位覆盖鼠标
   *  输入（`TAIKO_DEFAULTS` 默认绑了 `mouseleft`/`mouseright`），这里如果还猜一次会造成同一次
   *  物理点击判两次。参数保留完整签名只是满足 `ModeRenderer` 接口形状，不使用。 */
  toModelInput(_canvasX: number, _canvasY: number, _timeMs: number, _kind: 'down' | 'move' | 'up'): null {
    return null
  }

  /**
   * 真实四键输入——由 `registry.ts` 的 `attachModeSpecificInput('taiko', ...)` 调用，随
   * `Gameplay.svelte` 的装配/重开/卸载生命周期 attach/detach（见文件头注释"25b 号票收口"）。
   * 键位读 `resolveRulesetBindings(TAIKO_SCOPE, overrides)`，覆盖值跟随
   * `SETTINGS_SCHEMA.rulesetKeyBindingOverrides` 的变化；一个动作可能绑多个物理键时的按下/松开
   * 语义见 `InputCapture.ts` `HeldActionTracker` 类头注释。返回的 handle 与
   * `InputCaptureHandle`/`CatchInputHandle`/`ManiaInputHandle` 同形状。
   */
  attachInput(target: HTMLElement, clock: AudioClock, ruleset: TaikoRuleset, onAction?: (actionId: string) => void): TaikoInputHandle {
    const tracker = new HeldActionTracker()
    let bindings = resolveRulesetBindings(TAIKO_SCOPE, getSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides))
    const unsubscribeOverrides = subscribeSetting(SETTINGS_SCHEMA.rulesetKeyBindingOverrides, (overrides) => {
      bindings = resolveRulesetBindings(TAIKO_SCOPE, overrides)
    })

    // 修复轮 3（核实方 F2）：`mouseButtonsEnabledInGameplay`——官方 `RulesetInputManager.Handle()`
    // （`osu.Game/Rulesets/UI/RulesetInputManager.cs:140-146`，逐行核对）对 `MouseDownEvent` 整个拦下、
    // 不下发，四 ruleset 共用同一基类。`InputCapture.ts`（osu! 模式）已经镜像了这一门，taiko 的默认
    // 键位含鼠标左右键（见上方 25c 号票注释）却完全没读这个设置——关掉开关后鼠标点击照样触发
    // "和弦"判定。这里镜像同一形状：设置关闭时鼠标来源的按键不进入 `pressableBits`，键盘路径
    // （`onKeyDown`/`onKeyUp`）不受影响。
    let mouseButtonsEnabled = getSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay)
    const unsubscribeMouseButtons = subscribeSetting(SETTINGS_SCHEMA.mouseButtonsEnabledInGameplay, (v) => {
      mouseButtonsEnabled = v
    })

    const dispatch = (action: string, type: 'press' | 'release', timeStampMs: number): void => {
      ruleset.applyInput({ type, action: action as TaikoAction, timeMs: correctedTrackTimeMs(timeStampMs, clock) })
    }

    const handlePress = (key: string | null, timeStampMs: number): void => {
      if (key === null || !this.inputEnabled) return
      const newlyActive = tracker.press(bindings, key)
      for (const action of newlyActive) {
        // 24b 号票：SG（taiko）——门挡在判定与视觉反馈之前，逐字对应官方 `InputInterceptor` 返回
        // `true` 即整次按下被吞掉（`TaikoModSingleTap.checkCorrectAction` 命中即拦，`OnPressed`
        // 不再往下传播）。拦下时不 `flashDrum`、不 `dispatch`、不喂 `onAction`——回放天然不会看到
        // 被拦的按键（`recordingPatch` 补在 `applyInput` 本身上，这里根本不调用它）。
        if (this.singleTapGate) {
          const correctedTimeMs = correctedTrackTimeMs(timeStampMs, clock)
          const gateAction = action as TaikoGateAction
          if (!this.singleTapGate.checkAction(gateAction, correctedTimeMs, nextUnjudgedIsStrongNonDrumRoll(ruleset.objectStates, correctedTimeMs, this.layout.timeRangeMs, this.entryRatio()))) {
            continue
          }
        }
        this.flashDrum(action as TaikoAction)
        dispatch(action, 'press', timeStampMs)
        onAction?.(action)
      }
    }

    const handleRelease = (key: string | null, timeStampMs: number): void => {
      if (key === null) return
      const released = tracker.release(bindings, key)
      for (const action of released) dispatch(action, 'release', timeStampMs)
    }

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.repeat) return
      handlePress(physicalKeyFromKeyboardEvent(e), e.timeStamp)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      handleRelease(physicalKeyFromKeyboardEvent(e), e.timeStamp)
    }

    // 25c 号票第 1 条：默认键位含鼠标左右键（`TAIKO_DEFAULTS`：`centreLeft`=[f,mouseleft]，
    // `rimLeft`=[d,mouseright]）——同时按住两者是"和弦"，浏览器不会为第二个键单独发
    // `pointerdown`/`pointerup`（`InputCapture.ts` 头注释同一条 W3C 出处），改用
    // `PointerButtonsTracker`（`InputCapture.ts` 导出，三处共用）对比 `buttons` 位掩码。
    const pointerButtons = new PointerButtonsTracker()
    const handleButtonsDiff = (diff: { pressed: string[]; released: string[] }, timeStampMs: number): void => {
      for (const key of diff.released) handleRelease(key, timeStampMs)
      for (const key of diff.pressed) handlePress(key, timeStampMs)
    }

    // 挂在 `target` 而不是 `window`，与 `InputCapture.ts` 的 `pointerdown` 同一约定（按下只认发生在
    // 画布内的点击）；松开挂 `window`，画布外松手也要闭合状态。
    // `e.buttons` 兜底 `e.button`——见 `inputEvents.ts` `buttonIndexToButtonsBit` 头注释：
    // 真实 `pointerdown` 的 `buttons` 不可能是 0，兜底只为兼容历史上"只填 `button`"的合成事件。
    const onPointerDown = (e: PointerEvent): void => {
      // `mouseButtonsEnabled` 为假时 `pressableBits` 恒 0——镜像官方"整个 MouseDownEvent 被拦，
      // 不是按动作过滤"（同 `InputCapture.ts` 同名设置的处理）。
      handleButtonsDiff(pointerButtons.update(e.buttons !== 0 ? e.buttons : buttonIndexToButtonsBit(e.button), mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
    }
    // target 内的 pointermove：本模式不需要光标位置，只用来发现"和弦"按下/松开。
    // 只放行这次事件本身变化的那一个按键的位（`buttonIndexToButtonsBit(e.button)`，`button`=-1 时为 0）
    // ——见 `InputCapture.ts` 的 `onPointerMove` 同一处注释：拖入 target 的那次 `pointermove` 不携带
    // 按键状态变化，不能认成按下；随后在 target 内按下另一个键时，也不能把 target 外按下的键顺带认下。
    const onPointerMove = (e: PointerEvent): void => {
      handleButtonsDiff(pointerButtons.update(e.buttons, mouseButtonsEnabled ? buttonIndexToButtonsBit(e.button) : 0), e.timeStamp)
    }
    const onPointerUp = (e: PointerEvent): void => {
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
    }
    // window 级别：画布外发生的"和弦"松开也要认（`pressableBits=0`，绝不据此认定新按下）。
    const onWindowPointerMove = (e: PointerEvent): void => {
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(e.buttons, 0).released }, e.timeStamp)
    }
    const onPointerCancel = (e: PointerEvent): void => {
      // 25c 号票第 4 条：cancel 等价于"全部按键已松开"，不读 e.buttons。
      handleButtonsDiff({ pressed: [], released: pointerButtons.update(0, 0).released }, e.timeStamp)
    }

    const forceReleaseAll = (timeStampMs: number): void => {
      const released = tracker.releaseAll()
      pointerButtons.reset()
      for (const action of released) dispatch(action, 'release', timeStampMs)
    }
    const onBlur = (): void => forceReleaseAll(performance.now())

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    target.addEventListener('pointerdown', onPointerDown, true)
    target.addEventListener('pointermove', onPointerMove, true)
    window.addEventListener('pointermove', onWindowPointerMove, true)
    window.addEventListener('pointerup', onPointerUp, true)
    window.addEventListener('pointercancel', onPointerCancel, true)
    window.addEventListener('blur', onBlur)

    return {
      releaseAll(): void {
        forceReleaseAll(performance.now())
      },
      detach(): void {
        window.removeEventListener('keydown', onKeyDown, true)
        window.removeEventListener('keyup', onKeyUp, true)
        target.removeEventListener('pointerdown', onPointerDown, true)
        target.removeEventListener('pointermove', onPointerMove, true)
        window.removeEventListener('pointermove', onWindowPointerMove, true)
        window.removeEventListener('pointerup', onPointerUp, true)
        window.removeEventListener('pointercancel', onPointerCancel, true)
        window.removeEventListener('blur', onBlur)
        unsubscribeOverrides()
        unsubscribeMouseButtons()
      },
    }
  }

  render(ruleset: ModeRuleset, trackTimeMs: number): void {
    const taiko = ruleset as TaikoRuleset

    // 24b 号票：SG 门每帧推进——`render()` 是本渲染器唯一每帧必经的入口，逐字对应官方
    // `TaikoModSingleTap.Update()` 每帧调用一次（`taikoSingleTapGate.ts` 头注释）。`isRewinding`
    // 用本地记的上一帧时刻推导，与 `Gameplay.svelte` 的 `lastTrackTimeMsForGate` 同一手法。
    if (this.singleTapGate) {
      this.singleTapGate.update(trackTimeMs, trackTimeMs < this.lastGateTrackTimeMs)
      this.lastGateTrackTimeMs = trackTimeMs
    }

    const objects = taiko.objectStates
    this.lastObjects = objects
    this.lastTrackTimeMs = trackTimeMs
    if (objects !== this.lastObjectsRef) {
      this.lastObjectsRef = objects
      const first = objects[0]
      this.baseScrollPxPerMs = first ? first.scrollPxPerMs : 1
    }

    // 滚动长度 = 轨道右缘 − 判定线：官方 `ScrollingHitObjectContainer.scrollLength` 是 HitObjectContainer 的 `DrawWidth`，
    // 容器左缘即判定线、右缘即 playfield 右缘（`ScrollingHitObjectContainer.cs:132`、`TaikoPlayfield.cs:134-141`）。
    const trackWidth = Math.max(1, this.currentCanvasWidth - this.layout.hitTargetX)
    const screenPxPerOsuPxMs = trackWidth / Math.max(1e-6, this.baseScrollPxPerMs * this.layout.timeRangeMs)
    // 18d（D225）：出场余量占轨道宽的比例，三种物件共用（官方保守包围盒 `Inflate(100)`，见 `taikoPreempt.ts` 头注释）。
    const entryRatio = this.entryRatio()

    const stillVisibleHits = this.stillVisibleHits
    const stillVisibleRolls = this.stillVisibleRolls
    const stillVisibleSwells = this.stillVisibleSwells
    stillVisibleHits.clear()
    stillVisibleRolls.clear()
    stillVisibleSwells.clear()

    for (const obj of objects) {
      if (obj.kind === 'hit') this.renderHit(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleHits)
      else if (obj.kind === 'drumroll') this.renderDrumRoll(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleRolls)
      else this.renderSwell(obj, trackTimeMs, screenPxPerOsuPxMs, entryRatio, stillVisibleSwells)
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
    this.updateFlashlight(taiko, trackTimeMs)
  }

  /** 22h-2：FL 层每帧一次。中心 = 判定目标中心（`TaikoModFlashlight.cs:67`），单位 = `barHeight/200`（官方 `TaikoPlayfield.BASE_HEIGHT`，
   *  报告 §2.2）。没有 FL 时整段不执行。 */
  private updateFlashlight(taiko: TaikoRuleset, trackTimeMs: number): void {
    const field = this.flField
    const driver = this.flDriver
    if (!field || !driver) return
    const isBreak = visibilityIsBreakTime(this.visibility.breaks, trackTimeMs, this.visibility.gameplayStartTimeMs, taiko.isComplete())
    const sizeUnits = driver.update(trackTimeMs, taiko.currentCombo, isBreak)
    const { barTop, barHeight, hitTargetX } = this.layout
    field.place(hitTargetX, barTop + barHeight / 2, (sizeUnits * barHeight) / TAIKO_PLAYFIELD_BASE_HEIGHT, 0)
  }

  dispose(): void {
    // 键盘监听现在挂在 `attachInput()` 返回的 handle 上，由 `registry.ts`/`Gameplay.svelte`
    // 自己 `detach()`（不再是本渲染器整局持有一份），这里不需要也不应该再摘除任何监听。

    for (const visual of this.hitAssigned.values()) this.releaseHit(visual)
    this.hitAssigned.clear()
    while (this.hitPool.length > 0) {
      const v = this.hitPool.pop()!
      v.container.destroy({ children: false })
      v.sprite.destroy()
      v.overlaySprite.destroy()
    }

    for (const visual of this.drumRollAssigned.values()) this.releaseDrumRoll(visual)
    this.drumRollAssigned.clear()
    while (this.drumRollPool.length > 0) {
      const v = this.drumRollPool.pop()!
      v.container.destroy({ children: false })
      v.capsule.destroy()
      v.legacyBody.destroy()
      v.legacyTail.destroy()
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

    // 22h-2：钩子成对卸载；FL 层先销毁；物件层此时已空（上面逐个销毁的子节点销毁时已从它摘下）。
    this.removeVisibilityHook()
    this.flField?.dispose()
    this.objectsLayer.destroy({ children: false })
  }

  /** 22h-2 测试钩子 `window.__owVisibility()` 的读数（见 `visibilityHook.ts`）：真实 Pixi 状态，调用时才分配。
   *  taiko 额外报 `hitTargetX`、`trackRightEdgePx` 与 `barRightEdgePx`：`trackRightEdgePx` 是渲染器用来摆放音符的轨道右缘（D207 的 spec 用它判「出现在进场边缘」），
   *  `barRightEdgePx` 是轨道条图形**实际画出**的右缘（18c / D219：读真实 Pixi 图形的局部包围盒，不是 `canvasWidth` 字段的副本）。 */
  private visibilitySnapshot(): VisibilitySnapshot & { readonly hitTargetX: number; readonly trackRightEdgePx: number; readonly barRightEdgePx: number } {
    const objects: VisibilityObjectReading[] = []
    for (const [index, v] of this.hitAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'hit', index, time: o.time, alpha: v.sprite.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y })
    }
    for (const [index, v] of this.drumRollAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'drumroll', index, time: o.time, alpha: v.container.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y, drumRoll: this.drumRollReading(v) })
    }
    for (const [index, v] of this.swellAssigned) {
      const o = this.lastObjects[index]
      if (!o) continue
      objects.push({ kind: 'swell', index, time: o.time, alpha: v.container.alpha, visible: v.container.visible, x: v.container.position.x, y: v.container.position.y })
    }
    return {
      mode: 'taiko',
      trackTimeMs: this.lastTrackTimeMs,
      hidden: this.visibility.hidden,
      objects,
      flashlight: this.flField && this.flDriver ? { ...this.flField.snapshot(), targetSizeUnits: this.flDriver.target } : null,
      cover: null,
      hitTargetX: this.layout.hitTargetX,
      trackRightEdgePx: this.currentCanvasWidth,
      barRightEdgePx: this.bar.getLocalBounds().maxX,
    }
  }

  /** 18d 钩子读数：鼓卷主体与尾盖的真实 Pixi 世界包围盒、胶囊两端半圆的屏上半径（九宫格左右切片宽 × 缩放），不是公式副本。 */
  private drumRollReading(v: DrumRollVisual): DrumRollReading {
    const rect = (sprite: Sprite | NineSliceSprite): DrumRollPixelRect => {
      const b = sprite.getBounds()
      return { left: b.minX, right: b.maxX, top: b.minY, bottom: b.maxY }
    }
    if (this.legacyRoll) {
      return { style: 'legacy', body: rect(v.legacyBody), capRadiusLeft: null, capRadiusRight: null, tail: v.legacyTail.visible ? rect(v.legacyTail) : null }
    }
    const k = Math.abs(v.capsule.scale.x)
    return { style: 'capsule', body: rect(v.capsule), capRadiusLeft: v.capsule.leftWidth * k, capRadiusRight: v.capsule.rightWidth * k, tail: null }
  }

  /** 18d：出场余量 / 轨道宽。余量是 `barHeight / 2` 像素（官方 100 局部单位），轨道宽 = 画布宽 − 判定线 x（与 `render()` 摆放物件的同一个轨道宽）。 */
  private entryRatio(): number {
    const trackWidth = Math.max(1, this.currentCanvasWidth - this.layout.hitTargetX)
    return taikoEntryMarginPx(this.layout.barHeight) / trackWidth
  }

  /** 物件第一次在场的谱面时刻（官方 `LifetimeStart` 的显示起点）。**不是** HD 淡出起点——后者仍是 `time − taikoObjectPreemptMs(…)`。 */
  private appearAtMs(obj: { readonly time: number; readonly scrollPxPerMs: number }, entryRatio: number): number {
    return obj.time - taikoObjectAppearLeadMs(this.layout.timeRangeMs, this.baseScrollPxPerMs, obj.scrollPxPerMs, entryRatio)
  }

  private get currentCanvasWidth(): number {
    // 轨道右缘 = 画布右缘：宽度由构造与 `resize()` 存进 `canvasWidth` 字段，`layout.ts` 的 `TaikoLayout` 不带宽度。
    // 官方对应：`TaikoPlayfieldAdjustmentContainer.cs:58-59` 缩放之后 `Width = 1 / Scale.X`，playfield 在父级空间里正好是满宽，
    // 物件在 `time − current = timeRange` 处恰好落在满宽的右缘（`OverlappingScrollAlgorithm.cs:36-37`）。
    return this.canvasWidth
  }

  private layoutStatic(): void {
    const { barTop, barHeight, drumWidth, hitTargetX } = this.layout
    const width = this.canvasWidth

    this.bar.clear()
    this.bar.rect(0, barTop, Math.max(width, 1), barHeight).fill({ color: 0x14141c, alpha: 0.92 })

    // 判定线只有一个来源：`layout.hitTargetX`（物件摆放、闪光灯洞心、钩子读的都是它）。
    this.hitTargetLine.clear()
    this.hitTargetLine.rect(hitTargetX - 2, barTop, 4, barHeight).fill({ color: 0xffffff, alpha: 0.6 })

    this.drumBody.position.set(drumWidth / 2, barTop + barHeight / 2)
    this.drumRim.width = this.drumRim.height = drumWidth
    this.drumCentre.width = this.drumCentre.height = drumWidth * 0.62
  }

  // --- 音符 ---

  private renderHit(obj: TaikoHitState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    // D207：时长按该物件自己的滚动速度算（`taikoPreempt.ts`），不再一律 `timeRangeMs`。
    // 18d（D225）：`preempt`（HD 的淡出起点 `S − preempt`，下面 `taikoHdAlphaForObject` 用）与 `appearAt`（第一次在场，含官方 100 单位出场余量）是两个量。
    const preempt = taikoObjectPreemptMs(this.layout.timeRangeMs, this.baseScrollPxPerMs, obj.scrollPxPerMs)
    const appearAt = this.appearAtMs(obj, entryRatio)
    const disappearAt = obj.time + HIT_FADE_MS + 100
    if (trackTimeMs < appearAt || trackTimeMs > disappearAt) return
    visible.add(obj.index)

    let visual = this.hitAssigned.get(obj.index)
    if (!visual) {
      visual = this.acquireHit()
      this.hitAssigned.set(obj.index, visual)
    }

    // 39d 修复轮 2：大鼓（strong note）优先用 'taiko-big'/'taiko-big-overlay'，可选贴图缺失时
    // 回落普通尺寸的 'taiko-don'/'taiko-kat'/'taiko-hit-overlay'（`LegacyCirclePiece.cs:53-64`
    // "fallback to regular size if big version doesn't exist"）。
    const normalBaseName = obj.hitType === 'centre' ? 'taiko-don' : 'taiko-kat'
    const bigBaseTexture = obj.isStrong ? this.optionalTextures.get('taiko-big') ?? null : null
    const baseElementName = bigBaseTexture ? 'taiko-big' : normalBaseName
    const baseTexture = bigBaseTexture ?? getSkinTextureSync(normalBaseName)
    visual.sprite.texture = baseTexture
    visual.sprite.tint = obj.hitType === 'centre' ? DON_TINT : KAT_TINT

    const overlayElementName = obj.isStrong ? 'taiko-big-overlay' : 'taiko-hit-overlay'
    let overlayTexture = this.optionalTextures.get(overlayElementName) ?? null
    // 大鼓的 overlay 也缺失时，跟底色同一条回落链：退到普通尺寸的 overlay。
    if (obj.isStrong && !overlayTexture) overlayTexture = this.optionalTextures.get('taiko-hit-overlay') ?? null
    const overlayElementNameForScale = obj.isStrong && this.optionalTextures.get('taiko-big-overlay') ? 'taiko-big-overlay' : 'taiko-hit-overlay'

    const x = this.layout.hitTargetX + (obj.time - trackTimeMs) * obj.scrollPxPerMs * screenPxPerOsuPxMs
    const diameter = this.layout.barHeight * (obj.isStrong ? 0.5 * STRONG_SCALE : 0.5)
    // 39d 修复轮 3：官方 `c.Scale = DrawHeight/128` 是同一个缩放系数统一乘到每一层，但缩放前的
    // 基准尺寸是这一层贴图自己的宽/高（可以不相等），不是强制正方形（`LegacyCirclePiece.cs`
    // `Update()`，见 `.tmp/39d-verify-r1.md` 第四节第 1 条）。
    const scaleFactor = diameter / CIRCLE_PIECE_BASE
    const drumScale = getSkinTextureScale(baseElementName)
    const drumBaseWidth = drumScale === undefined ? diameter : (baseTexture.width / drumScale) * scaleFactor
    const drumBaseHeight = drumScale === undefined ? diameter : (baseTexture.height / drumScale) * scaleFactor

    let overlayWidth = drumBaseWidth
    let overlayHeight = drumBaseHeight
    if (overlayTexture) {
      const overlayScale = getSkinTextureScale(overlayElementNameForScale)
      overlayWidth = overlayScale === undefined ? drumBaseWidth : (overlayTexture.width / overlayScale) * scaleFactor
      overlayHeight = overlayScale === undefined ? drumBaseHeight : (overlayTexture.height / overlayScale) * scaleFactor
      visual.overlaySprite.texture = overlayTexture
      visual.overlaySprite.visible = true
    } else {
      visual.overlaySprite.visible = false
    }

    visual.container.position.set(x, this.layout.barTop + this.layout.barHeight / 2)

    // 22h-2：HD 只改物件 alpha（`TaikoModHidden.cs:49-57`）；第一个物件在增强可见下永不淡出（`:40-43`）。命中飘字在本函数末尾，
    // 不因 alpha 为 0 提前返回。非 HD 恒 1。
    const hdAlpha = this.visibility.hidden ? taikoHdAlphaForObject(trackTimeMs, obj.time, preempt, this.visibility.increaseFirstObjectVisibility && obj.index === 0) : 1

    if (!obj.judged) {
      visual.sprite.alpha = hdAlpha
      visual.sprite.width = drumBaseWidth
      visual.sprite.height = drumBaseHeight
      visual.overlaySprite.alpha = hdAlpha
      visual.overlaySprite.width = overlayWidth
      visual.overlaySprite.height = overlayHeight
    } else {
      const fadeMs = this.hitAnimations ? HIT_FADE_MS : obj.result === HitResult.Miss ? MISS_FADE_MS_ANIM_OFF : HIT_FADE_MS * 0.4
      const progress = clamp01((trackTimeMs - obj.time) / fadeMs)
      visual.sprite.alpha = (1 - progress) * hdAlpha
      visual.overlaySprite.alpha = (1 - progress) * hdAlpha
      const bounce = this.hitAnimations && obj.result !== HitResult.Miss ? 1 + 0.25 * Math.sin(progress * Math.PI) : 1
      visual.sprite.width = drumBaseWidth * bounce
      visual.sprite.height = drumBaseHeight * bounce
      visual.overlaySprite.width = overlayWidth * bounce
      visual.overlaySprite.height = overlayHeight * bounce
      if (this.hitAnimations && obj.result !== HitResult.Miss) {
        visual.container.position.y = this.layout.barTop + this.layout.barHeight / 2 - 24 * Math.sin(progress * Math.PI)
      }
    }

    this.maybeSpawnFloatingText(`hit:${obj.index}`, obj.judged, obj.result, x, this.layout.barTop - 8, trackTimeMs, obj.time)
  }

  private renderDrumRoll(obj: TaikoDrumRollState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    const appearAt = this.appearAtMs(obj, entryRatio)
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
    const shape = computeDrumRollShape(startX, endX, height)
    // 18d（D224）：容器原点 = 头部圆心 = (物件时刻的 x, 轨道中线)——与同一时刻的打击音符同一中线。竖直居中只由精灵锚点 `0.5` 出，
    // 不再额外 `− height/2`（旧写法扣了两次，鼓卷比音符高半个 height）。
    visual.container.position.set(shape.headX, this.layout.barTop + this.layout.barHeight / 2)

    if (this.legacyRoll) {
      // 导入皮肤（`LegacyDrumRoll.cs:57-61`）：`taiko-roll-middle` 拉满 `[头心, 尾心]`，不额外加半径（官方 `Content.X = H/2` 抵掉了原点偏移）。
      visual.legacyBody.width = shape.length
      visual.legacyBody.height = height
      const tail = visual.legacyTail
      const endTexture = this.rollEndTexture
      if (endTexture) {
        // `LegacyDrumRoll.cs:49-56`：`CentreRight` 锚点 + `CentreLeft` 原点 + `FillMode.Fit`——左缘在结束时刻、保持贴图长宽比、不超过 `L × H` 的父盒。
        const size = computeLegacyRollTailSize(shape.length, height, endTexture.width / endTexture.height)
        tail.visible = true
        tail.position.x = shape.length
        tail.width = size.width
        tail.height = size.height
      } else {
        tail.visible = false
      }
    } else {
      // 内置胶囊：九宫格精灵整体等比放大到屏上高度 `height`（缩放 `k = height / 贴图高`），两端各 `贴图高 / 2` 的半圆因此在屏上恰为半高；
      // 中段在局部坐标里补足长度，使屏上总宽 = `length + height`。局部高度恒为贴图高，端头不随长度变形。
      const capsule = visual.capsule
      const k = height / Math.max(1, capsule.texture.height)
      capsule.scale.set(k)
      capsule.position.x = -shape.radius
      capsule.width = shape.capsuleWidth / Math.max(1e-6, k)
    }

    const hitCount = obj.ticks.filter((t) => t.judged && t.result !== HitResult.IgnoreMiss).length
    const ratio = obj.ticks.length > 0 ? hitCount / obj.ticks.length : 0
    // 故事 5：命中速度是否跟得上节奏，在暗色/亮色之间过渡——用已命中比例近似"当前打得够不够快"。
    visual.container.alpha = obj.containerJudged ? Math.max(0, 1 - clamp01((trackTimeMs - obj.endTime) / 200)) : 0.45 + 0.55 * ratio
  }

  private renderSwell(obj: TaikoSwellState, trackTimeMs: number, screenPxPerOsuPxMs: number, entryRatio: number, visible: Set<number>): void {
    const appearAt = this.appearAtMs(obj, entryRatio)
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
    const overlaySprite = new Sprite(getSkinTextureSync('taiko-don')) // 占位纹理，renderHit 里按需替换/隐藏
    sprite.anchor.set(0.5)
    overlaySprite.anchor.set(0.5)
    overlaySprite.visible = false
    container.addChild(sprite, overlaySprite) // overlay 加在后面，画在底色之上
    this.objectsLayer.addChild(container)
    return { container, sprite, overlaySprite }
  }

  private releaseHit(visual: HitVisual): void {
    visual.container.visible = false
    visual.container.position.y = 0
    visual.sprite.alpha = 1
    visual.overlaySprite.visible = false
    visual.overlaySprite.alpha = 1
    this.hitPool.push(visual)
  }

  private acquireDrumRoll(): DrumRollVisual {
    const pooled = this.drumRollPool.pop()
    if (pooled) {
      pooled.container.visible = true
      return pooled
    }
    const container = new Container()
    const texture = getSkinTextureSync('taiko-rollbody')
    const tint = 0xffb84d
    // 九宫格：只切左右（`topHeight = bottomHeight = 0`），两端各留 `贴图高 / 2` = 半圆的宽；贴图是满幅胶囊（`taikoRollBody`），
    // 所以切片边界恰好落在半圆与中段的交界。锚点 `(0, 0.5)`：x 从胶囊左缘起、y 以轨道中线居中。
    const capsule = new NineSliceSprite({ texture, leftWidth: texture.height / 2, rightWidth: texture.height / 2, topHeight: 0, bottomHeight: 0, width: texture.width, height: texture.height })
    capsule.anchor.set(0, 0.5)
    capsule.tint = tint
    capsule.visible = !this.legacyRoll
    const legacyBody = new Sprite(texture)
    legacyBody.anchor.set(0, 0.5)
    legacyBody.tint = tint
    legacyBody.visible = this.legacyRoll
    const legacyTail = new Sprite(this.rollEndTexture ?? texture)
    legacyTail.anchor.set(0, 0.5)
    legacyTail.tint = tint
    legacyTail.visible = this.legacyRoll && this.rollEndTexture !== null
    container.addChild(capsule, legacyBody, legacyTail)
    this.objectsLayer.addChild(container)
    return { container, capsule, legacyBody, legacyTail }
  }

  private releaseDrumRoll(visual: DrumRollVisual): void {
    visual.container.visible = false
    visual.container.alpha = 1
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
    this.objectsLayer.addChild(container)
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
    this.objectsLayer.addChild(text)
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

// 17c 段 B：osu 光标层（Argon，Q38）：游玩区边框、光标精灵、拖尾、涟漪四块。数学全在段 A 的纯模块（`cursorVisuals.ts`、`cursorTrailModel.ts`、`inputResampler.ts`），这里只做「时刻 → Pixi 节点属性」的映射。
//
// 层次（`pinned-b11b274d`）：边框是游玩区的第一个子节点，在所有物件之下（`OsuPlayfield.cs:62-65`）；光标容器在物件之上（`Playfield.cs:146` 的 `AddInternal(Cursor)`），
// 里面从下到上是拖尾、涟漪、光标（`OsuCursorContainer.cs:38-47`；光标由 `CursorContainer.cs:36-38` 的 `Add` 追加，在前两者之上）；整块的透明度是 `fadeContainer`（`:129-139`）。
// 渲染器把 `border` 放在舞台最底、`root` 放在判定层与 FL 之间。
//
// 三个时钟，各取官方对应的那个：
//   - 游玩时间 `trackTimeMs`：按下放大 / 收回（光标在帧稳定容器里，`GameplayCursorContainer.cs:11-14` 的注释）与涟漪（同在光标容器里）。按下 / 松开的时刻取输入事件自己的 `timeMs`，
//     所以回放里的动画与录下来的时刻对得上，seek 后也是游玩时间的函数；
//   - 墙钟（`clock`）：拖尾的片龄（`CursorTrail.cs:86` 自己建了 `FramedClock`）、拖尾开关的 200 ms 淡入淡出、叠层盖住 / 移开的淡出缩放（暂停时游玩时间不走，动画仍要播）、
//     边框的样式过渡（`PlayfieldBorder.cs:81` 的 `ApplyGameWideClock`）；
//   - 位置源：`OsuRuleset.cursorPositionInto(trackTimeMs)`，与 FL、AP、回放同一份（`CursorTrack`）。拖尾每帧加一个点（官方每个鼠标事件加一个；采样稀一些，片之间仍沿线段按间距插，见 `cursorTrailModel.ts`）。
//
// 池化（`OsuPlayfieldRenderer.ts` 头注释的不变量）：所有节点经渲染器的计数工厂在构造时建好；涟漪预建 20（官方 `DrawablePool(20)`，`CursorRippleVisualiser.cs:24`，可增长），
// 拖尾精灵预建 256、按需增长，上限是官方缓冲 2048（`CursorTrail.cs:30`）。逐帧路径不新建对象：位置读进复用对象，拖尾遍历用预先绑好的回调，
// 过渡期间（按下后 400 ms、叠层切换 450 ms、边框切样式 500 ms、涟漪 700 ms）段 A 的函数各返回一个小对象，只在这些短窗口里发生，稳态没有。
//
// 素材：全部自绘的 SVG（`src/skin/svg/cursorTextures.ts`），色值取设计令牌（外环 `--accent`、光晕 `--accent-text`），不用官方的粉红（裁定 C）。

import { Container, Sprite, Texture } from 'pixi.js'
import type { PlayfieldTransform } from '../../engine/PlayfieldTransform.ts'
import { cssColourToPixi } from '../../design/cssColour.ts'
import {
  CURSOR_DOT_SIZE_OSU,
  CURSOR_GLOW_SIZE_OSU,
  CURSOR_RING_SIZE_OSU,
  CURSOR_TRAIL_DISPLAY_WIDTH,
} from '../../skin/svg/cursorTextures.ts'
import type { RulesetInputEvent } from '../types.ts'
import type { OsuRuleset } from './OsuRuleset.ts'
import type { OsuNodeFactory } from './osuFeedbackStats.ts'
import { NO_LEGACY_CURSOR_SKIN, type LegacyCursorSkins } from './osuLegacyCursor.ts'
import { getSkinTextureSync } from './skinTextureBridge.ts'
import { CURSOR_TRAIL_CAPACITY, CursorTrailModel } from './cursorTrailModel.ts'
import {
  CURSOR_PARTICLES_BREAK_PER_SECOND,
  CURSOR_PARTICLES_KIAI_PER_SECOND,
  CursorParticleSpewer,
  LEGACY_PARTICLE_SCALE_ADJUST,
  cursorParticleDirection,
  type CursorParticleFrame,
  type CursorParticlePose,
} from './osuCursorParticles.ts'
import {
  cursorBlockedFlashTintAt,
  cursorContractScaleAt,
  cursorExpandScaleAt,
  cursorPopInAt,
  cursorPopOutAt,
  cursorRippleAt,
  cursorScaleFor,
  LEGACY_DISJOINT_TRAIL_INTERVAL_MS,
  LEGACY_TRAIL_SCALE_ADJUST,
  legacyCursorContractScaleAt,
  legacyCursorExpandScaleAt,
  legacyCursorRippleAt,
  legacyCursorRotationAt,
  legacyTrailIntervalMultiplier,
  legacyTrailLifetimeMs,
  legacyTrailPartAlpha,
  playfieldBorderGeometry,
  playfieldBorderTransitionAt,
  TRAIL_PART_LIFETIME_MS,
  trailPartAlpha,
  type PlayfieldBorderGeometry,
  type PlayfieldBorderStyle,
} from './cursorVisuals.ts'

/** 光标层用到的纹理名（`catalogue.ts`），`OsuPlayfieldRenderer.create()` 里预加载。 */
export const CURSOR_TEXTURE_NAMES: readonly string[] = [
  'argon-cursor-ring',
  'argon-cursor-innerring',
  'argon-cursor-dot',
  'argon-cursor-glow',
  'argon-cursor-ripple',
  'argon-cursor-trail',
]

/** 光标层每帧读的设置（渲染器从设置单例读来传进来，层本身不认识设置存储；渲染器复用同一个对象每帧改写，逐帧不分配）。 */
export interface OsuCursorSettings {
  trail: boolean
  ripple: boolean
  borderStyle: PlayfieldBorderStyle
  /** `GameplayCursorSize`。 */
  cursorSize: number
  /** `AutoCursorSize`。 */
  autoCursorSize: boolean
  /** 48r：这一帧是不是 break 时间（官方 `Player.IsBreakTime`，`BreakTracker.cs:54-68`；本仓 `isBreakTimeFor`）：旧版光标粒子的 break 路的激活条件。缺省 false。 */
  breakTime?: boolean
  /** 48r：这一帧 kiai 路粒子该不该激活（`cursorParticleKiaiActive`）。缺省 false。 */
  kiaiTracking?: boolean
}

export interface OsuCursorColours {
  /** 外环（乘在无彩色的渐变上）。 */
  readonly ring: number
  /** 光晕。 */
  readonly glow: number
}

export interface OsuCursorLayerOptions {
  /** 墙钟（毫秒）。缺省 `performance.now()`；节点单测注入。 */
  readonly clock?: () => number
  /** 颜色读法；缺省读设计令牌。构造时调一次。 */
  readonly readColours?: () => OsuCursorColours
  /** 39g：导入皮肤的旧版光标 / 拖尾部件与 `CursorExpand`；缺省没有（画内置光标与拖尾，按下放大）。渲染器按皮肤链装好传进来。 */
  readonly legacy?: LegacyCursorSkins
  /** 48r：光标粒子的随机源（缺省 `Math.random`）；节点单测注入。 */
  readonly particleRng?: () => number
}

const WHITE = 0xffffff

/** 默认的颜色读法：外环 `--accent`、光晕 `--accent-text`（官方是写死的 FC618F 与 (171, 255, 255)，SPEC §0 色值原创，所以取本站令牌）。没有 DOM 或读不出来回落到白。 */
export function readCursorColoursFromTokens(): OsuCursorColours {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return { ring: WHITE, glow: WHITE }
  const style = getComputedStyle(document.documentElement)
  const read = (token: string): number => cssColourToPixi(style.getPropertyValue(token)) ?? WHITE
  return { ring: read('--accent'), glow: read('--accent-text') }
}

/** 拖尾自己的缩放（`ArgonCursorTrail.cs:22` 的 `0.8 / ScaleAdjust`，本仓的图没有 @2x，ScaleAdjust = 1）。位置与间距在拖尾的局部坐标里算（`CursorTrail.cs:181`），局部 = osu 像素 / 0.8。 */
const TRAIL_DRAW_SCALE = 0.8
/** 拖尾开关的淡入淡出（`OsuCursorContainer.cs:60`：`FadeTo(…, 200)`，默认线性）。 */
const TRAIL_FADE_MS = 200
/** 叠层切换的两段动画里较长的那段（`OsuCursorContainer.cs:129-139`：450）；过了它就停在终值，不再调段 A 的函数。 */
const POP_MAX_MS = 450
/** 边框样式过渡的时长（`PlayfieldBorder.cs:24`）。 */
const BORDER_FADE_MS = 500
/** 涟漪池的初始数量（`CursorRippleVisualiser.cs:24`）。 */
const RIPPLE_POOL_INITIAL = 20
/** 拖尾精灵的初始数量；活着的片更多时再长，上限是 `CURSOR_TRAIL_CAPACITY`。 */
const TRAIL_SPRITES_INITIAL = 256
/** 游玩时间一帧里前进超过它，当作 seek（正常一帧最多几十毫秒，倍速与追帧也到不了）。 */
const SEEK_JUMP_MS = 1000
/** 边框线宽（`PlayfieldBorder.cs:27` `corner_thickness`，osu 像素）。 */
const BORDER_THICKNESS_OSU = 2
/** 涟漪的寿命（`CursorRippleVisualiser.cs:85`、`:88`），按下早于它的事件（追帧）不再出涟漪。 */
const RIPPLE_LIFETIME_MS = 700

const PENDING_PRESS = 1
const PENDING_RELEASE = 2
const PENDING_RELEASE_ALL = 3
/** 被 Single Tap / Alternate 拦下的那一下（`blocked` 的按下同时还排一个 `PENDING_PRESS`）。 */
const PENDING_BLOCKED = 4

/** 待处理事件带的动作：`OsuTrackedAction` 的 `primary`（官方 LeftButton）、`secondary`（RightButton）；没有指明为 0。 */
const ACTION_NONE = 0
const ACTION_PRIMARY = 1
const ACTION_SECONDARY = 2

/** 钩子 `window.__owOsuCursorLayer()` 读到的：这一帧真正写进 Pixi 节点的值（画布像素）。调用时才分配，逐帧路径不碰。 */
export interface OsuCursorReading {
  readonly trackTimeMs: number
  /** 1 个 osu 像素的画布像素数。 */
  readonly canvasScale: number
  readonly cursor: {
    /** 有位置样本才画。 */
    readonly visible: boolean
    readonly x: number
    readonly y: number
    /** 外环这一帧的屏上直径：28 × 光标尺寸 × 按下放大 × 叠层缩放 × 画布缩放。 */
    readonly ringWidthPx: number
    readonly innerRingWidthPx: number
    readonly dotWidthPx: number
    readonly glowWidthPx: number
    /** 光标、拖尾、涟漪这一整块的透明度（叠层盖住时淡出）。 */
    readonly alpha: number
    /** 光标容器自己的透明度：回放分析的「隐藏游玩光标」把它设成 0（25d）。 */
    readonly rootAlpha: number
    /** 光标容器的着色（0xRRGGBB）：Single Tap / Alternate 拦下按键后的闪红，平时 0xffffff（51 R3 / P1-43）。 */
    readonly flashTint: number
    /** 用户尺寸 × mod × 自动尺寸，不含按下放大与叠层缩放（官方 `CursorScale`）。 */
    readonly cursorScale: number
    readonly expandScale: number
    readonly popScale: number
    /** 39g：导入皮肤的旧版光标（两张精灵）这一帧的读数；画内置光标时为 null（此时上面的外环 / 内环 / 光晕 / 中心点是画出来的）。 */
    readonly legacy: {
      /** `cursor` 图的屏上宽（含按下放大）与 `cursormiddle` 图的屏上宽（没有为 0），画布像素。 */
      readonly widthPx: number
      readonly middleWidthPx: number
      /** `cursor` 图的转角（弧度，顺时针为正）。 */
      readonly rotationRad: number
      /** 两张图的原点：0.5 中心，0 左上角（`CursorCentre`）。 */
      readonly anchor: number
    } | null
  }
  readonly trail: {
    /** 拖尾开关淡入淡出的当前值。 */
    readonly alpha: number
    /** `rotationRad` / `anchor`：片的转角（弧度）与原点（0.5 中心，0 左上角），39g 旧版拖尾用。 */
    readonly parts: ReadonlyArray<{
      readonly x: number
      readonly y: number
      readonly widthPx: number
      readonly heightPx: number
      readonly alpha: number
      readonly ageMs: number
      readonly rotationRad: number
      readonly anchor: number
    }>
  }
  readonly ripples: ReadonlyArray<{
    readonly x: number
    readonly y: number
    readonly widthPx: number
    /** 48r：皮肤的 `cursor-ripple` 不是正方形时与宽不同；内置环等于宽。 */
    readonly heightPx: number
    readonly alpha: number
    readonly elapsedMs: number
    /** 48r：涟漪精灵的纹理来自哪里（`skin` = 皮肤的 `cursor-ripple`，`builtin` = 内置的环）。 */
    readonly source: 'skin' | 'builtin'
    /** 48r：精灵实际挂着的纹理的原生像素宽（皮肤图是它自己的宽，内置环是内置纹理的）。 */
    readonly textureWidthPx: number
  }>
  /** 48r：旧版光标粒子（`star2`）。皮肤没有这张图时 `nodeCount` 为 0、其余为空。 */
  readonly particles: {
    /** 粒子层里的节点数（预建的精灵：break 路 20 + kiai 路 60）。 */
    readonly nodeCount: number
    /** 这一帧两路的激活状态（官方两个 spewer 的 `Active`）。 */
    readonly breakActive: boolean
    readonly kiaiActive: boolean
    /** 粒子的着色（`StarBreakAdditive`，0xRRGGBB）。 */
    readonly tint: number
    /** 这一帧显示着的粒子（精灵节点上的值，画布像素）。 */
    readonly parts: ReadonlyArray<{
      readonly spewer: 'break' | 'kiai'
      readonly x: number
      readonly y: number
      readonly widthPx: number
      readonly heightPx: number
      readonly alpha: number
      /** Pixi 的转角（顺时针为正）。 */
      readonly rotationRad: number
      readonly blend: string
      readonly textureWidthPx: number
    }>
  }
  readonly border: {
    readonly style: PlayfieldBorderStyle
    readonly alpha: number
    readonly visible: boolean
    /** 当前的臂长比例（0、0.05 或 0.5，过渡中间有值）。 */
    readonly armRatio: number
    /** 八条线（横：左上、右上、左下、右下；竖：同序），画布像素。 */
    readonly lines: ReadonlyArray<{ readonly x: number; readonly y: number; readonly width: number; readonly height: number }>
  }
}

type HookWindow = { __owOsuCursorLayer?: () => OsuCursorReading }

/** 装钩子，返回成对的卸载函数。非浏览器环境（node 单测无 window）什么也不做。 */
export function installOsuCursorHook(read: () => OsuCursorReading): () => void {
  if (typeof window === 'undefined') return () => undefined
  const w = window as unknown as HookWindow
  w.__owOsuCursorLayer = read
  return () => {
    if (w.__owOsuCursorLayer === read) delete w.__owOsuCursorLayer
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export class OsuCursorLayer {
  /** 游玩区边框（舞台最底）。 */
  readonly border: Container
  /** 光标容器（物件之上、FL 之下）。 */
  readonly root: Container

  private readonly nodes: OsuNodeFactory
  private readonly clock: () => number

  private readonly fade: Container
  private readonly trailLayer: Container
  private readonly rippleLayer: Container
  private readonly cursorRoot: Container
  private readonly expandTarget: Container
  private readonly ring: Sprite
  private readonly innerRing: Sprite
  private readonly glow: Sprite
  private readonly dot: Sprite
  private readonly lines: Sprite[] = []
  private readonly removeHook: () => void

  // ---- 39g：导入皮肤的旧版光标（`LegacyCursor.cs`）。没有 `cursor` 图时 `legacy.cursor` 为 null，下面三个也是 null，画上面的内置光标 ----
  private readonly legacy: LegacyCursorSkins
  /** 官方 `ExpandTarget`：放大与旋转都作用在它上面（里面只有 `cursor` 图）；`cursormiddle` 图是它的兄弟，不放大不旋转。 */
  private readonly legacyTarget: Container | null = null
  private readonly legacyImage: Sprite | null = null
  private readonly legacyMiddle: Sprite | null = null
  /** `Spin` 从第一帧起算（官方在 `LoadComplete` 里启动，`LegacyCursor.cs:54-58`）。 */
  private spinStartMs: number | null = null
  private legacyRotation = 0

  // ---- 位置与尺寸 ----
  private readonly pos = { x: 0, y: 0 }
  private readonly eventPos = { x: 0, y: 0 }
  // ---- 128：恢复门期间的实时位置（官方 `OsuResumeOverlay.cs:82-83`：门里另起一个 `OsuCursorContainer` 跟着指针）----
  /** 门里给的指针位置（画布像素）；`liveActive` 为真时光标画在这里，不读游玩时间上的样本。 */
  private liveX = 0
  private liveY = 0
  private liveActive = false
  /** 门已放行、等 ruleset 收到下一个真实样本再把光标交还给它（暂停期间样本不更新，直接交还会弹回暂停前的位置）。 */
  private liveReleasing = false
  /** 放行那一刻 ruleset 样本位置的快照，下一帧取（`liveReleaseSnapshotPending`）；之后样本与它不同就算收到了新样本。 */
  private liveReleaseSnapshotPending = false
  private liveSnapshotHas = false
  private liveSnapshotX = 0
  private liveSnapshotY = 0
  private readonly samplePos = { x: 0, y: 0 }
  private hasPos = false
  private cursorScale = 1
  private expandScale = 1
  private lastTrackMs: number | null = null
  private lastCanvasScale = 1

  // ---- 按下放大（`SkinnableCursor.cs:14-23`、`OsuCursorContainer.cs:98-125`）----
  private downCount = 0
  /** 0 没放大过（1）；1 放大中 / 已放大；2 收回中。 */
  private expandPhase: 0 | 1 | 2 = 0
  private phaseStartMs = 0
  private contractFromScale = 1

  // ---- 输入拦截的闪红（`InputBlockingMod.cs:27`、`:98`）：最近一次被拦下的游玩时间，-∞ = 没有（同按下放大，走游玩时间）----
  private flashStartMs = Number.NEGATIVE_INFINITY

  // ---- 待处理的按下 / 松开（`onRulesetInput` 里记，`update` 里按时间顺序消化）----
  private readonly pendingKind: number[] = []
  private readonly pendingMs: number[] = []
  private readonly pendingAction: number[] = []

  // ---- 48r：旧版光标粒子（`LegacyCursorParticles.cs`）。皮肤没有 `star2` 时下面全是 null / 空，光标层不建粒子节点 ----
  private readonly particleLayer: Container | null = null
  private readonly breakParticles: CursorParticleSpewer | null = null
  private readonly kiaiParticles: CursorParticleSpewer | null = null
  /** 前 `breakParticles.capacity` 个属于 break 路，其余属于 kiai 路。 */
  private readonly particleSprites: Sprite[] = []
  /** `star2` 的显示尺寸（osu 像素 = 像素 / (@2x 倍率 × 1.6)）。 */
  private readonly particleSize: { readonly width: number; readonly height: number } | null = null
  private readonly particleTint: number = WHITE
  /** 逐帧复用的输入与位姿（不分配）。 */
  private readonly particleFrame: { -readonly [K in keyof CursorParticleFrame]: CursorParticleFrame[K] } = {
    timeMs: 0,
    elapsedFrameMs: 0,
    active: false,
    hasPosition: false,
    x: 0,
    y: 0,
    screenScale: 1,
  }
  private readonly particlePose: CursorParticlePose = { x: 0, y: 0, scale: 1, alpha: 1, angleRad: 0 }
  /** 官方 `leftPressed` / `rightPressed`（`LegacyCursorParticles.cs:117-118`）：break 路的朝向。 */
  private leftHeld = false
  private rightHeld = false
  private breakActive = false
  private kiaiActive = false

  // ---- 叠层盖住 / 移开（墙钟）----
  private popTargetVisible = true
  private popStartMs = 0
  private popFromAlpha = 1
  private popFromScale = 1
  private popAlpha = 1
  private popScale = 1

  // ---- 拖尾 ----
  private readonly trailModel: CursorTrailModel
  /** 拖尾自己的 `Scale`（内置 0.8，旧版没有设置即 1）：位置与间距在拖尾的局部坐标里算，局部 = osu 像素 / 它。 */
  private readonly trailDrawScale: number
  /** 拖尾贴图的显示尺寸（局部坐标，官方 `Texture.DisplayWidth / DisplayHeight`）。 */
  private readonly trailDisplayWidth: number
  private readonly trailDisplayHeight: number
  /** 片的原点（0.5 中心 / 0 左上角）与混合；旧版分离拖尾不加色（`LegacyCursorTrail.cs:52`）。 */
  private readonly trailAnchor: number
  private readonly trailBlend: 'add' | 'normal'
  /** 旧版拖尾片的寿命（`FadeDuration`，`LegacyCursorTrail.cs:66`）：分离 150，否则 500。 */
  private readonly trailLifetimeMs: number
  /** 39g：导入皮肤的旧版拖尾；没有时画内置（Argon）拖尾。 */
  private readonly legacyTrail: LegacyCursorSkins['trail']
  /** 分离拖尾上一次落片的墙钟（`LegacyCursorTrail.cs:22`）。 */
  private lastDisjointMs = Number.NEGATIVE_INFINITY
  /** 这一帧片的转角：`CursorTrailRotate` 开时取光标图当前的转角，否则 0。 */
  private trailRotation = 0
  private readonly trailSprites: Sprite[] = []
  private readonly trailAges = new Float64Array(CURSOR_TRAIL_CAPACITY)
  private trailShown = 0
  private trailUsed = 0
  private trailTarget = true
  private trailFadeFrom = 1
  private trailFadeStartMs = 0
  private trailAlpha = 1
  private trailLastAddedX = Number.NaN
  private trailLastAddedY = Number.NaN
  private readonly trailTexture: Texture
  /** 遍历拖尾时回调要用的这一帧的量。 */
  private visitK = 1
  private visitOriginX = 0
  private visitOriginY = 0
  private readonly visitPart = (x: number, y: number, ageMs: number, scaleX: number, scaleY: number): void => {
    const index = this.trailUsed
    const sprite = this.trailSprite(index)
    this.trailUsed = index + 1
    const k = this.visitK
    // 位置与片宽都在拖尾的局部坐标里算（`CursorTrail.cs:321-345`：宽 = DisplayWidth × part.Scale × CursorScale），再乘拖尾自己的缩放（内置 0.8）与画布缩放。
    const drawScale = this.trailDrawScale * k
    sprite.position.set(this.visitOriginX + x * drawScale, this.visitOriginY + y * drawScale)
    sprite.width = this.trailDisplayWidth * scaleX * this.cursorScale * drawScale
    sprite.height = this.trailDisplayHeight * scaleY * this.cursorScale * drawScale
    sprite.alpha = this.legacyTrail === null ? trailPartAlpha(ageMs) : legacyTrailPartAlpha(ageMs, this.trailLifetimeMs)
    sprite.rotation = this.trailRotation
    sprite.visible = true
    this.trailAges[index] = ageMs
  }

  // ---- 涟漪 ----
  private readonly rippleFree: Sprite[] = []
  private readonly rippleSprites: Sprite[] = []
  private readonly rippleStartMs: number[] = []
  private readonly rippleX: number[] = []
  private readonly rippleY: number[] = []
  private readonly rippleScale: number[] = []
  private readonly rippleTexture: Texture
  /** 48r：皮肤的 `cursor-ripple` 图的显示尺寸（osu 像素 = 像素 / @2x 倍率）；没有这张图为 null，画内置环。 */
  private readonly rippleSkinSize: { readonly width: number; readonly height: number } | null

  // ---- 边框 ----
  private borderStyle: PlayfieldBorderStyle = 'none'
  private borderStartMs = 0
  private borderFromAlpha = 1
  private borderFromRatio = 0
  private borderAlpha = 1
  private borderRatio = 0
  private borderTargetAlpha = 0
  private borderTargetRatio = 0
  private borderGeometry: PlayfieldBorderGeometry | null = null
  private borderGeometryCs = Number.NaN

  /** 画布原点（osu 像素 (0, 0) 的画布坐标），按 transform 的身份缓存（`PlayfieldTransform` 是线性的）。 */
  private originFor: PlayfieldTransform | null = null
  private originX = 0
  private originY = 0

  constructor(nodes: OsuNodeFactory, options?: OsuCursorLayerOptions) {
    this.nodes = nodes
    this.clock = options?.clock ?? (() => performance.now())
    this.legacy = options?.legacy ?? NO_LEGACY_CURSOR_SKIN
    const colours = (options?.readColours ?? readCursorColoursFromTokens)()

    // 边框：八条白线（四角各一条横、一条竖，`PlayfieldBorder.cs:33-75`），共用一张 1×1 的白图。
    this.border = nodes.container()
    this.border.label = 'osu-playfield-border'
    for (let i = 0; i < 8; i++) {
      const line = nodes.sprite(Texture.WHITE)
      this.border.addChild(line)
      this.lines.push(line)
    }
    this.border.visible = false

    // 光标容器。
    this.root = nodes.container()
    this.root.label = 'osu-cursor'
    this.fade = nodes.container()
    this.fade.label = 'osu-cursor-fade'
    this.trailLayer = nodes.container()
    this.trailLayer.label = 'osu-cursor-trail'
    this.rippleLayer = nodes.container()
    this.rippleLayer.label = 'osu-cursor-ripples'
    this.cursorRoot = nodes.container()
    this.cursorRoot.label = 'osu-cursor-sprite'
    this.expandTarget = nodes.container()
    this.root.addChild(this.fade)
    this.fade.addChild(this.trailLayer)
    this.fade.addChild(this.rippleLayer)
    // 48r：皮肤带 `star2` 时有粒子层，在涟漪之上、光标之下（`OsuCursorContainer.cs:41-47`；光标由 `CursorContainer.cs:38` 的 `Add` 追加在最后）。粒子精灵一次建好：
    // break 路 20（每秒 20 个 × 寿命上限 1 s）、kiai 路 60，环形缓冲定长，稳态不新建。
    const legacyParticles = this.legacy.particles
    if (legacyParticles !== null) {
      const layer = nodes.container()
      layer.label = 'osu-cursor-particles'
      this.particleLayer = layer
      this.fade.addChild(layer)
      const { texture, scale } = legacyParticles.texture
      this.particleSize = { width: texture.width / (scale * LEGACY_PARTICLE_SCALE_ADJUST), height: texture.height / (scale * LEGACY_PARTICLE_SCALE_ADJUST) }
      const { r, g, b } = legacyParticles.colour
      this.particleTint = (r << 16) | (g << 8) | b
      const rng = options?.particleRng ?? Math.random
      this.breakParticles = new CursorParticleSpewer(CURSOR_PARTICLES_BREAK_PER_SECOND, rng)
      this.kiaiParticles = new CursorParticleSpewer(CURSOR_PARTICLES_KIAI_PER_SECOND, rng)
      for (let i = 0; i < this.breakParticles.capacity + this.kiaiParticles.capacity; i++) {
        const sprite = nodes.sprite(texture)
        sprite.anchor.set(0.5)
        sprite.blendMode = 'add' // `ParticleSpewer.cs:43`
        sprite.tint = this.particleTint
        sprite.visible = false
        layer.addChild(sprite)
        this.particleSprites.push(sprite)
      }
    }
    this.fade.addChild(this.cursorRoot)

    // 光标精灵（`ArgonCursor.cs:25-76`）：外环与内环在 `ExpandTarget` 里一起放大，光晕与中心点不放大。
    this.ring = nodes.sprite(getSkinTextureSync('argon-cursor-ring'))
    this.ring.tint = colours.ring
    this.innerRing = nodes.sprite(getSkinTextureSync('argon-cursor-innerring'))
    this.glow = nodes.sprite(getSkinTextureSync('argon-cursor-glow'))
    this.glow.tint = colours.glow
    this.glow.blendMode = 'add' // 官方 `EdgeEffectType.Glow` 用加色混合（`CompositeDrawable.DrawNode.cs:142`，`ArgonCursor.cs:70-75`）
    this.dot = nodes.sprite(getSkinTextureSync('argon-cursor-dot'))
    const sizes: ReadonlyArray<readonly [Sprite, number]> = [
      [this.ring, CURSOR_RING_SIZE_OSU],
      [this.innerRing, CURSOR_RING_SIZE_OSU],
      [this.glow, CURSOR_GLOW_SIZE_OSU],
      [this.dot, CURSOR_DOT_SIZE_OSU],
    ]
    for (const [sprite, size] of sizes) {
      sprite.anchor.set(0.5)
      sprite.width = size
      sprite.height = size
    }
    this.expandTarget.addChild(this.ring)
    this.expandTarget.addChild(this.innerRing)
    this.cursorRoot.addChild(this.expandTarget)
    this.cursorRoot.addChild(this.glow)
    this.cursorRoot.addChild(this.dot)
    this.cursorRoot.visible = false

    // 39g：皮肤带 `cursor` 图时画旧版光标（`LegacyCursor.cs:37-51`），内置那几块藏起来。两张图都以 `CursorCentre` 定的原点（中心或左上角）放在光标位置上，
    // 大小是各自的显示尺寸（像素 / @2x 倍率，没有统一缩放）；`cursor` 图包在 `ExpandTarget` 里，由它承担放大与旋转。
    const legacyCursor = this.legacy.cursor
    if (legacyCursor !== null) {
      const anchor = legacyCursor.centre ? 0.5 : 0
      const make = (frame: { readonly texture: Texture; readonly scale: number }): Sprite => {
        const sprite = nodes.sprite(frame.texture)
        sprite.anchor.set(anchor)
        sprite.width = frame.texture.width / frame.scale
        sprite.height = frame.texture.height / frame.scale
        return sprite
      }
      this.legacyTarget = nodes.container()
      this.legacyImage = make(legacyCursor.cursor)
      this.legacyTarget.addChild(this.legacyImage)
      this.cursorRoot.addChild(this.legacyTarget)
      if (legacyCursor.middle !== null) {
        this.legacyMiddle = make(legacyCursor.middle)
        this.cursorRoot.addChild(this.legacyMiddle)
      }
      this.expandTarget.visible = false
      this.glow.visible = false
      this.dot.visible = false
    }

    // 拖尾：皮肤带 `cursortrail` 图时画旧版拖尾（`LegacyCursorTrail.cs`），否则内置（Argon）拖尾。
    const legacyTrail = this.legacy.trail
    this.legacyTrail = legacyTrail
    if (legacyTrail !== null) {
      const { texture, scale } = legacyTrail.texture
      // 贴图 `ScaleAdjust *= 1.6`（`:62`）：显示尺寸 = 像素 / (@2x 倍率 × 1.6)；拖尾自己没有 `Scale`。
      this.trailTexture = texture
      this.trailDisplayWidth = texture.width / (scale * LEGACY_TRAIL_SCALE_ADJUST)
      this.trailDisplayHeight = texture.height / (scale * LEGACY_TRAIL_SCALE_ADJUST)
      this.trailDrawScale = 1
      // 分离拖尾：原点按 `CursorCentre`、不加色（`:47-53`）；否则原点是中心（基类默认）、加色。
      this.trailAnchor = legacyTrail.disjoint && !legacyTrail.centre ? 0 : 0.5
      this.trailBlend = legacyTrail.disjoint ? 'normal' : 'add'
      this.trailLifetimeMs = legacyTrailLifetimeMs(legacyTrail.disjoint)
      this.trailModel = new CursorTrailModel({
        textureDisplayWidthPx: this.trailDisplayWidth,
        lifetimeMs: this.trailLifetimeMs,
        interpolate: !legacyTrail.disjoint,
        avoidDrawingNearCursor: !legacyTrail.disjoint,
      })
    } else {
      this.trailTexture = getSkinTextureSync('argon-cursor-trail')
      this.trailDisplayWidth = CURSOR_TRAIL_DISPLAY_WIDTH
      this.trailDisplayHeight = CURSOR_TRAIL_DISPLAY_WIDTH
      this.trailDrawScale = TRAIL_DRAW_SCALE
      this.trailAnchor = 0.5
      this.trailBlend = 'add' // `ArgonCursorTrail.cs:24`
      this.trailLifetimeMs = TRAIL_PART_LIFETIME_MS
      this.trailModel = new CursorTrailModel({ textureDisplayWidthPx: CURSOR_TRAIL_DISPLAY_WIDTH })
    }
    // 48r：皮肤带 `cursor-ripple` 时涟漪画它（`OsuLegacySkinTransformer.cs:221-241`），否则画内置环。
    const legacyRipple = this.legacy.ripple
    if (legacyRipple !== null) {
      this.rippleTexture = legacyRipple.texture
      this.rippleSkinSize = { width: legacyRipple.texture.width / legacyRipple.scale, height: legacyRipple.texture.height / legacyRipple.scale }
    } else {
      this.rippleTexture = getSkinTextureSync('argon-cursor-ripple')
      this.rippleSkinSize = null
    }
    for (let i = 0; i < TRAIL_SPRITES_INITIAL; i++) this.trailSprite(i).visible = false
    for (let i = 0; i < RIPPLE_POOL_INITIAL; i++) this.rippleFree.push(this.newRippleSprite())

    this.removeHook = __OW_TEST_HOOKS__ ? installOsuCursorHook(() => this.readings()) : () => undefined
  }

  /** 叠层盖住游玩区时传 false，移开传 true（官方 `Hide()` / `Show()`，`GlobalCursorDisplay.cs:88-89`）。渲染器每帧传一次，只在变了的那一帧开始动画。 */
  setVisible(visible: boolean): void {
    if (visible === this.popTargetVisible) return
    this.popFromAlpha = this.popAlpha
    this.popFromScale = this.popScale
    this.popStartMs = this.clock()
    this.popTargetVisible = visible
  }

  /**
   * 128：恢复门期间的指针位置（画布像素）；传 `null` 表示门放行了。
   * 官方门出现时另起一个跟着指针的游玩光标（`OsuResumeOverlay.cs:82-83`），暂停期间游玩时间不走、ruleset 的样本不更新，所以光标位置不能再从样本里读。
   * 这里只改光标自己画在哪，不碰 ruleset（回放、判定都不受影响）。进入时拖尾清空：官方是一个新建的光标容器，没有旧拖尾，也不会把暂停前的位置连到指针处。
   */
  setLivePosition(canvasX: number | null, canvasY = 0): void {
    if (canvasX === null) {
      if (this.liveActive && !this.liveReleasing) {
        this.liveReleasing = true
        this.liveReleaseSnapshotPending = true
      }
      return
    }
    if (!this.liveActive) {
      this.trailModel.clear()
      this.trailLastAddedX = Number.NaN
      this.trailLastAddedY = Number.NaN
    }
    this.liveActive = true
    this.liveReleasing = false
    this.liveReleaseSnapshotPending = false
    this.liveX = canvasX
    this.liveY = canvasY
  }

  /** 每帧定这一帧光标的位置（osu 像素，写进 `pos`）与有没有位置：实时位置在时用实时位置，放行之后等到 ruleset 有了新样本再交还。 */
  private resolvePosition(r: OsuRuleset, trackTimeMs: number, k: number): void {
    const hasSample = r.cursorPositionInto(trackTimeMs, this.samplePos)
    if (this.liveActive && this.liveReleasing) {
      if (this.liveReleaseSnapshotPending) {
        this.liveReleaseSnapshotPending = false
        this.liveSnapshotHas = hasSample
        this.liveSnapshotX = this.samplePos.x
        this.liveSnapshotY = this.samplePos.y
      } else if (hasSample !== this.liveSnapshotHas || this.samplePos.x !== this.liveSnapshotX || this.samplePos.y !== this.liveSnapshotY) {
        this.liveActive = false
        this.liveReleasing = false
      }
    }
    if (this.liveActive) {
      this.pos.x = (this.liveX - this.originX) / k
      this.pos.y = (this.liveY - this.originY) / k
      this.hasPos = true
    } else {
      this.pos.x = this.samplePos.x
      this.pos.y = this.samplePos.y
      this.hasPos = hasSample
    }
  }

  /** 25d：回放分析的「隐藏游玩光标」（官方 `Playfield.Cursor.FadeTo(enabled ? 0 : 1)`，`DrawableOsuRuleset.cs:56`）：整个光标容器（光标、拖尾、涟漪）的不透明度归零 / 复原。
   *  写在容器自己（`root`）上，与 `fade`（叠层盖住时的淡出）互不相干，所以光标收起再显示的动画不受影响。 */
  setHidden(hidden: boolean): void {
    this.root.alpha = hidden ? 0 : 1
  }

  /** ruleset 的输入通知（`ModeRenderer.onRulesetInput`）：只记下来，`update` 里按时间顺序消化（要读按下那一刻的光标位置）。 */
  onRulesetInput(event: RulesetInputEvent): void {
    const action = event.action === 'primary' ? ACTION_PRIMARY : event.action === 'secondary' ? ACTION_SECONDARY : ACTION_NONE
    if (event.type === 'press') {
      this.queue(PENDING_PRESS, event.timeMs, action)
      if (event.blocked) this.queue(PENDING_BLOCKED, event.timeMs, action)
    } else this.queue(event.action === undefined ? PENDING_RELEASE_ALL : PENDING_RELEASE, event.timeMs, action)
  }

  private queue(kind: number, timeMs: number, action: number): void {
    this.pendingKind.push(kind)
    this.pendingMs.push(timeMs)
    this.pendingAction.push(action)
  }

  /** 每帧一次。 */
  update(r: OsuRuleset, trackTimeMs: number, transform: PlayfieldTransform, settings: OsuCursorSettings): void {
    const nowMs = this.clock()
    const k = transform.scale
    this.lastCanvasScale = k
    if (this.originFor !== transform) {
      const origin = transform.toCanvas(0, 0)
      this.originFor = transform
      this.originX = origin.x
      this.originY = origin.y
    }

    // 游玩时间倒带或大幅跳进（回放 seek、跳过前奏）：拖尾、涟漪、按下状态都不再有意义，重来。ruleset 时间线被搬动的 seek 已经由 `onSeek` 当场处理（`lastTrackMs` 已记为落点，不会走到这里）；
    // 这里是没有通知的跳变的兜底（回放前跳靠追帧、不搬 ruleset 的那条路径，以及别的帧内跳变），行为不变：整队清掉、闪红也清掉。
    const last = this.lastTrackMs
    if (last !== null && (trackTimeMs < last - 1 || trackTimeMs - last > SEEK_JUMP_MS)) this.resetAfterSeek(r, trackTimeMs)
    this.lastTrackMs = trackTimeMs
    // 48r：粒子的 `Clock.ElapsedFrameTime`（光标速度窗口）——这一帧游玩时间的增量。
    const elapsedFrameMs = last === null ? 0 : trackTimeMs - last

    this.cursorScale = cursorScaleFor({ userScale: settings.cursorSize, modScaleAdjust: 1, autoSize: settings.autoCursorSize, circleSize: r.circleSize })

    this.consumePending(r, trackTimeMs, settings.ripple)
    this.expandScale = this.currentExpandScale(trackTimeMs)
    this.updateLegacyRotation(trackTimeMs)
    this.updatePop(nowMs)
    // 整个光标容器（光标、拖尾、涟漪）一起着色：官方的 `FlashColour` 作用在 `ruleset.Cursor`（`OsuCursorContainer`）上。
    this.root.tint = cursorBlockedFlashTintAt(trackTimeMs - this.flashStartMs)
    this.resolvePosition(r, trackTimeMs, k)

    this.updateCursorSprite(k)
    this.updateTrail(nowMs, k, settings.trail, settings.cursorSize)
    this.updateRipples(trackTimeMs, k)
    this.updateParticles(trackTimeMs, elapsedFrameMs, k, settings)
    this.updateBorder(nowMs, k, settings.borderStyle, r.circleSize)
  }

  /** 这个光标层有没有旧版光标粒子（皮肤带 `star2`）；渲染器据此决定要不要算 break / kiai 状态。 */
  get hasParticles(): boolean {
    return this.particleLayer !== null
  }

  /**
   * 48u：游玩中换层时新建的光标层接着旧的那一层往下走（渲染器在同一个同步块里先建它、再调这个、再销毁旧的）。
   * 接过来的是与皮肤无关的运行状态：按下计数与放大 / 收回、闪红、左右键、还没消化的输入、叠层盖住时的淡入淡出、回放分析的隐藏、拖尾开关的淡入淡出、边框的过渡、旋转的起点。
   * 拖尾的片、涟漪、粒子随皮肤部件一起重来：官方光标、拖尾、涟漪、粒子各是一个 `SkinnableDrawable`（`OsuCursorContainer.cs`），换皮肤时整个重建。
   */
  continueFrom(prev: OsuCursorLayer): void {
    this.lastTrackMs = prev.lastTrackMs
    this.downCount = prev.downCount
    this.expandPhase = prev.expandPhase
    this.phaseStartMs = prev.phaseStartMs
    this.contractFromScale = prev.contractFromScale
    this.flashStartMs = prev.flashStartMs
    this.pendingKind.push(...prev.pendingKind)
    this.pendingMs.push(...prev.pendingMs)
    this.pendingAction.push(...prev.pendingAction)
    this.leftHeld = prev.leftHeld
    this.rightHeld = prev.rightHeld
    this.popTargetVisible = prev.popTargetVisible
    this.popStartMs = prev.popStartMs
    this.popFromAlpha = prev.popFromAlpha
    this.popFromScale = prev.popFromScale
    this.popAlpha = prev.popAlpha
    this.popScale = prev.popScale
    this.root.alpha = prev.root.alpha
    this.trailTarget = prev.trailTarget
    this.trailFadeFrom = prev.trailFadeFrom
    this.trailFadeStartMs = prev.trailFadeStartMs
    this.trailAlpha = prev.trailAlpha
    this.borderStyle = prev.borderStyle
    this.borderStartMs = prev.borderStartMs
    this.borderFromAlpha = prev.borderFromAlpha
    this.borderFromRatio = prev.borderFromRatio
    this.borderAlpha = prev.borderAlpha
    this.borderRatio = prev.borderRatio
    this.borderTargetAlpha = prev.borderTargetAlpha
    this.borderTargetRatio = prev.borderTargetRatio
    this.spinStartMs = prev.spinStartMs
    this.liveX = prev.liveX
    this.liveY = prev.liveY
    this.liveActive = prev.liveActive
    this.liveReleasing = prev.liveReleasing
    this.liveReleaseSnapshotPending = prev.liveReleaseSnapshotPending
    this.liveSnapshotHas = prev.liveSnapshotHas
    this.liveSnapshotX = prev.liveSnapshotX
    this.liveSnapshotY = prev.liveSnapshotY
  }

  // ---------------------------------------------------------------------------------------------
  // 按下放大
  // ---------------------------------------------------------------------------------------------

  private currentExpandScale(trackTimeMs: number): number {
    if (this.expandPhase === 0) return 1
    // 旧版光标的放大 / 收回更快更小（1.3 倍、100 ms，`LegacyCursor.cs:60-69`）。
    if (this.legacyImage !== null) {
      if (this.expandPhase === 1) return legacyCursorExpandScaleAt(trackTimeMs - this.phaseStartMs)
      return legacyCursorContractScaleAt(trackTimeMs - this.phaseStartMs, this.contractFromScale)
    }
    if (this.expandPhase === 1) return cursorExpandScaleAt(trackTimeMs - this.phaseStartMs)
    return cursorContractScaleAt(trackTimeMs - this.phaseStartMs, this.contractFromScale)
  }

  private contract(timeMs: number): void {
    this.contractFromScale = this.currentExpandScale(timeMs)
    this.expandPhase = 2
    this.phaseStartMs = timeMs
  }

  /** 按时间顺序处理这一帧之前收到的按下 / 松开：计数、放大 / 收回的起点、涟漪。 */
  private consumePending(r: OsuRuleset, trackTimeMs: number, rippleEnabled: boolean): void {
    const n = this.pendingKind.length
    if (n === 0) return
    for (let i = 0; i < n; i++) {
      const kind = this.pendingKind[i]!
      const timeMs = this.pendingMs[i]!
      const action = this.pendingAction[i]!
      if (kind === PENDING_PRESS) {
        // 48r：粒子朝向读左右键（`LegacyCursorParticles.cs:120-131`）。
        if (action === ACTION_PRIMARY) this.leftHeld = true
        else if (action === ACTION_SECONDARY) this.rightHeld = true
        // `OsuCursorContainer.cs:102-105`：每次按下 downCount 加一并重新放大（`Expand()` 先 `ScaleTo(1)`）。
        this.downCount += 1
        // `CursorExpand` 关（`OsuCursor.cs:121-123`）：`Expand()` 在入口返回，不放大；计数与松开时的收回照旧。
        if (this.legacy.expand) {
          this.expandPhase = 1
          this.phaseStartMs = timeMs
        }
        if (rippleEnabled && trackTimeMs - timeMs < RIPPLE_LIFETIME_MS && r.cursorPositionInto(timeMs, this.eventPos)) {
          this.spawnRipple(timeMs, this.eventPos.x, this.eventPos.y)
        }
      } else if (kind === PENDING_BLOCKED) {
        // `InputBlockingMod.cs:98`：每被拦一次，`FlashColour` 从红重来（后一次的 transform 盖掉前一次）。
        this.flashStartMs = timeMs
      } else if (kind === PENDING_RELEASE) {
        if (action === ACTION_PRIMARY) this.leftHeld = false
        else if (action === ACTION_SECONDARY) this.rightHeld = false
        // `:116-123`：downCount 减一（不低于 0），归零才收回。
        this.downCount = Math.max(0, this.downCount - 1)
        if (this.downCount === 0) this.contract(timeMs)
      } else {
        // 合并松开（全部键都松开）。
        this.leftHeld = false
        this.rightHeld = false
        this.downCount = 0
        this.contract(timeMs)
      }
    }
    this.pendingKind.length = 0
    this.pendingMs.length = 0
    this.pendingAction.length = 0
  }

  /**
   * 66：ruleset 的时间线被搬到 `landingMs`（`ModeRenderer.onSeek`，`requestSeek` 在 `ruleset.seekTo` 之后同步调；此刻 `r` 的状态就是落点的状态）。
   *
   * 当场按落点重置（拖尾、涟漪、按下状态、粒子，同帧内跳变检测的那一套），并把下一帧会看到的跳变记为已处理（`lastTrackMs = landingMs`）：
   * 这之后、下一帧之前到达的输入通知按自己的时刻排进队列，由下一帧正常消化，不会再被「发现跳变」整队清掉。
   * seek 之前已经排队、还没被任何一帧消化的记录属于旧时间线，这里随重置一起丢掉。
   *
   * 闪红不同：官方的光标在帧稳定容器里，闪红是游玩时钟上的 transform，seek 不移除它（`InputBlockingMod.cs:98`），颜色照常按「落点 − 起点」算。
   * 起点不晚于落点的留下；起点晚于落点的（向回 seek 越过了它）清掉。
   */
  onSeek(r: OsuRuleset, landingMs: number): void {
    const flashStartMs = this.flashStartMs
    this.resetAfterSeek(r, landingMs)
    if (flashStartMs <= landingMs) this.flashStartMs = flashStartMs
    this.lastTrackMs = landingMs
  }

  private resetAfterSeek(r: OsuRuleset, trackTimeMs: number): void {
    this.trailModel.clear()
    this.trailLastAddedX = Number.NaN
    this.trailLastAddedY = Number.NaN
    while (this.rippleSprites.length > 0) this.releaseRipple(this.rippleSprites.length - 1)
    this.pendingKind.length = 0
    this.pendingMs.length = 0
    this.pendingAction.length = 0
    this.flashStartMs = Number.NEGATIVE_INFINITY
    // 48r：粒子——左右键按落点那一刻重算；光标位置与速度窗口清掉（位置跳了，不是移动）；已出的粒子留着，未来的那些由 `poseInto` 不画（`ParticleSpewer.cs:161-163`）。
    this.leftHeld = r.isCursorActionDownAt('primary', trackTimeMs)
    this.rightHeld = r.isCursorActionDownAt('secondary', trackTimeMs)
    this.breakParticles?.resetVelocityCalculation()
    this.kiaiParticles?.resetVelocityCalculation()
    // 按下状态：seek 落点那一刻键是不是按着。按着就直接是放大完成的样子（起点取得足够早）。
    const down = r.isCursorDownAt(trackTimeMs)
    this.downCount = down ? 1 : 0
    this.expandPhase = down && this.legacy.expand ? 1 : 0
    this.phaseStartMs = Number.NEGATIVE_INFINITY
  }

  // ---------------------------------------------------------------------------------------------
  // 光标精灵与叠层盖住
  // ---------------------------------------------------------------------------------------------

  private updatePop(nowMs: number): void {
    const elapsed = nowMs - this.popStartMs
    if (elapsed >= POP_MAX_MS) {
      this.popAlpha = this.popTargetVisible ? 1 : 0.05
      this.popScale = this.popTargetVisible ? 1 : 0.8
      return
    }
    const from = { alpha: this.popFromAlpha, scale: this.popFromScale }
    const pose = this.popTargetVisible ? cursorPopInAt(elapsed, from) : cursorPopOutAt(elapsed, from)
    this.popAlpha = pose.alpha
    this.popScale = pose.scale
  }

  private updateCursorSprite(k: number): void {
    this.fade.alpha = this.popAlpha
    this.cursorRoot.visible = this.hasPos
    if (!this.hasPos) return
    this.cursorRoot.position.set(this.originX + this.pos.x * k, this.originY + this.pos.y * k)
    this.cursorRoot.scale.set(k * this.cursorScale * this.popScale)
    if (this.legacyTarget !== null) {
      this.legacyTarget.scale.set(this.expandScale)
      this.legacyTarget.rotation = this.legacyRotation
    } else {
      this.expandTarget.scale.set(this.expandScale)
    }
  }

  /** 旧版光标图的转角：`CursorRotate` 开时从第一帧起每 10 秒顺时针一圈（`LegacyCursor.cs:54-58`），关则 0。游玩时间的函数（光标在帧稳定容器里，同按下放大）。 */
  private updateLegacyRotation(trackTimeMs: number): void {
    if (this.legacy.cursor === null || !this.legacy.cursor.spin) {
      this.legacyRotation = 0
      return
    }
    this.spinStartMs ??= trackTimeMs
    this.legacyRotation = legacyCursorRotationAt(trackTimeMs - this.spinStartMs)
  }

  // ---------------------------------------------------------------------------------------------
  // 拖尾
  // ---------------------------------------------------------------------------------------------

  private trailSprite(index: number): Sprite {
    const existing = this.trailSprites[index]
    if (existing) return existing
    const sprite = this.nodes.sprite(this.trailTexture)
    sprite.anchor.set(this.trailAnchor)
    sprite.blendMode = this.trailBlend
    this.trailLayer.addChild(sprite)
    this.trailSprites.push(sprite)
    return sprite
  }

  private updateTrail(nowMs: number, k: number, enabled: boolean, cursorSizeSetting: number): void {
    // 开关：200 ms 线性淡入淡出（`OsuCursorContainer.cs:60`）。
    if (enabled !== this.trailTarget) {
      this.trailFadeFrom = this.trailAlpha
      this.trailFadeStartMs = nowMs
      this.trailTarget = enabled
    }
    const fadeT = clamp01((nowMs - this.trailFadeStartMs) / TRAIL_FADE_MS)
    this.trailAlpha = this.trailFadeFrom + ((enabled ? 1 : 0) - this.trailFadeFrom) * fadeT
    this.trailLayer.alpha = this.trailAlpha

    const legacyTrail = this.legacyTrail
    // 片的转角：`CursorTrailRotate` 开时取光标图当前的转角（`OsuCursorContainer.cs:94`、`CursorTrail.cs:268`），内置拖尾不转（`AllowPartRotation` 缺省 false）。
    this.trailRotation = legacyTrail !== null && legacyTrail.rotate ? this.legacyRotation : 0
    if (legacyTrail !== null && legacyTrail.disjoint) {
      // 分离拖尾：每 1000 / 60 ms 在当前位置落一片，不看光标动没动（`LegacyCursorTrail.cs:74-86`）。
      if (this.hasPos && nowMs - this.lastDisjointMs >= LEGACY_DISJOINT_TRAIL_INTERVAL_MS) {
        this.lastDisjointMs = nowMs
        this.trailModel.setCursorScaleX(this.cursorScale)
        this.trailModel.addPosition(this.pos.x / this.trailDrawScale, this.pos.y / this.trailDrawScale, nowMs, this.expandScale, this.expandScale)
      }
    } else if (this.hasPos && (this.pos.x !== this.trailLastAddedX || this.pos.y !== this.trailLastAddedY)) {
      this.trailLastAddedX = this.pos.x
      this.trailLastAddedY = this.pos.y
      this.trailModel.setCursorScaleX(this.cursorScale)
      // 旧版（沿路径插片的那种）间距乘数 = 1 / max(光标尺寸设置, 1)（`LegacyCursorTrail.cs:71`，读的是设置本身，不含自动尺寸与 mod）。
      if (legacyTrail !== null) this.trailModel.setIntervalMultiplier(legacyTrailIntervalMultiplier(cursorSizeSetting))
      // 新片的缩放取当前的按下放大（`OsuCursorContainer.cs:93` 的 `CurrentExpandedScale`），间距取光标尺寸（`:74` 的 `CursorScale`），两个不是同一个值。
      this.trailModel.addPosition(this.pos.x / this.trailDrawScale, this.pos.y / this.trailDrawScale, nowMs, this.expandScale, this.expandScale)
    }

    this.visitK = k
    this.visitOriginX = this.originX
    this.visitOriginY = this.originY
    this.trailUsed = 0
    this.trailModel.forEachLivePart(nowMs, this.visitPart)
    for (let i = this.trailUsed; i < this.trailShown; i++) this.trailSprites[i]!.visible = false
    this.trailShown = this.trailUsed
  }

  // ---------------------------------------------------------------------------------------------
  // 涟漪
  // ---------------------------------------------------------------------------------------------

  private newRippleSprite(): Sprite {
    const sprite = this.nodes.sprite(this.rippleTexture)
    sprite.anchor.set(0.5)
    sprite.blendMode = 'add' // `CursorRippleVisualiser.cs:72-75`
    sprite.visible = false
    this.rippleLayer.addChild(sprite)
    return sprite
  }

  private spawnRipple(startMs: number, x: number, y: number): void {
    const sprite = this.rippleFree.pop() ?? this.newRippleSprite()
    this.rippleSprites.push(sprite)
    this.rippleStartMs.push(startMs)
    this.rippleX.push(x)
    this.rippleY.push(y)
    this.rippleScale.push(this.cursorScale) // 官方 `r.Scale = CursorScale`（`CursorRippleVisualiser.cs:51`），按下那一刻的值
  }

  /** 换尾删除第 `index` 个活着的涟漪，精灵回池。 */
  private releaseRipple(index: number): void {
    const last = this.rippleSprites.length - 1
    const sprite = this.rippleSprites[index]!
    sprite.visible = false
    this.rippleFree.push(sprite)
    this.rippleSprites[index] = this.rippleSprites[last]!
    this.rippleStartMs[index] = this.rippleStartMs[last]!
    this.rippleX[index] = this.rippleX[last]!
    this.rippleY[index] = this.rippleY[last]!
    this.rippleScale[index] = this.rippleScale[last]!
    this.rippleSprites.pop()
    this.rippleStartMs.pop()
    this.rippleX.pop()
    this.rippleY.pop()
    this.rippleScale.pop()
  }

  private updateRipples(trackTimeMs: number, k: number): void {
    const skinSize = this.rippleSkinSize
    for (let i = this.rippleSprites.length - 1; i >= 0; i--) {
      const elapsedMs = Math.max(0, trackTimeMs - this.rippleStartMs[i]!)
      const sprite = this.rippleSprites[i]!
      if (skinSize !== null) {
        // 48r：皮肤图按它自己的显示尺寸（宽高各自），透明度从 1 起。
        const pose = legacyCursorRippleAt(elapsedMs, this.rippleScale[i]!, skinSize.width, skinSize.height)
        if (pose === null) {
          this.releaseRipple(i)
          continue
        }
        sprite.width = pose.widthPx * k
        sprite.height = pose.heightPx * k
        sprite.alpha = pose.alpha
      } else {
        const pose = cursorRippleAt(elapsedMs, this.rippleScale[i]!)
        if (pose === null) {
          this.releaseRipple(i)
          continue
        }
        const size = pose.diameterPx * k
        sprite.width = size
        sprite.height = size
        sprite.alpha = pose.alpha
      }
      sprite.position.set(this.originX + this.rippleX[i]! * k, this.originY + this.rippleY[i]! * k)
      sprite.visible = true
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 48r：旧版光标粒子（`LegacyCursorParticles.cs`）
  // ---------------------------------------------------------------------------------------------

  private updateParticles(trackTimeMs: number, elapsedFrameMs: number, k: number, settings: OsuCursorSettings): void {
    const breakSpewer = this.breakParticles
    const kiaiSpewer = this.kiaiParticles
    const size = this.particleSize
    if (breakSpewer === null || kiaiSpewer === null || size === null) return
    const frame = this.particleFrame
    frame.timeMs = trackTimeMs
    frame.elapsedFrameMs = elapsedFrameMs
    frame.hasPosition = this.hasPos
    frame.x = this.pos.x
    frame.y = this.pos.y
    frame.screenScale = k
    // break 路：`Active` 绑 `IsBreakTime`，朝向随左右键；kiai 路：朝向恒为 None（`:54-70`）。
    breakSpewer.direction = cursorParticleDirection(this.leftHeld, this.rightHeld)
    this.breakActive = settings.breakTime === true
    frame.active = this.breakActive
    breakSpewer.update(frame)
    this.kiaiActive = settings.kiaiTracking === true
    frame.active = this.kiaiActive
    kiaiSpewer.update(frame)
    this.writeParticles(breakSpewer, 0, trackTimeMs, k, size)
    this.writeParticles(kiaiSpewer, breakSpewer.capacity, trackTimeMs, k, size)
  }

  private writeParticles(spewer: CursorParticleSpewer, offset: number, trackTimeMs: number, k: number, size: { readonly width: number; readonly height: number }): void {
    const pose = this.particlePose
    for (let slot = 0; slot < spewer.capacity; slot++) {
      const sprite = this.particleSprites[offset + slot]!
      if (!spewer.poseInto(slot, trackTimeMs, pose)) {
        sprite.visible = false
        continue
      }
      // 粒子的位置是出生时的光标位置 + 位移（osu 像素），官方在粒子层的局部坐标里画（`ParticleSpewer.cs:187-213`）；大小是 `Texture.DisplayWidth × 缩放`。
      sprite.position.set(this.originX + pose.x * k, this.originY + pose.y * k)
      sprite.width = size.width * pose.scale * k
      sprite.height = size.height * pose.scale * k
      sprite.alpha = pose.alpha
      // 官方 `transformPosition` 的方向是屏幕上逆时针为正，Pixi 的 `rotation` 顺时针为正。
      sprite.rotation = -pose.angleRad
      sprite.visible = true
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 边框
  // ---------------------------------------------------------------------------------------------

  private updateBorder(nowMs: number, k: number, style: PlayfieldBorderStyle, circleSize: number | null): void {
    if (style !== this.borderStyle) {
      // 官方 `updateStyle`：从切换那一刻的当前值起，500 ms OutQuint 走到新样式的终值。
      this.borderFromAlpha = this.borderAlpha
      this.borderFromRatio = this.borderRatio
      this.borderStartMs = nowMs
      this.borderStyle = style
      const targetPose = playfieldBorderTransitionAt(style, BORDER_FADE_MS, { alpha: 0, armRatio: 0 })
      this.borderTargetAlpha = targetPose.alpha
      this.borderTargetRatio = targetPose.armRatio
    }
    const elapsed = nowMs - this.borderStartMs
    if (elapsed >= BORDER_FADE_MS) {
      this.borderAlpha = this.borderTargetAlpha
      this.borderRatio = this.borderTargetRatio
    } else {
      const pose = playfieldBorderTransitionAt(style, elapsed, { alpha: this.borderFromAlpha, armRatio: this.borderFromRatio })
      this.borderAlpha = pose.alpha
      this.borderRatio = pose.armRatio
    }

    this.border.alpha = this.borderAlpha
    const visible = circleSize !== null && this.borderAlpha > 0.0001 && this.borderRatio > 0
    this.border.visible = visible
    if (!visible || circleSize === null) return

    // 外扩量随 CS 变（`OsuPlayfield.cs:170-172`），只在 CS 变了时重算。
    if (this.borderGeometry === null || this.borderGeometryCs !== circleSize) {
      this.borderGeometry = playfieldBorderGeometry('none', circleSize)
      this.borderGeometryCs = circleSize
    }
    const g = this.borderGeometry
    const left = this.originX + g.rect.x * k
    const top = this.originY + g.rect.y * k
    const right = left + g.rect.width * k
    const bottom = top + g.rect.height * k
    const thickness = BORDER_THICKNESS_OSU * k
    const armH = this.borderRatio * g.rect.width * k
    const armV = this.borderRatio * g.rect.height * k
    const lines = this.lines
    // 横线：左上、右上、左下、右下；竖线：同序（`PlayfieldBorder.cs:35-74`）。
    place(lines[0]!, left, top, armH, thickness)
    place(lines[1]!, right - armH, top, armH, thickness)
    place(lines[2]!, left, bottom - thickness, armH, thickness)
    place(lines[3]!, right - armH, bottom - thickness, armH, thickness)
    place(lines[4]!, left, top, thickness, armV)
    place(lines[5]!, right - thickness, top, thickness, armV)
    place(lines[6]!, left, bottom - armV, thickness, armV)
    place(lines[7]!, right - thickness, bottom - armV, thickness, armV)
  }

  // ---------------------------------------------------------------------------------------------
  // 钩子与销毁
  // ---------------------------------------------------------------------------------------------

  /** 17c 测试钩子的读数：每个值都从节点上读，不是公式副本。 */
  readings(): OsuCursorReading {
    const rootScale = this.cursorRoot.scale.x
    const expand = (this.legacyTarget ?? this.expandTarget).scale.x
    const parts: Array<{ x: number; y: number; widthPx: number; heightPx: number; alpha: number; ageMs: number; rotationRad: number; anchor: number }> = []
    for (let i = 0; i < this.trailShown; i++) {
      const s = this.trailSprites[i]!
      parts.push({ x: s.position.x, y: s.position.y, widthPx: s.width, heightPx: s.height, alpha: s.alpha, ageMs: this.trailAges[i]!, rotationRad: s.rotation, anchor: s.anchor.x })
    }
    const ripples: OsuCursorReading['ripples'][number][] = []
    const last = this.lastTrackMs ?? 0
    for (let i = 0; i < this.rippleSprites.length; i++) {
      const s = this.rippleSprites[i]!
      ripples.push({
        x: s.position.x,
        y: s.position.y,
        widthPx: s.width,
        heightPx: s.height,
        alpha: s.alpha,
        elapsedMs: last - this.rippleStartMs[i]!,
        source: this.rippleSkinSize === null ? 'builtin' : 'skin',
        textureWidthPx: s.texture.width,
      })
    }
    return {
      trackTimeMs: last,
      canvasScale: this.lastCanvasScale,
      cursor: {
        visible: this.cursorRoot.visible,
        x: this.cursorRoot.position.x,
        y: this.cursorRoot.position.y,
        ringWidthPx: this.ring.width * expand * rootScale,
        innerRingWidthPx: this.innerRing.width * expand * rootScale,
        dotWidthPx: this.dot.width * rootScale,
        glowWidthPx: this.glow.width * rootScale,
        alpha: this.fade.alpha,
        rootAlpha: this.root.alpha,
        flashTint: this.root.tint,
        cursorScale: this.cursorScale,
        expandScale: expand,
        popScale: this.popScale,
        legacy:
          this.legacyImage === null || this.legacyTarget === null
            ? null
            : {
                widthPx: this.legacyImage.width * expand * rootScale,
                middleWidthPx: this.legacyMiddle === null ? 0 : this.legacyMiddle.width * rootScale,
                rotationRad: this.legacyTarget.rotation,
                anchor: this.legacyImage.anchor.x,
              },
      },
      trail: { alpha: this.trailLayer.alpha, parts },
      ripples,
      particles: this.particleReading(),
      border: {
        style: this.borderStyle,
        alpha: this.border.alpha,
        visible: this.border.visible,
        armRatio: this.borderRatio,
        lines: this.lines.map((s) => ({ x: s.position.x, y: s.position.y, width: s.width, height: s.height })),
      },
    }
  }

  private particleReading(): OsuCursorReading['particles'] {
    const parts: Array<OsuCursorReading['particles']['parts'][number]> = []
    const breakCapacity = this.breakParticles?.capacity ?? 0
    for (let i = 0; i < this.particleSprites.length; i++) {
      const s = this.particleSprites[i]!
      if (!s.visible) continue
      parts.push({
        spewer: i < breakCapacity ? 'break' : 'kiai',
        x: s.position.x,
        y: s.position.y,
        widthPx: s.width,
        heightPx: s.height,
        alpha: s.alpha,
        rotationRad: s.rotation,
        blend: s.blendMode,
        textureWidthPx: s.texture.width,
      })
    }
    return {
      nodeCount: this.particleLayer === null ? 0 : this.particleLayer.children.length,
      breakActive: this.breakActive,
      kiaiActive: this.kiaiActive,
      tint: this.particleSprites[0]?.tint ?? WHITE,
      parts,
    }
  }

  /** 每个池的 live / free（拖尾精灵的「free」是已建但这一帧没用到的）。 */
  pools(): { ripple: { live: number; free: number }; trail: { live: number; free: number } } {
    return {
      ripple: { live: this.rippleSprites.length, free: this.rippleFree.length },
      trail: { live: this.trailShown, free: this.trailSprites.length - this.trailShown },
    }
  }

  /** 销毁全部节点（共享的皮肤纹理不连坐：`destroy()` 不传 `{texture:true}`；白图 `Texture.WHITE` 同理）。 */
  dispose(): void {
    this.removeHook()
    for (const sprite of this.rippleSprites) sprite.destroy()
    this.rippleSprites.length = 0
    for (const sprite of this.rippleFree) sprite.destroy()
    this.rippleFree.length = 0
    for (const sprite of this.trailSprites) sprite.destroy()
    this.trailSprites.length = 0
    for (const sprite of this.particleSprites) sprite.destroy()
    this.particleSprites.length = 0
    this.particleLayer?.destroy({ children: false })
    for (const sprite of this.lines) sprite.destroy()
    this.lines.length = 0
    this.ring.destroy()
    this.innerRing.destroy()
    this.glow.destroy()
    this.dot.destroy()
    this.legacyImage?.destroy()
    this.legacyMiddle?.destroy()
    this.legacyTarget?.destroy({ children: false })
    this.expandTarget.destroy({ children: false })
    this.cursorRoot.destroy({ children: false })
    this.rippleLayer.destroy({ children: false })
    this.trailLayer.destroy({ children: false })
    this.fade.destroy({ children: false })
    this.root.destroy({ children: false })
    this.border.destroy({ children: false })
  }
}

function place(sprite: Sprite, x: number, y: number, width: number, height: number): void {
  sprite.position.set(x, y)
  sprite.width = width
  sprite.height = height
}

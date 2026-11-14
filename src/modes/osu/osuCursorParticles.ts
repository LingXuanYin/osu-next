// 48r：旧版皮肤的光标粒子（`star2`）。官方 `LegacyCursorParticles.cs`（`pinned-b11b274d`）与它依赖的 `osu.Game/Graphics/ParticleSpewer.cs` 的逻辑核移植：不碰 Pixi、不碰 DOM，
// 时间（游玩时钟）、光标位置、随机数、break / kiai 状态都从参数进来。画面由 `osuCursorLayer.ts` 把这里的位姿写进预建的精灵。
//
// 两路粒子，各一个 `CursorParticleSpewer`（官方 `LegacyCursorParticles.cs:54-70`）：
//   - break 路：每秒 20 个，`Active` 绑 `Player.IsBreakTime`（`:72-73`；`BreakTracker.cs:54-68` 三支，本仓 `isBreakTimeFor`），朝向随左右键（`:106-141`）；
//   - kiai 路：每秒 60 个，当前在 kiai 内且有一个 kiai 中的滑条正在跟随、或转盘正在被转时激活（`:76-103`），朝向恒为 None。
// 粒子：从光标当前位置出生（激活后光标动过才有位置，`:150`）、寿命 [300, 1000) ms、重力 240、起止角各在 [−2, 2)、终止缩放 [0, 2)、加色（`:200-209`）。
//
// 运动学（`ParticleSpewer.cs:230-244`）与主菜单 / 游玩喷泉共用（`screens/menu/menuKiai.ts` 的 `fountainParticle*`：透明度、缩放、角度、寿命、环形缓冲容量常数）。
// 位置那一条喷泉写死了重力 800，这里的重力是 240，所以位置在本文件里按同一条官方公式另算。
//
// 与官方的对应：官方的「鼠标移动事件」是真实指针事件，本仓没有这一层（光标位置是游玩时间的函数，`OsuRuleset.cursorPositionInto`），
// 所以「这一帧光标位置与上一帧不同」当作一次移动事件，`Clock.ElapsedFrameTime` 取这一帧游玩时间的增量。光标速度读的是屏幕像素（`e.ScreenSpaceMousePosition`），
// 这里取画布像素（osu 像素 × 画布缩放）。官方每个鼠标事件都累计一次整帧时长，一帧多个事件时会多算；这里一帧至多一次。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import {
  FOUNTAIN_PARTICLE_DURATION_MAX,
  fountainParticleAlphaAtProgress,
  fountainParticleAngleAtProgressRad,
  fountainParticleDurationMs,
  fountainParticleScaleAtProgress,
} from '../../screens/menu/menuKiai.ts'

/** break 路每秒颗数（`LegacyCursorParticles.cs:56`）。 */
export const CURSOR_PARTICLES_BREAK_PER_SECOND = 20
/** kiai 路每秒颗数（`:63`）。 */
export const CURSOR_PARTICLES_KIAI_PER_SECOND = 60
/** 粒子重力（`:151`）。 */
const PARTICLE_GRAVITY = 240
/** 速度窗口：累计帧长超过它才结算（`:162`）。 */
const MAX_VELOCITY_FRAME_LENGTH_MS = 15
/** 光标速度进初速的倍数（`:239`）。 */
const CURSOR_VELOCITY_FACTOR = 40
/** `[Colours] StarBreakAdditive` 缺省（`:46`）。 */
export const STAR_BREAK_ADDITIVE_DEFAULT = { r: 255, g: 182, b: 193 } as const
/** 贴图 `ScaleAdjust *= 1.6`（`:51`）：显示尺寸 = 像素 / (@2x 倍率 × 1.6)。 */
export const LEGACY_PARTICLE_SCALE_ADJUST = 1.6

export type CursorParticleDirection = 'none' | 'left' | 'right' | 'omni'

/** 官方 `handleInput`（`:133-140`）：两键都按 Omni，只按左 Left，只按右 Right，都不按 None。 */
export function cursorParticleDirection(leftPressed: boolean, rightPressed: boolean): CursorParticleDirection {
  if (leftPressed && rightPressed) return 'omni'
  if (leftPressed) return 'left'
  if (rightPressed) return 'right'
  return 'none'
}

/** 每帧的输入。 */
export interface CursorParticleFrame {
  /** 游玩时间（官方 `Time.Current`），毫秒。 */
  readonly timeMs: number
  /** 这一帧游玩时间的增量的绝对值（官方 `Math.Abs(Clock.ElapsedFrameTime)`）。 */
  readonly elapsedFrameMs: number
  /** 官方 `Active`。 */
  readonly active: boolean
  /** 有没有光标位置样本。 */
  readonly hasPosition: boolean
  /** 光标位置（osu 像素）。 */
  readonly x: number
  readonly y: number
  /** 1 个 osu 像素 = 多少画布像素（光标速度读屏幕像素）。 */
  readonly screenScale: number
}

/** 一颗粒子的出生记录（官方 `FallingParticle`，`ParticleSpewer.cs:220-228`）；坐标是 osu 像素。 */
export interface CursorParticleRecord {
  readonly startTimeMs: number
  readonly startX: number
  readonly startY: number
  readonly velocityX: number
  readonly velocityY: number
  readonly durationMs: number
  readonly startAngleRad: number
  readonly endAngleRad: number
  readonly endScale: number
}

/** 一颗粒子在某一时刻的位姿（osu 像素；角度是官方 `transformPosition` 的方向：正值在屏幕上逆时针）。 */
export interface CursorParticlePose {
  x: number
  y: number
  scale: number
  alpha: number
  angleRad: number
}

/** 官方 `RNG.NextSingle(min, max)`。 */
function between(rng: () => number, min: number, max: number): number {
  return min + rng() * (max - min)
}

/**
 * 官方 `LegacyCursorParticleSpewer`（`LegacyCursorParticles.cs:143-243`）与 `ParticleSpewer`（`ParticleSpewer.cs:19-109`）合并的一路粒子。
 * 粒子存在定长的结构数组里（官方 `particles = new FallingParticle[perSecond * ceil(maxDuration / 1000)]`，环形写入），逐帧不分配。
 */
export class CursorParticleSpewer {
  readonly capacity: number
  /** 官方 `Direction`（只有 break 路会被改）。 */
  direction: CursorParticleDirection = 'none'
  /** 累计出过多少颗（只给测试读）。 */
  spawned = 0

  readonly #rng: () => number
  readonly #timeBetweenSpawnsMs: number
  readonly #startTime: Float64Array
  readonly #startX: Float64Array
  readonly #startY: Float64Array
  readonly #velocityX: Float64Array
  readonly #velocityY: Float64Array
  readonly #duration: Float64Array
  readonly #startAngle: Float64Array
  readonly #endAngle: Float64Array
  readonly #endScale: Float64Array
  #index = 0
  #active = false
  #lastParticleAdded: number | null = null

  // 光标：官方 `cursorScreenPosition`（null = 没有，激活状态一变就清）。
  #hasCursor = false
  #cursorX = 0
  #cursorY = 0
  // 上一帧的位置：判「这一帧动没动」。
  #hasPrevious = false
  #previousX = 0
  #previousY = 0
  // 光标速度（屏幕像素 / ms）。`cursorVelocity` 本身不随激活状态清（`:193-198` 只清下面三个）。
  #velocityScreenX = 0
  #velocityScreenY = 0
  #totalDiffX = 0
  #totalDiffY = 0
  #velocityFrameLength = 0

  constructor(perSecond: number, rng: () => number = Math.random) {
    this.#rng = rng
    this.capacity = perSecond * Math.ceil(FOUNTAIN_PARTICLE_DURATION_MAX / 1000)
    this.#timeBetweenSpawnsMs = 1000 / perSecond
    const n = this.capacity
    this.#startTime = new Float64Array(n)
    this.#startX = new Float64Array(n)
    this.#startY = new Float64Array(n)
    this.#velocityX = new Float64Array(n)
    this.#velocityY = new Float64Array(n)
    this.#duration = new Float64Array(n)
    this.#startAngle = new Float64Array(n)
    this.#endAngle = new Float64Array(n)
    this.#endScale = new Float64Array(n)
  }

  /** 官方 `resetVelocityCalculation`（`:193-198`）：位置、累计位移、累计帧长清掉（`cursorVelocity` 留着）。 */
  resetVelocityCalculation(): void {
    this.#hasCursor = false
    this.#totalDiffX = 0
    this.#totalDiffY = 0
    this.#velocityFrameLength = 0
  }

  /**
   * 每帧一次。顺序照官方一帧里的先后：输入事件（鼠标移动）先于任何 `Update`，激活状态在 `Update` 里变（kiai 路由父级写、break 路由绑定写），生成在 spewer 自己的 `Update`。
   * 官方只有 `IsPresent`（激活，或最后一颗出生后不满 1000 ms）的 spewer 才收得到鼠标事件，这里同样。
   */
  update(frame: CursorParticleFrame): void {
    const now = frame.timeMs
    const present = this.#active || (this.#lastParticleAdded !== null && this.#lastParticleAdded + FOUNTAIN_PARTICLE_DURATION_MAX > now)
    const moved = frame.hasPosition && this.#hasPrevious && (frame.x !== this.#previousX || frame.y !== this.#previousY)
    this.#hasPrevious = frame.hasPosition
    this.#previousX = frame.x
    this.#previousY = frame.y
    if (moved && present) this.#onMouseMove(frame)

    if (frame.active !== this.#active) {
      this.#active = frame.active
      this.resetVelocityCalculation()
      // `ParticleSpewer.cs:55-60`：激活时清掉「上一颗的时刻」，保证立刻能出。
      if (frame.active) this.#lastParticleAdded = null
    }
    this.#spawnStep(now)
  }

  /** 官方 `OnMouseMove`（`:168-191`）。 */
  #onMouseMove(frame: CursorParticleFrame): void {
    if (!this.#hasCursor) {
      this.#hasCursor = true
      this.#cursorX = frame.x
      this.#cursorY = frame.y
      return
    }
    this.#totalDiffX += (frame.x - this.#cursorX) * frame.screenScale
    this.#totalDiffY += (frame.y - this.#cursorY) * frame.screenScale
    this.#cursorX = frame.x
    this.#cursorY = frame.y
    this.#velocityFrameLength += Math.abs(frame.elapsedFrameMs)
    if (this.#velocityFrameLength > MAX_VELOCITY_FRAME_LENGTH_MS) {
      this.#velocityScreenX = this.#totalDiffX / this.#velocityFrameLength
      this.#velocityScreenY = this.#totalDiffY / this.#velocityFrameLength
      this.#totalDiffX = 0
      this.#totalDiffY = 0
      this.#velocityFrameLength = 0
    }
  }

  /** 官方 `ParticleSpewer.Update`（`:63-96`）。 */
  #spawnStep(now: number): void {
    if (!this.#active || !this.#hasCursor) return
    if (this.#lastParticleAdded === null) {
      this.#lastParticleAdded = now
      this.#spawn()
      return
    }
    const timeElapsed = now - this.#lastParticleAdded
    // 隔了太久（含倒带）：只出一颗，不追补。
    if (Math.abs(timeElapsed) > FOUNTAIN_PARTICLE_DURATION_MAX) {
      this.#lastParticleAdded = now
      this.#spawn()
      return
    }
    for (let i = 0; i < timeElapsed / this.#timeBetweenSpawnsMs; i++) {
      this.#lastParticleAdded += this.#timeBetweenSpawnsMs
      this.#spawn()
    }
  }

  /** 官方 `CreateParticle`（`:200-209`），字段取随机数的顺序同对象初始化器：寿命、起始角、终止角、终止缩放、初速。 */
  #spawn(): void {
    const rng = this.#rng
    const i = this.#index
    const duration = fountainParticleDurationMs(rng)
    const startAngle = rng() * 4 - 2
    const endAngle = between(rng, -2, 2)
    const endScale = between(rng, 0, 2)
    let vx = 0
    let vy = 0
    switch (this.direction) {
      case 'left':
        vx = between(rng, -460, 0)
        vy = between(rng, -40, 40)
        break
      case 'right':
        vx = between(rng, 0, 460)
        vy = between(rng, -40, 40)
        break
      case 'omni':
        vx = between(rng, -460, 460)
        vy = between(rng, -160, 160)
        break
      case 'none':
        break
    }
    this.#startTime[i] = this.#lastParticleAdded!
    this.#startX[i] = this.#cursorX
    this.#startY[i] = this.#cursorY
    this.#velocityX[i] = vx + this.#velocityScreenX * CURSOR_VELOCITY_FACTOR
    this.#velocityY[i] = vy + this.#velocityScreenY * CURSOR_VELOCITY_FACTOR
    this.#duration[i] = duration
    this.#startAngle[i] = startAngle
    this.#endAngle[i] = endAngle
    this.#endScale[i] = endScale
    this.#index = (i + 1) % this.capacity
    this.spawned += 1
  }

  /** 第 `slot` 个槽里的粒子在 `nowMs` 的位姿，写进 `out`；空槽、未来的粒子（倒带留下的）、已透明的返回 false（官方 `Blit`，`:156-166`）。不分配。 */
  poseInto(slot: number, nowMs: number, out: CursorParticlePose): boolean {
    const duration = this.#duration[slot]!
    if (duration === 0) return false
    const sinceStart = nowMs - this.#startTime[slot]!
    if (sinceStart < 0) return false
    const progress = Math.min(1, Math.max(0, sinceStart / duration))
    const alpha = fountainParticleAlphaAtProgress(progress)
    if (alpha <= 0) return false
    // `FallingParticle.PositionAtTime`（`:236-242`）：`maxDuration` 取 spewer 的 1000，不是这颗粒子自己的寿命。
    const k = sinceStart / FOUNTAIN_PARTICLE_DURATION_MAX
    out.x = this.#startX[slot]! + this.#velocityX[slot]! * k
    out.y = this.#startY[slot]! + (this.#velocityY[slot]! + (PARTICLE_GRAVITY * duration * progress) / FOUNTAIN_PARTICLE_DURATION_MAX) * k
    out.scale = fountainParticleScaleAtProgress(this.#endScale[slot]!, progress)
    out.alpha = alpha
    out.angleRad = fountainParticleAngleAtProgressRad(this.#startAngle[slot]!, this.#endAngle[slot]!, progress)
    return true
  }

  /** 现存的全部出生记录（槽的顺序，只给测试读；调用时才分配）。 */
  records(): CursorParticleRecord[] {
    const out: CursorParticleRecord[] = []
    for (let i = 0; i < this.capacity; i++) {
      if (this.#duration[i] === 0) continue
      out.push({
        startTimeMs: this.#startTime[i]!,
        startX: this.#startX[i]!,
        startY: this.#startY[i]!,
        velocityX: this.#velocityX[i]!,
        velocityY: this.#velocityY[i]!,
        durationMs: this.#duration[i]!,
        startAngleRad: this.#startAngle[i]!,
        endAngleRad: this.#endAngle[i]!,
        endScale: this.#endScale[i]!,
      })
    }
    return out
  }
}

/** 滑条的粒子相关状态（`OsuSliderState` 的子集）。 */
export interface KiaiSliderLike {
  readonly startTime: number
  readonly endTime: number
  /** 官方 `DrawableSlider.Tracking`。 */
  readonly tracking: boolean
}

/** 转盘的粒子相关状态（`OsuSpinnerState` 的子集）。 */
export interface KiaiSpinnerLike {
  readonly startTime: number
  readonly endTime: number
  readonly judged: boolean
}

/** 官方 `HitObject.control_point_leniency`（`HitObject.cs:37`）：`Kiai` 在开始时刻 + 1 ms 取效果点（`:158`）。 */
const HIT_OBJECT_CONTROL_POINT_LENIENCY_MS = 1

/**
 * 官方 kiai 路的激活条件（`LegacyCursorParticles.cs:76-103`）：当前时刻在 kiai 内（`EffectPointAt(Time.Current).KiaiMode`，只是为了少遍历存活物件的优化，也是门），
 * 且有一个存活物件满足 `isTracking`：物件自己在 kiai 里（`HitObject.Kiai`，开始时刻 + 1 ms 的效果点）并且是正在跟随的滑条（`Tracking`）或正在被转的转盘（`RotationTracker.Tracking`：
 * 没出结果、开始之后结束之前、按着键，`DrawableSpinner.cs:280`，同 `OsuPlayfieldRenderer` 里内置转盘读的那一条）。
 * 滑条只要没过结束时刻就算存活（官方的存活期更宽，但 `Tracking` 在结束之后很快就落下）。不分配。
 */
export function cursorParticleKiaiActive(
  controlPoints: ControlPointInfo,
  timeMs: number,
  sliders: readonly KiaiSliderLike[],
  spinners: readonly KiaiSpinnerLike[],
  cursorDown: boolean,
): boolean {
  if (!controlPoints.effectPointAt(timeMs).kiaiMode) return false
  for (let i = 0; i < sliders.length; i++) {
    const s = sliders[i]!
    if (!s.tracking || timeMs > s.endTime) continue
    if (controlPoints.effectPointAt(s.startTime + HIT_OBJECT_CONTROL_POINT_LENIENCY_MS).kiaiMode) return true
  }
  if (!cursorDown) return false
  for (let i = 0; i < spinners.length; i++) {
    const s = spinners[i]!
    if (s.judged || timeMs < s.startTime || timeMs >= s.endTime) continue
    if (controlPoints.effectPointAt(s.startTime + HIT_OBJECT_CONTROL_POINT_LENIENCY_MS).kiaiMode) return true
  }
  return false
}

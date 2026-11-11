// 05c：游玩内 kiai 星幕喷泉的逻辑核。不碰 Pixi、DOM、计时器：时间（谱面时钟）、随机数、控制点都从参数注入，node 里直接单测。
//
// 三个官方文件的 TypeScript 移植，全部来自 `$OW_REF_ROOT/osu` @ `pinned-b11b274d`：
//   - `osu.Game/Screens/Play/KiaiGameplayFountains.cs`：左右各一座（X = ±75）、触发（`Update`，:51-66）、`Shoot`（:68-74）、
//     游玩版的喷泉参数（`GameplayStarFountainSpewer`，:76-96：ShootDuration 400、perSecond 180、横向初速 = 方向 × RNG.NextSingle(450, 600)，不随发射时间衰减）；
//   - `osu.Game/Screens/Menu/StarFountain.cs`：`StarFountainSpewer` 的粒子（:69-80：起点 (0, 50)、寿命 [300, 1000)、起止自转角、终点缩放、纵向初速）、
//     `Shoot` 开关窗口（:92-101）；
//   - `osu.Game/Graphics/ParticleSpewer.cs`：按 `perSecond` 追帧生成粒子（:63-109）、每帧按时刻求值（:152-184）、环形缓冲容量 `perSecond × ceil(maxDuration / 1000)`（:45）。
//
// 粒子的运动学（位置 / 缩放 / 透明度 / 自转角）直接复用 `menu/menuKiai.ts` 里主菜单喷泉那一套纯函数——游玩版与菜单版的粒子行为同一套，只有发射参数不同。
//
// 时间：全部是谱面时钟（官方挂在 `GameplayClockContainer` 之下，`Time.Current` 是游玩时钟）。暂停时钟不走，窗口与粒子一起定格；回放往回 seek 留下的「未来粒子」不画（`ParticleSpewer.cs:161-163`）。

import type { ControlPointInfo } from '../../beatmap/controlPoints.ts'
import {
  FOUNTAIN_PARTICLE_DURATION_MAX,
  FOUNTAIN_PARTICLE_DURATION_MIN,
  FOUNTAIN_START_POSITION_X,
  FOUNTAIN_START_POSITION_Y,
  INITIAL_FOUNTAIN_TRIGGER_STATE,
  fountainParticleAlphaAtProgress,
  fountainParticleAngleAtProgressRad,
  fountainParticleEndAngleRad,
  fountainParticlePositionAtProgress,
  fountainParticleScaleAtProgress,
  fountainParticleStartAngleRad,
  fountainParticleVelocityY,
  stepFountainTrigger,
  type FountainDirection,
  type FountainTriggerState,
} from '../menu/menuKiai.ts'

/** 官方左座 `X = 75`（Anchor.BottomLeft）/ 右座 `X = -75`（Anchor.BottomRight），`KiaiGameplayFountains.cs:37、:43`。 */
export const GAMEPLAY_FOUNTAIN_X_ANCHOR = 75
/** 官方 `ShootDuration => 400`（`KiaiGameplayFountains.cs:82`，毫秒）。 */
export const GAMEPLAY_FOUNTAIN_SHOOT_DURATION_MS = 400
/** 官方 `base(perSecond: 180)`（`KiaiGameplayFountains.cs:85`）。 */
export const GAMEPLAY_FOUNTAIN_PER_SECOND = 180
/** 官方 `x_velocity_from_direction = 450`、`x_velocity_to_direction = 600`（`KiaiGameplayFountains.cs:91-92`）：横向初速的绝对值在 `[450, 600)` 内均匀随机。 */
export const GAMEPLAY_FOUNTAIN_X_VELOCITY_MIN = 450
export const GAMEPLAY_FOUNTAIN_X_VELOCITY_MAX = 600

/** 官方粒子环形缓冲容量：`perSecond * (int)Math.Ceiling(maxDuration / 1000)`（`ParticleSpewer.cs:45`，`maxDuration` 是 `particle_duration_max = 1000`）。 */
const PARTICLE_CAPACITY = GAMEPLAY_FOUNTAIN_PER_SECOND * Math.ceil(FOUNTAIN_PARTICLE_DURATION_MAX / 1000)
const TIME_BETWEEN_SPAWNS_MS = 1000 / GAMEPLAY_FOUNTAIN_PER_SECOND

/** 一颗粒子的出生记录（官方 `FallingParticle` 的字段，`ParticleSpewer.cs:220-228`；起点恒为 (0, 50)）。 */
export interface FountainParticleRecord {
  readonly startTimeMs: number
  readonly durationMs: number
  readonly velocityX: number
  readonly velocityY: number
  readonly endScale: number
  readonly startAngleRad: number
  readonly endAngleRad: number
}

/** 一颗粒子在某一时刻的画面状态，坐标相对喷泉原点（Pixi / 屏幕坐标：x 向右、y 向下）。 */
export interface FountainParticleView {
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly alpha: number
  readonly angleRad: number
}

/**
 * 官方 `ParticleSpewer` + `StarFountainSpewer` + `GameplayStarFountainSpewer` 的合并：
 * `shoot` 打开一个 400 ms 的生成窗口（`Active`），窗口里每帧按 180 颗/秒追帧生成粒子；横向初速 = 发射方向 × `[450, 600)` 随机。
 */
export class GameplayFountainSpewer {
  readonly #rng: () => number
  readonly #particles: Array<FountainParticleRecord | null> = new Array<FountainParticleRecord | null>(PARTICLE_CAPACITY).fill(null)
  #index = 0
  #active = false
  #activeUntilMs = 0
  #lastParticleAdded: number | null = null
  #lastShootDirection: FountainDirection = 0

  constructor(rng: () => number = Math.random) {
    this.#rng = rng
  }

  /**
   * 官方 `StarFountainSpewer.Shoot`（`StarFountain.cs:92-101`）：`Active = true`（只有从假变真时才把「上一颗生成时刻」清空，`ParticleSpewer.cs:55-60`），
   * 取消并重排「关闭」——窗口顺延到本次发射 + 400 ms；记下方向。
   */
  shoot(direction: FountainDirection, nowMs: number): void {
    if (!this.#active) {
      this.#active = true
      this.#lastParticleAdded = null
    }
    this.#activeUntilMs = nowMs + GAMEPLAY_FOUNTAIN_SHOOT_DURATION_MS
    this.#lastShootDirection = direction
  }

  /** 每帧调用一次（官方 `ParticleSpewer.Update`，`:63-96`）。 */
  update(nowMs: number): void {
    // 调度器先于 Update 执行：到点的「关闭」这一帧就已经生效，不再生成。
    if (this.#active && nowMs >= this.#activeUntilMs) this.#active = false
    if (!this.#active) return

    if (this.#lastParticleAdded === null) {
      this.#lastParticleAdded = nowMs
      this.#spawn()
      return
    }

    const timeElapsed = nowMs - this.#lastParticleAdded
    // 隔了太久（含往回 seek）：只生成一颗，不追补。
    if (Math.abs(timeElapsed) > FOUNTAIN_PARTICLE_DURATION_MAX) {
      this.#lastParticleAdded = nowMs
      this.#spawn()
      return
    }
    // 官方是 `i < timeElapsed / timeBetweenSpawns`：有一点点正的间隔就会生成一颗（所以会比帧时刻略微提前）。
    for (let i = 0; i < timeElapsed / TIME_BETWEEN_SPAWNS_MS; i++) {
      this.#lastParticleAdded += TIME_BETWEEN_SPAWNS_MS
      this.#spawn()
    }
  }

  /** 官方 `StarFountainSpewer.CreateParticle`（`StarFountain.cs:69-80`），字段取值顺序与官方对象初始化器一致。 */
  #spawn(): void {
    const rng = this.#rng
    const durationMs = FOUNTAIN_PARTICLE_DURATION_MIN + rng() * (FOUNTAIN_PARTICLE_DURATION_MAX - FOUNTAIN_PARTICLE_DURATION_MIN)
    const startAngleRad = fountainParticleStartAngleRad(rng)
    const endAngleRad = fountainParticleEndAngleRad(rng)
    const endScale = 2.2 + (rng() * 2 * 0.4 - 0.4)
    const velocityX = this.#lastShootDirection * (GAMEPLAY_FOUNTAIN_X_VELOCITY_MIN + rng() * (GAMEPLAY_FOUNTAIN_X_VELOCITY_MAX - GAMEPLAY_FOUNTAIN_X_VELOCITY_MIN))
    const velocityY = fountainParticleVelocityY(rng)
    this.#particles[this.#index] = {
      startTimeMs: this.#lastParticleAdded!,
      durationMs,
      velocityX,
      velocityY,
      endScale,
      startAngleRad,
      endAngleRad,
    }
    this.#index = (this.#index + 1) % PARTICLE_CAPACITY
  }

  /** 缓冲里现存的全部出生记录（环形缓冲的存储顺序）。 */
  particleRecords(): readonly FountainParticleRecord[] {
    return this.#particles.filter((p): p is FountainParticleRecord => p !== null)
  }

  /** 某一时刻要画的粒子（官方 `Blit` 的逐粒子求值，`ParticleSpewer.cs:154-183`）：起点之前（未来粒子）与寿命终点之后（alpha ≤ 0）的不画。 */
  visible(nowMs: number): FountainParticleView[] {
    const out: FountainParticleView[] = []
    for (const p of this.#particles) {
      if (p === null || p.durationMs === 0) continue
      const timeSinceStart = nowMs - p.startTimeMs
      if (timeSinceStart < 0) continue
      const progress = Math.min(1, Math.max(0, timeSinceStart / p.durationMs))
      const alpha = fountainParticleAlphaAtProgress(progress)
      if (alpha <= 0) continue
      const { dx, dy } = fountainParticlePositionAtProgress(p.velocityX, p.velocityY, p.durationMs, progress)
      out.push({
        x: dx + FOUNTAIN_START_POSITION_X,
        y: dy + FOUNTAIN_START_POSITION_Y,
        scale: fountainParticleScaleAtProgress(p.endScale, progress),
        alpha,
        angleRad: fountainParticleAngleAtProgressRad(p.startAngleRad, p.endAngleRad, progress),
      })
    }
    return out
  }
}

export interface GameplayFountainFrame {
  /** 当前谱面时间（游玩时钟，毫秒）。 */
  readonly trackTimeMs: number
  /** 游玩时钟是否在走（官方 `BeatSyncSource.Clock.IsRunning`）：暂停时为假。 */
  readonly clockRunning: boolean
  /** 设置 `starFountains`（官方 `kiaiStarFountains.Value`）。 */
  readonly enabled: boolean
}

export interface GameplayFountainSprite {
  readonly side: 'left' | 'right'
  readonly x: number
  readonly y: number
  readonly scale: number
  readonly alpha: number
  readonly angleRad: number
}

export interface GameplayKiaiFountainsCoreOptions {
  /** 当前游玩谱面的控制点（kiai 区间的来源）。 */
  readonly controlPoints: ControlPointInfo
  readonly rng?: () => number
  /** 每次发射（左右同时算一次）调用一次，参数是发射时的谱面时间。官方 `Shoot()` 在这里同时调 `sounds.Play()`。 */
  readonly onShoot?: (trackTimeMs: number) => void
}

/** 官方 `KiaiGameplayFountains`：触发判定 + 左右两座喷泉的粒子系统。 */
export class GameplayKiaiFountainsCore {
  readonly #controlPoints: ControlPointInfo
  readonly #onShoot: ((trackTimeMs: number) => void) | undefined
  #trigger: FountainTriggerState = INITIAL_FOUNTAIN_TRIGGER_STATE
  readonly spewers: { readonly left: GameplayFountainSpewer; readonly right: GameplayFountainSpewer }

  constructor(options: GameplayKiaiFountainsCoreOptions) {
    this.#controlPoints = options.controlPoints
    this.#onShoot = options.onShoot
    const rng = options.rng ?? Math.random
    this.spewers = { left: new GameplayFountainSpewer(rng), right: new GameplayFountainSpewer(rng) }
  }

  /** 每帧调用一次。返回这一帧是否发射。 */
  update(frame: GameplayFountainFrame): boolean {
    const t = frame.trackTimeMs
    let shot = false
    // 官方 `Update`（`KiaiGameplayFountains.cs:55`）：设置关时整个触发判定直接返回，连「已触发」都不更新；两座喷泉自己的 Update 照常跑。
    if (frame.enabled) {
      // 官方 `BeatSyncedContainer.Update`（:95、:115-123）：时钟没在走时效果点是默认的（非 kiai），「已触发」随之被清掉。
      const effectPoint = this.#controlPoints.effectPointAt(t)
      const step = stepFountainTrigger(this.#trigger, frame.clockRunning && effectPoint.kiaiMode, t, effectPoint.time)
      this.#trigger = step.state
      if (step.shouldShoot) {
        // 官方 `Shoot()`（:68-74）：左 Shoot(1)、右 Shoot(-1)，固定向内，不随机。
        this.spewers.left.shoot(1, t)
        this.spewers.right.shoot(-1, t)
        this.#onShoot?.(t)
        shot = true
      }
    }
    this.spewers.left.update(t)
    this.spewers.right.update(t)
    return shot
  }

  /**
   * 某一时刻要画的全部粒子，坐标是屏幕（画布）坐标。左座原点在 `(75, 画布高)`、右座在 `(画布宽 − 75, 画布高)`：贴画布底部左右角向内缩 75
   * （`Anchor/Origin = BottomLeft/BottomRight`，`X = ±75`；与主菜单喷泉同一约定：粒子系统的原点取在锚点上，起点 (0, 50) 在它下方）。
   */
  sprites(nowMs: number, size: { readonly width: number; readonly height: number }): GameplayFountainSprite[] {
    const out: GameplayFountainSprite[] = []
    for (const p of this.spewers.left.visible(nowMs)) out.push({ side: 'left', x: GAMEPLAY_FOUNTAIN_X_ANCHOR + p.x, y: size.height + p.y, scale: p.scale, alpha: p.alpha, angleRad: p.angleRad })
    for (const p of this.spewers.right.visible(nowMs)) out.push({ side: 'right', x: size.width - GAMEPLAY_FOUNTAIN_X_ANCHOR + p.x, y: size.height + p.y, scale: p.scale, alpha: p.alpha, angleRad: p.angleRad })
    return out
  }
}

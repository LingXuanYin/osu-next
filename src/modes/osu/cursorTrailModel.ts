// 拖尾片的环形缓冲（17c 段 A）。照 osu.Game.Rulesets.Osu/UI/Cursor/CursorTrail.cs 的 AddTrail（:179-216）与
// addPart（:218-226）逐分支移植；间距公式与透明度公式在 cursorVisuals.ts。
//
// 与官方不同、有意为之的地方：
//   - 容量 2048（:30）构造时一次分配好；addPosition 与遍历都不分配对象，遍历用回调。
//   - 每片只记出生时刻（毫秒）。官方记的是「完全淡掉的时刻」，即出生 + 1 个 FadeDuration（:221），
//     并且要靠 resetTime（:146-158）定期把 float 时间游标拉回 0。那是 float 精度的权宜之计，
//     JS 的 double 不需要，所以不移植。
//   - 间距不大于 0 时，官方的 `for (d = interval; d < stopAt; d += interval)`（:204）会死循环。这里不插片，
//     只把 lastPosition 挪到新点。
//   - 只遍历活着的片：片龄在 [0, TRAIL_PART_LIFETIME_MS) 之间。官方 CPU 端要到 600 ms 才剔除
//     （CursorTrail.cs:318-319），300 至 600 ms 之间的透明度由着色器决定，着色器不在树里。
//     出生在「现在」之后的片（倒带）不算活着；官方倒带后怎么显示同样取决于着色器，这里先不显示。
//   - AvoidDrawingNearCursor 与 InterpolateMovements 取 Argon 的值。ArgonCursorTrail.cs 没有覆盖它们，
//     就是基类的默认值：AvoidDrawingNearCursor = false（CursorTrail.cs:166），InterpolateMovements = true（:163）。
//     这两个、片寿命与间距乘数是构造参数，缺省就是 Argon 的值；39g 的旧版拖尾（LegacyCursorTrail.cs:66-72）用别的值。
import { ARGON_TRAIL_INTERVAL_MULTIPLIER, TRAIL_PART_LIFETIME_MS, trailIntervalPx } from './cursorVisuals.ts'
import { InputResampler } from './inputResampler.ts'

/** 官方 max_sprites（CursorTrail.cs:30）。 */
export const CURSOR_TRAIL_CAPACITY = 2048

/** 遍历活着的片时的回调：位置、片龄（毫秒）与出生时的缩放。 */
export type TrailPartVisitor = (x: number, y: number, ageMs: number, scaleX: number, scaleY: number) => void

export class CursorTrailModel {
  private readonly partX = new Float64Array(CURSOR_TRAIL_CAPACITY)
  private readonly partY = new Float64Array(CURSOR_TRAIL_CAPACITY)
  private readonly bornMs = new Float64Array(CURSOR_TRAIL_CAPACITY)
  private readonly partScaleX = new Float64Array(CURSOR_TRAIL_CAPACITY)
  private readonly partScaleY = new Float64Array(CURSOR_TRAIL_CAPACITY)
  /** 下一片写入的位置（环形）。 */
  private nextIndex = 0
  /** 已写入过的片数，上限为容量。 */
  private count = 0

  private resampler = new InputResampler()
  /** 官方 lastPosition.HasValue（:185）。 */
  private started = false
  private lastX = 0
  private lastY = 0

  /** 光标缩放的 X 分量，默认 1（CursorTrail.cs:52）。只影响之后的间距。 */
  private cursorScaleX = 1
  private readonly textureDisplayWidthPx: number
  private readonly lifetimeMs: number
  private readonly interpolate: boolean
  private readonly avoidDrawingNearCursor: boolean
  private intervalMultiplier: number

  /**
   * @param options.textureDisplayWidthPx 拖尾贴图的显示宽度（osu 像素），官方 Texture.DisplayWidth（:201）。
   * @param options.lifetimeMs 片寿命，官方 FadeDuration（:129），缺省 300。
   * @param options.interpolate 官方 InterpolateMovements（:163），缺省 true；false（旧版的分离拖尾）时每次 addPosition 只在这一点落一片（:211-215）。
   * @param options.avoidDrawingNearCursor 官方 AvoidDrawingNearCursor（:166），缺省 false；true 时插片停在离新点一个间距之外（:202）。
   * @param options.intervalMultiplier 官方 IntervalMultiplier（:165）的初值，缺省 Argon 的 0.4；可用 `setIntervalMultiplier` 改（旧版随光标尺寸设置变）。
   */
  constructor(options: {
    readonly textureDisplayWidthPx: number
    readonly lifetimeMs?: number
    readonly interpolate?: boolean
    readonly avoidDrawingNearCursor?: boolean
    readonly intervalMultiplier?: number
  }) {
    this.textureDisplayWidthPx = options.textureDisplayWidthPx
    this.lifetimeMs = options.lifetimeMs ?? TRAIL_PART_LIFETIME_MS
    this.interpolate = options.interpolate ?? true
    this.avoidDrawingNearCursor = options.avoidDrawingNearCursor ?? false
    this.intervalMultiplier = options.intervalMultiplier ?? ARGON_TRAIL_INTERVAL_MULTIPLIER
  }

  /** 设置间距乘数（官方 IntervalMultiplier，CursorTrail.cs:165）。 */
  setIntervalMultiplier(multiplier: number): void {
    this.intervalMultiplier = multiplier
  }

  /** 设置光标缩放的 X 分量（官方 CursorScale，CursorTrail.cs:54-62）。 */
  setCursorScaleX(scaleX: number): void {
    this.cursorScaleX = scaleX
  }

  /**
   * 加入一个指针位置（官方 AddTrail，CursorTrail.cs:179-216）。
   * 坐标在拖尾的局部坐标系里（官方先 ToLocalSpace，:181）。
   * partScaleX、partScaleY 是这一批新片的缩放（官方 NewPartScale，:40、:222），由调用方传入。
   * 首点只作为起点，不插片（:185-190）。
   */
  addPosition(x: number, y: number, nowMs: number, partScaleX: number, partScaleY: number): void {
    if (!this.interpolate) {
      // :211-215 不插值：lastPosition = position，只在这一点落一片
      this.lastX = x
      this.lastY = y
      this.addPart(x, y, nowMs, partScaleX, partScaleY)
      return
    }
    // 首点也要喂给重采样器（:188），返回值在首点时不用
    const points = this.resampler.addPosition(x, y)
    if (!this.started) {
      this.started = true
      this.lastX = x
      this.lastY = y
      return
    }

    const interval = trailIntervalPx(this.textureDisplayWidthPx, this.cursorScaleX, this.intervalMultiplier) // :201
    for (let i = 0; i < points.length; i++) {
      const p = points[i]
      if (p === undefined) continue

      // :196-199 上一片到新点的一段
      const pos1X = this.lastX
      const pos1Y = this.lastY
      const diffX = p.x - pos1X
      const diffY = p.y - pos1Y
      if (!(interval > 0)) {
        // 官方这里会死循环（:204 的 d += 0）。不插片，直接把 lastPosition 挪到新点。
        this.lastX = p.x
        this.lastY = p.y
        continue
      }
      const distance = Math.sqrt(diffX * diffX + diffY * diffY)
      const dirX = diffX / distance
      const dirY = diffY / distance

      // :202 stopAt = distance − (AvoidDrawingNearCursor ? interval : 0)，Argon 为 false
      const stopAt = distance - (this.avoidDrawingNearCursor ? interval : 0)
      // :204-208 沿线段从上一片起每隔 interval 插一片（相对线段起点 pos1 计算，lastPosition 随之前进）
      for (let d = interval; d < stopAt; d += interval) {
        this.lastX = pos1X + dirX * d
        this.lastY = pos1Y + dirY * d
        this.addPart(this.lastX, this.lastY, nowMs, partScaleX, partScaleY)
      }
    }
  }

  /**
   * 遍历活着的片（片龄在 [0, TRAIL_PART_LIFETIME_MS) 之间），从最旧的到最新的。
   * 回调拿到的全是数，遍历本身不分配对象。
   */
  forEachLivePart(nowMs: number, visit: TrailPartVisitor): void {
    const oldest = (this.nextIndex - this.count + CURSOR_TRAIL_CAPACITY) % CURSOR_TRAIL_CAPACITY
    for (let k = 0; k < this.count; k++) {
      const i = (oldest + k) % CURSOR_TRAIL_CAPACITY
      const ageMs = nowMs - this.bornMs[i]
      if (ageMs < 0 || ageMs >= this.lifetimeMs) continue
      visit(this.partX[i], this.partY[i], ageMs, this.partScaleX[i], this.partScaleY[i])
    }
  }

  /**
   * 17c 段 B：游玩时间被 seek（倒带或大幅跳进）之后清空：已有的片全丢，重采样器重置，下一个点重新当作起点。
   * 官方没有这一步（官方拖尾走自己的墙钟，不随游玩时间 seek）；本仓的回放有 seek，片的出生时刻是墙钟，不清空的话旧位置的片会与新位置连起来。
   * 不重新分配大数组：只把计数清零。
   */
  clear(): void {
    this.nextIndex = 0
    this.count = 0
    this.resampler = new InputResampler()
    this.started = false
  }

  /** 官方 addPart（CursorTrail.cs:218-226）：写入当前位置，环形前进，满了覆盖最旧的。 */
  private addPart(x: number, y: number, nowMs: number, scaleX: number, scaleY: number): void {
    const i = this.nextIndex
    this.partX[i] = x
    this.partY[i] = y
    this.bornMs[i] = nowMs
    this.partScaleX[i] = scaleX
    this.partScaleY[i] = scaleY
    this.nextIndex = (i + 1) % CURSOR_TRAIL_CAPACITY
    if (this.count < CURSOR_TRAIL_CAPACITY) this.count++
  }
}

// 22h-2：osu! FL 的两件专属的事（纯逻辑，不 import pixi）：滑条跟踪时的变暗，与光斑跟随光标。
//
// 出处（`pinned-b11b274d`，`git show` 回源核过）：
//   - 变暗：`OsuModFlashlight.cs:68-72`，`FlashlightDim = Time.Current >= StartTime && Tracking ? 0.8f : 0.0f`，
//     由每条滑条的 `OnUpdate`（`:51-52`）调用。**多条滑条同时存活时是"最早开始的那条说了算"**——见下面
//     `OsuFlashlightDimPicker` 的推导（22h-4 回源改正：原先写成"最后一条覆盖前面"，方向反了）。
//   - 跟随：`:74-83`，每次鼠标移动 `pos += (dest − pos)·Out(min(|ElapsedFrameTime|, delay)/delay)`；步进函数是
//     `visibility.ts` 的 `osuFlashlightFollowStep`，本文件只管状态。
//     **对每个样本都是这一个公式，第一次也一样，没有"第一个样本直接落位"的分支**（22h-4 第一段审查）：
//     官方 `Flashlight.FlashlightPosition` 的字段初值是 `(0, 0)`（`ModFlashlight.cs:184`），构造函数不设置它
//     （`OsuModFlashlight.cs:59-66` 只设 `FlashlightSize` 与 `FlashlightSmoothness`），第一次 `OnMouseMove`
//     （`:74-83`）就从 `(0, 0)` 起步走第一步。所以一次指针事件都还没有时官方洞心在覆盖层左上角，
//     有了第一个样本之后也只是从那里按公式走一步，不会直接落在光标上。
//   - `ElapsedFrameTime` 是**游玩时间**的帧间增量，不是墙钟（22h-4 第一段审查，更正第一阶段 §3.5 末句）：
//     FL 挂在 `DrawableRuleset.Overlays`（`ModFlashlight.cs:93`），`Overlays` 在 `FrameStabilityContainer` 里
//     （`DrawableRuleset.cs:177-188`），后者把子树的 `Clock` 设成自己（`FrameStabilityContainer.cs:104`），
//     用 `manualClock` 推进再 `framedClock.ProcessFrame()`（`:195-205`），暂停时整棵子树不更新（`:134-139`）。
//     所以它随倍速缩放、暂停时为 0、回退（seek 向后）时为负（公式里取绝对值，`OsuModFlashlight.cs:80`）。
//     本仓的对应量见 `osuFlashlightElapsedFrameMs`。

import { osuFlashlightFollowStep } from '../../mods/visibility.ts'

/** `OsuModFlashlight.cs:71` 的 `0.8f`。 */
export const OSU_FLASHLIGHT_TRACKING_DIM = 0.8

/** 一条滑条给 FL 的 dim 值。 */
export function osuFlashlightSliderDim(trackTimeMs: number, sliderStartMs: number, tracking: boolean): number {
  return trackTimeMs >= sliderStartMs && tracking ? OSU_FLASHLIGHT_TRACKING_DIM : 0
}

/**
 * 还没有任何指针事件、`OsuRuleset.cursorPositionAt()` 返回 `null` 时，洞心落在**覆盖层左上角**。
 *
 * 官方依据（逐层）：洞心存的是 `Flashlight.FlashlightPosition`（`ModFlashlight.cs:184`，字段初值
 * `Vector2.Zero`）；绘制时 `Vector2Extensions.Transform(FlashlightPosition, DrawInfo.Matrix)`
 * （`:265`）——`Flashlight` 填满 FL 所在的覆盖容器（外面只包了一层 `Padding = -1` 的容器，`ModFlashlight.cs:93-102`），
 * 其父变换没有平移与缩放，所以 `(0,0)` 就是屏幕左上角。构造与 `LoadComplete` 都只动尺寸
 * （`OsuModFlashlight.cs:64-65`、`ModFlashlight.cs:143-156`），不设位置。
 *
 * 本仓单位：覆盖层 = 整个画布，洞心直接用画布像素 `(0, 0)`。
 */
export const OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS = Object.freeze({ x: 0, y: 0 })

/** osu! playfield 中心（osu!pixel，512×384 的一半）。22h-2 的推断默认值，22h-4 起只在测试里当对照保留。 */
export const OSU_PLAYFIELD_CENTRE = { x: 256, y: 192 } as const

/**
 * FL 读到的 `ElapsedFrameTime`（毫秒）：**游玩时间**（`trackTimeMs`）的帧间增量，带符号。
 *
 * - 第一帧没有上一帧：0。
 * - 暂停：`trackTimeMs` 不前进，增量为 0——与官方暂停时整棵子树不更新（`FrameStabilityContainer.cs:134-139`）一致，洞心一动不动。
 * - 倍速：`trackTimeMs` 本来就按倍速前进，增量随之缩放（官方 `manualClock` 的时间同样是游玩时间）。
 * - 回退（seek 向后）：负值；`osuFlashlightFollowStep` 取绝对值（`OsuModFlashlight.cs:80` 的 `Math.Abs`），所以和向前同样走一步。
 *
 * 纯函数，不读时钟：墙钟的帧间隔在游玩里不是官方 FL 看到的量。
 */
export function osuFlashlightElapsedFrameMs(previousTrackTimeMs: number | null, trackTimeMs: number): number {
  return previousTrackTimeMs === null ? 0 : trackTimeMs - previousTrackTimeMs
}

/** FL 光斑中心的跟随状态（osu!pixel）。 */
export class OsuFlashlightFollower {
  x = 0
  y = 0
  private initialised = false

  /** 是否已经收到过至少一个光标样本（诊断用）。为假时调用方用 `OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS`（官方左上角）。 */
  get hasPosition(): boolean {
    return this.initialised
  }

  /**
   * 每帧一次。`destX/destY` 是光标此刻的位置（`OsuRuleset.cursorPositionAt`），没有时传 null；`elapsedFrameMs` 是调用方注入的
   * 游玩时间帧间增量（`osuFlashlightElapsedFrameMs`；为了测试确定，时间由调用方给，不在公式里读）。
   *
   * `originX/originY`：官方初值 `(0, 0)`（覆盖层左上角）换算进 osu!pixel 的位置，由渲染器用 `PlayfieldTransform.toOsuPixel(0, 0)` 给；
   * **只在第一个样本到来的这一帧用**，用来当第一步的起点，之后的帧忽略。第一步和其余各步是同一个公式，没有"直接落在光标上"的分支。
   */
  step(destX: number | null, destY: number | null, elapsedFrameMs: number, followDelayMs: number, originX: number, originY: number): void {
    if (destX === null || destY === null) return
    if (!this.initialised) {
      this.x = originX
      this.y = originY
      this.initialised = true
    }
    this.x = osuFlashlightFollowStep(this.x, destX, elapsedFrameMs, followDelayMs)
    this.y = osuFlashlightFollowStep(this.y, destY, elapsedFrameMs, followDelayMs)
  }
}

/**
 * 本帧洞心（画布像素）：有光标位置就用跟随状态换算出来的点，一次指针事件都还没有就用官方初值（覆盖层左上角）。
 * 渲染器每帧调一次；`toCanvas` 由调用方给（osu!pixel → 画布像素，即 `PlayfieldTransform.toCanvas`），本函数不依赖 pixi。
 */
export function osuFlashlightCentreCanvas(follower: OsuFlashlightFollower, toCanvas: (x: number, y: number) => { x: number; y: number }): { x: number; y: number } {
  return follower.hasPosition ? toCanvas(follower.x, follower.y) : OSU_FLASHLIGHT_INITIAL_CENTRE_CANVAS
}

/**
 * 一帧内"哪条存活滑条的 dim 说了算"（22h-4 回源改正）。
 *
 * 官方的调用链：
 *   - 每条 `DrawableSlider` 的 `OnUpdate`（`OsuModFlashlight.cs:51-52` → `:68-72`）写一次
 *     `FlashlightDim = Time.Current >= StartTime && Tracking ? 0.8f : 0f`——**已开始但未按下**时写的是 0；
 *   - `HitObjectContainer` 的排序器把**开始更晚的物件排在前面**（`HitObjectContainer.cs:185`
 *     `y.StartTime.CompareTo(x.StartTime)`；同一个 `Compare` 也决定绘制顺序，先画的就是开始最晚的那个），
 *     框架按同一个顺序逐个 update（`CompositeDrawable.cs:935-937` 的 `aliveInternalChildren` 正序）；
 *   - 于是**最后写入**的是开始最早的存活滑条，`FlashlightDim` 由它决定。
 *
 * 早于它的滑条已经离开 `aliveInternalChildren`（`DrawableHitObject` 的移除会走 `OnUpdate -=`，
 * `OsuModFlashlight.cs:51-52` 挂的就是这条），不会参与；比它晚开始的滑条先写、被它覆盖。
 *
 * 没有存活滑条时本仓给 0（官方 `FlashlightDim` 停在最后一次写入的值——最后一条滑条消失那一帧它还是
 * `tracking=false` 写下的 0，除非滑条在跟踪状态中被移除；那是残留状态，不照搬，见报告）。
 */
export class OsuFlashlightDimPicker {
  private source: number | null = null
  private value = 0

  /** 每帧开始前调一次。不分配。 */
  reset(): void {
    this.source = null
    this.value = 0
  }

  /** 报告一条**存活**滑条：它的开始时刻与它这一帧写下的 dim。同开始时刻时先报的那条赢（与官方 `CompareReverseChildID` 一致）。 */
  offer(sliderStartMs: number, dim: number): void {
    if (this.source !== null && sliderStartMs >= this.source) return
    this.source = sliderStartMs
    this.value = dim
  }

  /** 本帧的 dim。没有存活滑条时为 0。 */
  get current(): number {
    return this.value
  }

  /** 参与决定的滑条开始时刻（诊断用）；没有存活滑条时为 null。 */
  get currentSourceMs(): number | null {
    return this.source
  }
}

// 逐行移植 osu-framework 的 InputResampler（osu.Framework/Input/InputResampler.cs，参照点
// pinned-framework-2026.629.0）。拖尾用它把指针采样点整理成「相关节点」，再沿线段插片（CursorTrail.cs:192）。
//
// 有意照实保留、不「修」的地方：
//   - 带小数的坐标当原始输入（:47-59）：X 出现小数的那一次只置位 isRawInput，本次仍走常规分支（:61-90）；
//     之后每次都原样返回、不做任何重采样。官方传进来的是拖尾局部坐标（CursorTrail.cs:181 的 ToLocalSpace），
//     按浮点运算的结果推断它几乎总带小数，所以在真实指针上这一支几乎总会走到（推断，未在真实指针数据上量过）。
//   - 官方是 float（单精度），这里是 double。0.7、10、2、1 这些阈值在边界上的结果可能与官方差一个 ulp。
//   - 返回的是同一个数组（:30、:39），只在下一次调用前有效。点对象也复用，调用本身不分配。
import type { Vec2 } from '../../storyboard/types.ts'

export class InputResampler {
  /** 官方 ResampleRawInput（:28），默认 false。 */
  resampleRawInput = false

  /** 官方的 lastRelevantPosition 与 lastActualPosition 总是一起设置，这里合成一个标志。 */
  private started = false
  private relevantX = 0
  private relevantY = 0
  private actualX = 0
  private actualY = 0
  private isRawInput = false

  private readonly returned: Vec2[] = []
  private readonly outPoint = { x: 0, y: 0 }

  /**
   * 对一个采样点做重采样（:41-90）。返回 0 或 1 个点。
   * 返回的数组在下一次调用时被清空、覆盖，只在下一次调用前有效；需要保存的调用方要自己拷一份。
   * 坐标用 (x, y) 两个数传入，避免为每个采样点分配 Vec2。
   */
  addPosition(x: number, y: number): readonly Vec2[] {
    this.returned.length = 0

    if (!this.resampleRawInput) {
      // :47-54 带小数之后：相关点与真实点都记成这个点，原样返回
      if (this.isRawInput) {
        this.started = true
        this.relevantX = x
        this.relevantY = y
        this.actualX = x
        this.actualY = y
        return this.emit(x, y)
      }
      // :57-58 HD 判定：X 有小数就置位，且不再复位（官方同款）。这一次仍向下走常规分支。
      if (x - Math.trunc(x) !== 0) this.isRawInput = true
    }

    // :61-68 第一个点：原样返回
    if (!this.started) {
      this.started = true
      this.relevantX = x
      this.relevantY = y
      this.actualX = x
      this.actualY = y
      return this.emit(x, y)
    }

    // :70-72 距上一个相关点的距离与方向
    const dx = x - this.relevantX
    const dy = y - this.relevantY
    const distance = Math.sqrt(dx * dx + dy * dy)
    const dirX = dx / distance
    const dirY = dy / distance

    // :74-77 真实位移不足 1 px：什么都不返回，也不更新真实位置
    const rdx = x - this.actualX
    const rdy = y - this.actualY
    const realMovementDistance = Math.sqrt(rdx * rdx + rdy * rdy)
    if (realMovementDistance < 1) return this.returned

    // :79 真实位置更新（即使下面判定为不返回）
    this.actualX = x
    this.actualY = y

    // :81-84 距离不足 10 px 且沿直线运动，或距离不足 2 px：不返回。
    // 距离为 0 时方向是 NaN，比较为假，由 distance < 2 挡住（官方同样如此）。
    const dot = dirX * (rdx / realMovementDistance) + dirY * (rdy / realMovementDistance)
    if ((distance < 10 && dot > 0.7) || distance < 2) return this.returned

    // :86-89 更新相关点并返回
    this.relevantX = x
    this.relevantY = y
    return this.emit(x, y)
  }

  private emit(x: number, y: number): readonly Vec2[] {
    this.outPoint.x = x
    this.outPoint.y = y
    this.returned.push(this.outPoint)
    return this.returned
  }
}

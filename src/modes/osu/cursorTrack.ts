// 光标位置/按下状态的采样缓冲——17 号票正文"转盘子步判定使用光标采样函数而非快照"的落点，
// 同一份机制也用于滑条跟随判定（issue 只在转盘小节点名，但两者面对的是同一个架构问题：
// `advance(trackTimeMs)` 单次调用可能跨越多个真实指针采样点（低帧率/卡顿时一次 catch-up 多个
// 到期的嵌套物件），若只读"当前一次快照"，会把这些历史时刻的判定全部错误地绑定到同一个
// 瞬时光标状态上。这里改成"按需查询任意历史时刻"，`positionAt(t)` 在已知采样点之间线性插值，
// 超出已知范围则夹到最近的端点（不外推）。
//
// 不做无界增长：`trim()` 由调用方（`OsuRuleset.advance`）在每次推进后调用一次，丢弃早于
// "当前已处理到的时间"一段安全余量之前的采样——判定只会查询"已经到达但还没判定"的历史时刻，
// 不会查询任意久远的过去。

export interface CursorSample {
  readonly x: number
  readonly y: number
  readonly timeMs: number
}

interface DownInterval {
  start: number
  end: number | null // null = 仍处于按下状态
}

export class CursorTrack {
  private samples: CursorSample[] = []
  private downIntervals: DownInterval[] = []

  /** 记录一次光标位置采样（不改变按下状态）。`timeMs` 应当单调不减——若因为多个输入源交织
   *  收到一个比已知最新样本更早的时间戳，直接丢弃（避免破坏 `positionAt` 依赖的有序前提）。 */
  recordMove(x: number, y: number, timeMs: number): void {
    const last = this.samples[this.samples.length - 1]
    if (last && timeMs < last.timeMs) return
    this.samples.push({ x, y, timeMs })
  }

  recordDown(x: number, y: number, timeMs: number): void {
    this.recordMove(x, y, timeMs)
    const open = this.downIntervals[this.downIntervals.length - 1]
    if (!open || open.end !== null) this.downIntervals.push({ start: timeMs, end: null })
  }

  recordUp(x: number, y: number, timeMs: number): void {
    this.recordMove(x, y, timeMs)
    const open = this.downIntervals[this.downIntervals.length - 1]
    if (open && open.end === null) open.end = timeMs
  }

  /** 任意历史时刻的光标位置——已知采样点之间线性插值，超出范围夹到最近端点。没有任何采样时
   *  返回 null（尚未收到过任何指针事件，调用方应把它当"不在跟踪范围"处理）。 */
  positionAt(timeMs: number): { x: number; y: number } | null {
    const n = this.samples.length
    if (n === 0) return null
    const first = this.samples[0]!
    if (timeMs <= first.timeMs) return { x: first.x, y: first.y }
    const last = this.samples[n - 1]!
    if (timeMs >= last.timeMs) return { x: last.x, y: last.y }

    // 有序数组，线性扫描足够（单局游玩的采样密度不会让这里成为热点；如需要可换二分）。
    for (let i = 1; i < n; i++) {
      const b = this.samples[i]!
      if (b.timeMs < timeMs) continue
      const a = this.samples[i - 1]!
      const span = b.timeMs - a.timeMs
      const w = span < 1e-9 ? 0 : (timeMs - a.timeMs) / span
      return { x: a.x + (b.x - a.x) * w, y: a.y + (b.y - a.y) * w }
    }
    return { x: last.x, y: last.y }
  }

  /** 任意历史时刻是否处于"按下"状态（左右键/Z/X 任一，本仓不区分具体按键，见 OsuRuleset 头注释）。 */
  isDownAt(timeMs: number): boolean {
    for (const iv of this.downIntervals) {
      if (timeMs < iv.start) continue
      if (iv.end === null || timeMs <= iv.end) return true
    }
    return false
  }

  /** `(fromExclusive, toInclusive]` 区间内的采样点，按时间升序——转盘子步积分用它逐点重放，
   *  而不是只看区间两端的快照（同一条"任意历史时刻"不变量）。 */
  samplesBetween(fromExclusive: number, toInclusive: number): CursorSample[] {
    return this.samples.filter((s) => s.timeMs > fromExclusive && s.timeMs <= toInclusive)
  }

  /** 丢弃早于 `beforeMs` 的采样/已闭合的按下区间——调用方保证不会再查询这之前的时刻。 */
  trim(beforeMs: number): void {
    while (this.samples.length > 1 && this.samples[1]!.timeMs < beforeMs) this.samples.shift()
    this.downIntervals = this.downIntervals.filter((iv) => iv.end === null || iv.end >= beforeMs)
  }
}

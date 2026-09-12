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
  /** 记录顺序号，全局单调递增，`trim()` 不会重排也不会复用。转盘积分靠它标记"消费到哪了"，
   *  **不能用时间当游标**——见 `samplesAfterSeq` 的注释。 */
  readonly seq: number
}

interface DownInterval {
  start: number
  end: number | null // null = 仍处于按下状态
}

export class CursorTrack {
  private samples: CursorSample[] = []
  private downIntervals: DownInterval[] = []
  private nextSeq = 0

  /** 记录一次光标位置采样（不改变按下状态）。`timeMs` 应当单调不减——若因为多个输入源交织
   *  收到一个比已知最新样本更早的时间戳，直接丢弃（避免破坏 `positionAt` 依赖的有序前提）。 */
  recordMove(x: number, y: number, timeMs: number): void {
    const last = this.samples[this.samples.length - 1]
    if (last && timeMs < last.timeMs) return
    this.samples.push({ x, y, timeMs, seq: this.nextSeq++ })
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

  /** 尚未被消费、且发生时刻不晚于 `toInclusive` 的采样点，按记录顺序——转盘子步积分用它逐点
   *  重放，而不是只看区间两端的快照（同一条"任意历史时刻"不变量）。调用方自己保存"消费到哪个
   *  `seq`"，消费完把游标推到最后一个返回值的 `seq`。
   *
   *  ⚠️ **这里曾经是 `samplesBetween(fromExclusive, toInclusive)`，按时间开闭区间取值——那是错的。**
   *  一个采样点该不该计入，取决于**它有没有被消费过**，不取决于它落在哪个时间区间里：只要有一次
   *  `recordMove(t)` 发生在"积分已经推进到 t"**之后**，这个采样就永远落在下一个窗口的下界之外，
   *  被静默吞掉。回放通路必然踩中（`ReplayRecorder` 的 `frame.timeMs` 直接由 `action.timeMs` 派生，
   *  于是 `ReplayPlayer` 对每一帧都是先 `advance(t)` 再 `applyInput(t)`，每一个采样都精确落在
   *  窗口边界上）——2026-09-12 实测：同一局 osu! 谱面含转盘时，现场 SS / 旋转 5976°，
   *  回放 F / 旋转 0°。活体对局里同样有隐患，只是指针事件时戳与 rAF 推进时戳撞上同一个毫秒
   *  才会触发，概率低而已。⇒ 改用序号游标从根上消除这类"边界吞样本"。 */
  /** `fromInclusive` 是**固定**下界（转盘的 `startTime`），不是"上次处理到哪"——两者必须分开：
   *  固定下界表达的是官方语义"只有转盘活着的这段时间里的旋转才算数"，而"上次处理到哪"一旦用
   *  时间表达就会退化成上面说的那个吞样本 bug。2026-09-12 一度只留序号游标、把这个下界弄丢了，
   *  后果是转盘开始**之前**按住鼠标划一圈就能白拿一个 bonus tick（实测 360°/1 tick）。 */
  samplesAfterSeq(afterSeq: number, fromInclusive: number, toInclusive: number): CursorSample[] {
    return this.samples.filter((s) => s.seq > afterSeq && s.timeMs >= fromInclusive && s.timeMs <= toInclusive)
  }

  /** 丢弃早于 `beforeMs` 的采样/已闭合的按下区间——调用方保证不会再查询这之前的时刻。 */
  trim(beforeMs: number): void {
    while (this.samples.length > 1 && this.samples[1]!.timeMs < beforeMs) this.samples.shift()
    this.downIntervals = this.downIntervals.filter((iv) => iv.end === null || iv.end >= beforeMs)
  }
}

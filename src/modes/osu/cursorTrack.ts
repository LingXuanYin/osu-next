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
  /** 26c 号票：这次采样被 `OsuRuleset.applyInput` 处理（=投递）时的"投递键"——
   *  `OsuRuleset.deliveryKeyMs()` 的返回值，单调不减的运行时最大值，不是原始 `timeMs`。只供
   *  `truncateAfter()` 判断"这个样本算不算落在 seek 落点 M 的未来"用，`positionAt`/
   *  `samplesAfterSeq` 等物理积分路径继续读 `timeMs`（转盘旋转量必须用真实指针采样时刻插值，
   *  不能用投递键）。见 `truncateAfter` 头注释"旁路日志时间键不一致"一段。 */
  readonly deliveredAtMs: number
  /** 记录顺序号，全局单调递增，`trim()` 不会重排也不会复用。转盘积分靠它标记"消费到哪了"，
   *  **不能用时间当游标**——见 `samplesAfterSeq` 的注释。 */
  readonly seq: number
}

interface DownInterval {
  start: number
  end: number | null // null = 仍处于按下状态
  /** 26c 号票：`start`/`end` 对应事件被投递时的键，`truncateAfter` 用它判断区间要不要保留/
   *  截断，语义同 `CursorSample.deliveredAtMs`。 */
  startDeliveredAtMs: number
  endDeliveredAtMs: number | null
}

export class CursorTrack {
  private samples: CursorSample[] = []
  private downIntervals: DownInterval[] = []
  private nextSeq = 0

  /** 记录一次光标位置采样（不改变按下状态）。`timeMs` 应当单调不减——若因为多个输入源交织
   *  收到一个比已知最新样本更早的时间戳，直接丢弃（避免破坏 `positionAt` 依赖的有序前提）。
   *  `deliveredAtMs`（26c 号票新增参数）：调用方（`OsuRuleset.applyInput`）算好的投递键，供
   *  `truncateAfter` 使用——不传时退化为 `timeMs` 本身（`OsuRuleset` 之外的调用方/测试沿用旧
   *  行为，两者在没有乱序/回溯输入时恒等）。 */
  recordMove(x: number, y: number, timeMs: number, deliveredAtMs: number = timeMs): void {
    const last = this.samples[this.samples.length - 1]
    if (last && timeMs < last.timeMs) return
    this.samples.push({ x, y, timeMs, deliveredAtMs, seq: this.nextSeq++ })
  }

  recordDown(x: number, y: number, timeMs: number, deliveredAtMs: number = timeMs): void {
    this.recordMove(x, y, timeMs, deliveredAtMs)
    const open = this.downIntervals[this.downIntervals.length - 1]
    if (!open || open.end !== null) this.downIntervals.push({ start: timeMs, end: null, startDeliveredAtMs: deliveredAtMs, endDeliveredAtMs: null })
  }

  recordUp(x: number, y: number, timeMs: number, deliveredAtMs: number = timeMs): void {
    this.recordMove(x, y, timeMs, deliveredAtMs)
    const open = this.downIntervals[this.downIntervals.length - 1]
    if (open && open.end === null) {
      open.end = timeMs
      open.endDeliveredAtMs = deliveredAtMs
    }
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

  /**
   * 26 号票：`OsuRuleset.seekTo(targetMs)` 专用——丢弃 `timeMs > targetMs` 的采样/按下区间。
   *
   * 与本文件头注释里"`advance()` 不再逐帧 `trim()`"是两件不同的事：那条决定说的是**正常前进**
   * 过程中不能把历史采样丢掉（否则倒放后再查询会拿不回来）；这里说的是**倒放本身发生的那一刻**，
   * 未来（>targetMs）的采样必须清空——调用方按照 `types.ts` 里 `ModeRuleset.seekTo` 的约定，
   * 会在回退之后重新喂 `(targetMs, 原进度]` 区间的真实输入/回放帧来恢复连续状态（`ReplayPlayer.
   * seekTo` + `advanceTo`）,这些重新喂入的移动/按下事件会重新调用 `recordMove`/`recordDown`——
   * 如果旧的同一时段采样还留在这里,会与新喂入的采样同时存在。
   *
   * **诚实的实测结论**（2026-09-13 review，不要夸大）：`recordMove()` 自己已经带了一条保护——
   * "时间戳必须单调不减，更早的直接丢弃"（见该方法头注释）,这条保护恰好让"重新喂入与历史完全
   * 相同的回放帧"（`ReplayPlayer` 的真实场景，帧数据本来就是同一份历史）这种最常见的用法天然
   * 幂等：re-feed 的采样时间戳全都不晚于"回退前已经推进到的位置"这个旧尾巴,会被 `recordMove`
   * 自己吞掉，不会真的产生重复样本——实测过（`OsuRuleset.seek.test.mts` 那条按 `ReplayPlayer`
   * 真实调用顺序重新喂的用例）即使不截断也通过。真正需要这个方法兜底的是两类没有被那条用例覆盖
   * 到的情况：(1) 有界内存——不截断的话反复来回拖动会让 `samples`/`downIntervals` 只增不减；
   * (2) `recordDown`/`recordUp` 维护的 `downIntervals` 没有 `recordMove` 那样的单调保护,如果
   * 某次 re-feed 的按下/松开边界与历史记录不是逐帧字节相同（例如未来允许"编辑回放"这类功能），
   * 就可能产生真正的重复区间。这里按下即改，不等真出问题——但如实标注：本票验收用的测试没有
   * 实测出"不截断就会算错"的具体数字,不能写成"修复了一个已验证的 bug"。
   */
  /**
   * 26c 号票：截断键从 `timeMs`（原始/可回溯的修正时间戳）改成 `deliveredAtMs`（投递键）——
   * 修 opus 核实"旁路输入日志与判定栈用的时间键不一致"一条。`OsuRuleset.applyInput` 里输入
   * 延迟回推（`InputCapture.ts:96` 的 `correctedTrackTimeMs`）会让 `timeMs` 早于它实际被处理
   * 的那一帧——按 `timeMs` 截断会把"seek(M) 之前已经真实处理过、只是时间戳回溯到 M 之前"的样本
   * 判定为"落在 M 的未来"而错误丢弃/保留，导致现场路径上 `seekTo(M)` 与"只播放到 M"不等价（本票
   * 报告同一条：catch/mania 的旁路日志已经改成按投递键截断，`CursorTrack` 是第四处）。
   */
  truncateAfter(targetMs: number): void {
    this.samples = this.samples.filter((s) => s.deliveredAtMs <= targetMs)
    // 起点在 targetMs 之后的区间整段属于被丢弃的未来，直接扔掉。起点不晚于 targetMs、但
    // 已知的闭合时刻晚于 targetMs（或尚未闭合）的区间——"到 targetMs 为止是否已经松开"这个信息
    // 本身就落在被丢弃的未来里，不能捏造成"已经在 targetMs 松开"（那会在 re-feed 补上真实
    // recordUp 之前的这一小段错误地判定为"没有按住"）,唯一诚实的表达是"重新变成尚未闭合"，
    // 交给后续 `recordDown`/`recordUp` 的 re-feed 去正确续上（`recordDown` 见到未闭合区间时
    // 不会重开一段新的，语义上与"一直按到现在"完全等价）。
    this.downIntervals = this.downIntervals
      .filter((iv) => iv.startDeliveredAtMs <= targetMs)
      .map((iv) =>
        iv.endDeliveredAtMs === null || iv.endDeliveredAtMs > targetMs
          ? { start: iv.start, end: null, startDeliveredAtMs: iv.startDeliveredAtMs, endDeliveredAtMs: null }
          : iv,
      )
  }
}

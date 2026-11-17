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

/** 24e 号票：滑条跟随"打头键"规则需要区分左右动作，`primary`=leftButton、`secondary`=
 *  rightButton（与 `inputBlockingGate.ts`/`Gameplay.svelte` 的 `GateAction` 同一套命名，不是
 *  另起一套）。 */
export type OsuTrackedAction = 'primary' | 'secondary'

export class CursorTrack {
  private samples: CursorSample[] = []
  private downIntervals: DownInterval[] = []
  /** 24e 号票：按键分别记的区间——与上面 `downIntervals`（合并"任意键"语义）完全并行、互不
   *  影响：`recordDown`/`recordUp`/`isDownAt` 一个字都不改，转盘、非受限滑条跟踪继续读合并
   *  区间。这两路只喂给 `isActionDownAt`/`earliestReleaseAt`，只有"滑条头限定键"判定
   *  （`OsuRuleset.isValidTrackingKeyAt`）读它们。 */
  private actionIntervals: Record<OsuTrackedAction, DownInterval[]> = { primary: [], secondary: [] }
  private nextSeq = 0
  /** 172：回放 / autoplay 的「下一帧」——官方 `FramedReplayInputHandler.EndFrame`（pinned-b11b274d
   *  `osu.Game/Rulesets/Replays/FramedReplayInputHandler.cs:63-74`）。只由 `setLookahead` 设置（`OsuRuleset.setReplayLookahead`
   *  ← `ReplayPlayer.advanceTo`），现场输入从不设置（官方现场读的就是最新的鼠标位置，没有「下一帧」）。
   *  不是采样：不进 `samples`、不占序号、不参与转盘积分（`samplesAfterSeq`），只让 `positionAt` 在最后一个已施加的采样
   *  与它之间插值。时刻不晚于最后一个采样时（它已经被施加、或被同刻的采样取代）不起作用。 */
  private lookahead: { x: number; y: number; timeMs: number } | null = null

  private static openInterval(list: DownInterval[], timeMs: number, deliveredAtMs: number): void {
    const open = list[list.length - 1]
    if (!open || open.end !== null) list.push({ start: timeMs, end: null, startDeliveredAtMs: deliveredAtMs, endDeliveredAtMs: null })
  }

  private static closeInterval(list: DownInterval[], timeMs: number, deliveredAtMs: number): void {
    const open = list[list.length - 1]
    if (open && open.end === null) {
      open.end = timeMs
      open.endDeliveredAtMs = deliveredAtMs
    }
  }

  /** 188：区间表里最后一个 `start <= timeMs` 的下标，没有则 -1。区间按 `start` 升序、互不重叠（`openInterval` 只在没有开着的区间时才开新的，
   *  `trim` / `truncateAfter` 都保序），所以 `timeMs` 若被某个区间覆盖，覆盖它的只可能是这一个（与上一个区间在同一毫秒收尾时两者都覆盖、答案相同）。 */
  private static lastStartingAtOrBefore(list: readonly DownInterval[], timeMs: number): number {
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (list[mid]!.start <= timeMs) lo = mid + 1
      else hi = mid
    }
    return lo - 1
  }

  private static isDownAtIn(list: readonly DownInterval[], timeMs: number): boolean {
    // 181 从后往前线性找，188 改二分：判定按 1 ms 网格采样后，滑条跟踪每毫秒查一次「现在按着没有」，没按着（结果为 false）时线性找要走完整局的全部按键。
    const i = CursorTrack.lastStartingAtOrBefore(list, timeMs)
    if (i < 0) return false
    const iv = list[i]!
    return iv.end === null || timeMs <= iv.end
  }

  private static trimIntervals(list: DownInterval[], beforeMs: number): DownInterval[] {
    return list.filter((iv) => iv.end === null || iv.end >= beforeMs)
  }

  private static truncateIntervalsAfter(list: DownInterval[], targetMs: number): DownInterval[] {
    return list
      .filter((iv) => iv.startDeliveredAtMs <= targetMs)
      .map((iv) =>
        iv.endDeliveredAtMs === null || iv.endDeliveredAtMs > targetMs
          ? { start: iv.start, end: null, startDeliveredAtMs: iv.startDeliveredAtMs, endDeliveredAtMs: null }
          : iv,
      )
  }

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
    CursorTrack.openInterval(this.downIntervals, timeMs, deliveredAtMs)
  }

  recordUp(x: number, y: number, timeMs: number, deliveredAtMs: number = timeMs): void {
    this.recordMove(x, y, timeMs, deliveredAtMs)
    CursorTrack.closeInterval(this.downIntervals, timeMs, deliveredAtMs)
  }

  /** 24e 号票：单个动作（左/右）按下——与 `recordDown` 并行调用（`OsuRuleset.applyInput` 的
   *  'down' 分支两个都调），不替代它。只在这里，不影响合并区间。 */
  recordActionDown(action: OsuTrackedAction, timeMs: number, deliveredAtMs: number = timeMs): void {
    CursorTrack.openInterval(this.actionIntervals[action], timeMs, deliveredAtMs)
  }

  /** 24e 号票：单个动作（左/右）松开——由新的 `'actionUp'` 输入事件驱动（见 `OsuRuleset.
   *  applyInput`），与合并的 `recordUp`/`'up'` 是两条独立信号；`recordUp` 到达时会额外调用
   *  `closeAllActions` 兜底关闭，见该方法头注释。 */
  recordActionUp(action: OsuTrackedAction, timeMs: number, deliveredAtMs: number = timeMs): void {
    CursorTrack.closeInterval(this.actionIntervals[action], timeMs, deliveredAtMs)
  }

  /** 24e 号票：合并 `'up'`（全部按键都松开）到达时的兜底——强制关闭两路按键分别记区间里
   *  仍然开着的那些。防御 `InputCapture.ts` 的 `forceReleaseAll()`（暂停/失焦时只发一次合并
   *  `'up'`，不逐个报告释放了哪个键，见该文件头注释）：没有这条兜底，暂停时按键分别记的区间
   *  会永远开着——同 24bc"孤儿 up 不能被吞"同一教训，这次反过来是"孤儿区间不能不关"。
   *  调用方（`OsuRuleset.applyInput` 的 `'up'` 分支）在 `recordUp` 之后紧接着调用，
   *  用同一个 `timeMs`/`deliveredAtMs`。 */
  closeAllActionsAt(timeMs: number, deliveredAtMs: number = timeMs): void {
    this.recordActionUp('primary', timeMs, deliveredAtMs)
    this.recordActionUp('secondary', timeMs, deliveredAtMs)
  }

  /** 172：设置 / 清除回放的「下一帧」，见 `lookahead` 字段注释。 */
  setLookahead(next: { x: number; y: number; timeMs: number } | null): void {
    this.lookahead = next
  }

  /** 任意历史时刻的光标位置——已知采样点之间线性插值，超出范围夹到最近端点。没有任何采样时
   *  返回 null（尚未收到过任何指针事件，调用方应把它当"不在跟踪范围"处理）。
   *  172：设了回放的「下一帧」（`setLookahead`）时，最后一个采样之后的时刻在它与下一帧之间插值（夹到下一帧），照官方
   *  `OsuFramedReplayInputHandler.CollectReplayInputs` 的 `Interpolation.ValueAt(CurrentTime, StartFrame.Position, EndFrame.Position,
   *  StartFrame.Time, EndFrame.Time)`（pinned-b11b274d `osu.Game.Rulesets.Osu/Replays/OsuFramedReplayInputHandler.cs:24`）；
   *  一个采样都还没有时取下一帧的位置（官方 `currentFrameIndex == -1` 时 `StartFrame` 与 `EndFrame` 都是第一帧，
   *  `FramedReplayInputHandler.cs:49-74`）。 */
  positionAt(timeMs: number): { x: number; y: number } | null {
    const out = { x: 0, y: 0 }
    return this.positionAtInto(timeMs, out) ? out : null
  }

  /** 17c：`positionAt` 的不分配版本——把结果写进调用方给的 `out`，返回有没有样本（没有时 `out` 不动）。光标层每帧读位置，用它避免每帧新建对象。 */
  positionAtInto(timeMs: number, out: { x: number; y: number }): boolean {
    const n = this.samples.length
    const ahead = this.lookahead
    if (n === 0) {
      if (!ahead) return false
      out.x = ahead.x
      out.y = ahead.y
      return true
    }
    const first = this.samples[0]!
    if (timeMs <= first.timeMs) {
      out.x = first.x
      out.y = first.y
      return true
    }
    const last = this.samples[n - 1]!
    if (timeMs >= last.timeMs) {
      if (ahead && ahead.timeMs > last.timeMs && timeMs > last.timeMs) {
        // 官方 `Interpolation.ValueAt(Vector2)`（pinned-framework-2026.629.0 `osu.Framework/Utils/Interpolation.cs:351-361`）：
        // `val1 + t * (val2 - val1)`；时刻夹到下一帧，同官方 `SetFrameFromTime` 把 `CurrentTime` 夹在 [frameStart, frameEnd]
        // （`FramedReplayInputHandler.cs:166`）。官方是单精度运算，这里与本文件其余插值一样用双精度（判定链上的球位置也是双精度）。
        const w = Math.min(1, (timeMs - last.timeMs) / (ahead.timeMs - last.timeMs))
        out.x = last.x + (ahead.x - last.x) * w
        out.y = last.y + (ahead.y - last.y) * w
        return true
      }
      out.x = last.x
      out.y = last.y
      return true
    }

    // 181：二分找第一个 `timeMs >= 查询时刻` 的采样 b（`recordMove` 保证按 timeMs 单调不减）。原来是从头线性扫描：现场游玩时
    // 1000 Hz 指针一局几十万个采样，而 181 起判定每毫秒查一次落在最新采样之前的时刻，线性扫描会让每帧耗时随局内时间线性增长。
    // 此处 first.timeMs < timeMs < last.timeMs，所以 b 存在且下标 >= 1，结果与线性扫描取到的同一对 (a, b) 相同。
    let lo = 1
    let hi = n - 1
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.samples[mid]!.timeMs < timeMs) lo = mid + 1
      else hi = mid
    }
    const b = this.samples[lo]!
    const a = this.samples[lo - 1]!
    const span = b.timeMs - a.timeMs
    const w = span < 1e-9 ? 0 : (timeMs - a.timeMs) / span
    out.x = a.x + (b.x - a.x) * w
    out.y = a.y + (b.y - a.y) * w
    return true
  }

  /** 任意历史时刻是否处于"按下"状态（左右键/Z/X 任一，本仓不区分具体按键，见 OsuRuleset 头注释）。 */
  isDownAt(timeMs: number): boolean {
    return CursorTrack.isDownAtIn(this.downIntervals, timeMs)
  }

  /** 24e 号票：任意历史时刻，指定的那一个动作（左/右）是否处于按下状态——只喂给"滑条头限定键"
   *  判定，不是 `isDownAt` 的替代品（后者继续是"任意键"的合并判据，转盘等既有路径读的仍是它）。 */
  isActionDownAt(action: OsuTrackedAction, timeMs: number): boolean {
    return CursorTrack.isDownAtIn(this.actionIntervals[action], timeMs)
  }

  /** 24e 号票：`action` 从 `sinceMs` 起第一次"变为未按住"的最早时刻——等价官方
   *  `SliderInputManager.timeToAcceptAnyKeyAfter` 的惰性版本（该字段存的是"发现另一个键在上一帧
   *  未按住"那一刻的 `Time.Current`，本仓没有"帧"的概念，改成直接找覆盖 `sinceMs` 的那个区间
   *  几时关闭——两者回答的是同一个问题："这个键从 sinceMs 开始，最早什么时候松开过"）。
   *
   *  返回值：
   *  - `sinceMs` 本身没被覆盖（`sinceMs` 那一刻这个键本来就没按住）→ 返回 `sinceMs`，
   *    即"从一开始就已解锁"；
   *  - 覆盖 `sinceMs` 的区间已经关闭 → 返回它的 `end`（该区间关闭的那一刻起解锁，含端点本身，
   *    调用方按 `t <= 解锁时刻` 仍限定、`t > 解锁时刻` 才解锁的口径比较，逐字对齐官方
   *    `Time.Current <= timeToAcceptAnyKeyAfter.Value` 那一行的 `<=`）；
   *  - 覆盖 `sinceMs` 的区间仍未关闭（从 `sinceMs` 起一直按到現在都没放）→ 返回 `null`，
   *    表示"仍然限定"。
   *
   *  惰性计算、不存状态：不需要在 `seekTo()`/`truncateAfter()` 时单独清空，天然安全——依赖的
   *  `actionIntervals` 本身已经是 seek 安全的（跟 `isDownAt`/`positionAt` 同一条不变量）。
   *
   *  不变量（下面二分的正确性依赖它）：`actionIntervals[action]` 必须按 `start` 升序排列——
   *  `recordActionDown` 总是 `push` 到数组末尾且只在没有开着的区间时才 push（新区间的 `start`
   *  恒不早于上一个区间的 `start`），`trim`/`truncateAfter` 都用 `filter`/`map` 保序不重排，
   *  所以这个前提在整个类的生命周期里恒成立。 */
  earliestReleaseAt(action: OsuTrackedAction, sinceMs: number): number | null {
    // 188：二分找最后一个 `start <= sinceMs` 的区间（区间互不重叠，更早的区间收尾时刻不晚于它的开始，覆盖不了 sinceMs；更晚的开始晚于 sinceMs）。
    const list = this.actionIntervals[action]
    const i = CursorTrack.lastStartingAtOrBefore(list, sinceMs)
    if (i >= 0) {
      const iv = list[i]!
      if (iv.end === null || iv.end > sinceMs) return iv.end
    }
    return sinceMs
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
    // 180：二分找第一个 seq > afterSeq 的位置再往后取，不再整表 filter（结果相同：`samples` 按记录顺序存，seq 严格递增、timeMs 单调不减）。
    // 现场游玩时输入前的扫除也要消费转盘采样（`OsuRuleset.passivePass` 扫除分支），每个指针事件都会调到这里。
    // 起点取「seq > afterSeq」与「timeMs >= fromInclusive」两个下界中较晚的一个：还没开始的转盘 afterSeq 是 -1，只按 seq 找会从头走到 toInclusive。
    const list = this.samples
    let lo = 0
    let hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (list[mid]!.seq <= afterSeq) lo = mid + 1
      else hi = mid
    }
    let lo2 = lo
    hi = list.length
    while (lo2 < hi) {
      const mid = (lo2 + hi) >>> 1
      if (list[mid]!.timeMs < fromInclusive) lo2 = mid + 1
      else hi = mid
    }
    const out: CursorSample[] = []
    for (let i = lo2; i < list.length; i++) {
      const s = list[i]!
      if (s.timeMs > toInclusive) break
      out.push(s)
    }
    return out
  }

  /** 丢弃早于 `beforeMs` 的采样/已闭合的按下区间——调用方保证不会再查询这之前的时刻。 */
  trim(beforeMs: number): void {
    while (this.samples.length > 1 && this.samples[1]!.timeMs < beforeMs) this.samples.shift()
    this.downIntervals = CursorTrack.trimIntervals(this.downIntervals, beforeMs)
    this.actionIntervals.primary = CursorTrack.trimIntervals(this.actionIntervals.primary, beforeMs)
    this.actionIntervals.secondary = CursorTrack.trimIntervals(this.actionIntervals.secondary, beforeMs)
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
    // 172：seek 之后的「下一帧」由下一次 `ReplayPlayer.advanceTo` 重新设置；旧的那一帧属于 seek 之前的回放游标。
    this.lookahead = null
    // 起点在 targetMs 之后的区间整段属于被丢弃的未来，直接扔掉。起点不晚于 targetMs、但
    // 已知的闭合时刻晚于 targetMs（或尚未闭合）的区间——"到 targetMs 为止是否已经松开"这个信息
    // 本身就落在被丢弃的未来里，不能捏造成"已经在 targetMs 松开"（那会在 re-feed 补上真实
    // recordUp 之前的这一小段错误地判定为"没有按住"）,唯一诚实的表达是"重新变成尚未闭合"，
    // 交给后续 `recordDown`/`recordUp` 的 re-feed 去正确续上（`recordDown` 见到未闭合区间时
    // 不会重开一段新的，语义上与"一直按到现在"完全等价）。24e 号票：两路按键分别记区间同一套
    // 处理（`recordActionDown`/`recordActionUp` 见到未闭合区间时同样不会重开新的）。
    this.downIntervals = CursorTrack.truncateIntervalsAfter(this.downIntervals, targetMs)
    this.actionIntervals.primary = CursorTrack.truncateIntervalsAfter(this.actionIntervals.primary, targetMs)
    this.actionIntervals.secondary = CursorTrack.truncateIntervalsAfter(this.actionIntervals.secondary, targetMs)
  }
}

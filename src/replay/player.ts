// 播放：把一份已排序的帧序列喂给 `ModeRuleset`，同时驱动它的 `advance()`。
//
// **播放只替换"输入"那一半,绝不代替玩法推进**（票面原话）——`advanceTo()` 仍然是外部主循环
// （`Gameplay.svelte` 的 rAF 循环 / 本模块测试用的 node 驱动）在调,这里只是在"喂给它的输入从哪来"
// 这一件事上做替换：不是外部循环的每一次 tick 自己决定"这一帧要不要点"，而是回放/autoplay 生成器
// 早就把整局的输入都算好了，`ReplayPlayer` 只负责在正确的时刻把它们喂出去。
//
// **顺序不变量**（票面原话，"先给输入、再推进时间,顺序反了就会把整局改写成全 miss"）：对每一个
// 到期的帧，先把 `ruleset` 推进到那一帧自己的谱面时间，再施加那一帧的输入，然后才继续处理下一帧或
// 推进到调用方真正要求的"现在"。这比"一次性推进到 now、再一次性把这个 tick 内所有到期帧怼进去"
// 更精细：后者会把同一个外部 tick（比如 rAF 的 ~16ms）内先后发生的多次按下/松开在 `advance()`
// 眼里坍缩成"到这个 tick 结束时的最终状态"，对 catch 这种按 dt 做速度积分的模式（`moveCatcher`）
// 是错的——按这里的写法，`advance()` 总会在每一帧各自的确切时刻被调用一次，`dt` 因此总是精确到帧，
// 不依赖外部主循环的调用节奏（catch 的现场直播仍然只有 rAF 粒度的精度，这条不变量只保证"回放/
// autoplay 的这一半可以做到帧粒度精确"，见本票最终报告"最不确定的两处"）。

export interface AdvanceableRuleset {
  advance(trackTimeMs: number): void
}

export interface ReplayFrameLike {
  readonly timeMs: number
  readonly action: unknown
}

export class ReplayPlayer {
  private readonly frames: readonly ReplayFrameLike[]
  private readonly applyInput: (action: unknown) => void
  private cursor = 0

  /**
   * @param frames 必须已按 `timeMs` 升序（`codec.ts`/`recorder.ts`/`autoplay/*.ts` 都保证这一点）。
   * @param applyInput 施加一帧输入的函数——**必须是补丁前的原始 `ruleset.applyInput`**
   *   （`patch.ts` 的 `attachPlaybackPatch(ruleset).originalApplyInput`），不能是 `ruleset.applyInput`
   *   本身：播放场景下那个已经被静音成 no-op，用它会导致回放/autoplay 全程不产生任何判定。
   */
  constructor(frames: readonly ReplayFrameLike[], applyInput: (action: unknown) => void) {
    this.frames = frames
    this.applyInput = applyInput
  }

  /** 是否已经把全部帧喂完（不代表这一局已经打完——`isComplete()` 是 `ModeRuleset` 自己的事）。 */
  isExhausted(): boolean {
    return this.cursor >= this.frames.length
  }

  /** 推进到 `trackTimeMs`：途中每一帧各自的时刻都会被喂给 `ruleset`，最后统一推进到 `trackTimeMs`
   *  本身（覆盖"最后一帧之后到现在"这一段、以及"整局没有任何帧"这个退化情况）。 */
  advanceTo(ruleset: AdvanceableRuleset, trackTimeMs: number): void {
    while (this.cursor < this.frames.length && this.frames[this.cursor]!.timeMs <= trackTimeMs) {
      const frame = this.frames[this.cursor]!
      ruleset.advance(frame.timeMs)
      this.applyInput(frame.action)
      this.cursor++
    }
    ruleset.advance(trackTimeMs)
  }
}

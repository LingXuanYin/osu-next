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
  /** 172：告诉 ruleset 下一个还没施加的帧是 `frames[nextIndex]`（`nextIndex === frames.length` 表示没有了），每次 `advance` 之前调用。
   *  osu! 用它在两帧之间插值光标（官方 `FramedReplayInputHandler` 的 `StartFrame` / `EndFrame`，
   *  pinned-b11b274d `osu.Game/Rulesets/Replays/FramedReplayInputHandler.cs:49-74`）；不需要的模式不实现。 */
  setReplayLookahead?(frames: readonly ReplayFrameLike[], nextIndex: number): void
}

export interface ReplayFrameLike {
  readonly timeMs: number
  readonly action: unknown
}

export class ReplayPlayer {
  /** 只读：27-3b 用它算逐帧步进的时刻表（`buildStepFrameTimes` 的输入）。不复制，也不允许经由它改动。 */
  readonly frames: readonly ReplayFrameLike[]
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

  /**
   * 26 号票：seek——`cursor` 是只增不减的"下一个待喂帧下标"，倒放后如果不重置它，`advanceTo()`
   * 会永远认为 (targetMs, 倒放前的游标位置] 这一段的帧"已经喂过"，再前进回那段区间时会整段
   * 跳过——判定栈那边 `ruleset.seekTo()` 已经把判定状态正确倒回去了，但回放侧不知道自己也需要
   * "忘记"这些已消费的帧，于是"倒放再前进"复现不出原局。
   *
   * 调用约定：先 `ruleset.seekTo(targetMs)`，再 `player.seekTo(targetMs)`（顺序不敏感，两者不
   * 相互读写对方状态），之后照常调用 `advanceTo()` 继续播放——它会从重置后的游标开始，把
   * `(targetMs, 原本已经消费到的位置]` 里的帧重新喂一遍,这正是"播放只替换输入那一半"这条不变量
   * 在 seek 场景下的落地。
   *
   * 本方法自己不调用 `ruleset.advance()`/`applyInput()`——不定义"倒放本身要不要重放沿途输入"，
   * 那由 `advanceTo()` 在下一次被调用时自然处理（`Gameplay.svelte` 接线，见本票最终报告）。
   */
  seekTo(targetMs: number): void {
    let i = 0
    while (i < this.frames.length && this.frames[i]!.timeMs <= targetMs) i++
    this.cursor = i
  }

  /** 推进到 `trackTimeMs`：途中每一帧各自的时刻都会被喂给 `ruleset`，最后统一推进到 `trackTimeMs`
   *  本身（覆盖"最后一帧之后到现在"这一段、以及"整局没有任何帧"这个退化情况）。 */
  advanceTo(ruleset: AdvanceableRuleset, trackTimeMs: number): void {
    while (this.cursor < this.frames.length && this.frames[this.cursor]!.timeMs <= trackTimeMs) {
      const frame = this.frames[this.cursor]!
      ruleset.setReplayLookahead?.(this.frames, this.cursor)
      ruleset.advance(frame.timeMs)
      this.applyInput(frame.action)
      this.cursor++
    }
    ruleset.setReplayLookahead?.(this.frames, this.cursor)
    ruleset.advance(trackTimeMs)
  }
}

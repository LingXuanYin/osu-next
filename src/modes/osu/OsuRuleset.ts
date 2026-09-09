// osu!standard 的判定核心：纯逻辑，不 import pixi/DOM——`npm run check` 的 `test:unit` 要在 Node
// 里直接加载它（见同目录 `OsuRuleset.test.mts`），渲染是另一个模块（`OsuPlayfieldRenderer.ts`）的
// 职责，两者只通过 `circleStates`/`radius` 这类只读快照打交道。
//
// 本票范围只做命中圈（不做滑条/转盘，见 16 号票正文）。判定语义逐字对照官方两处源码
// （`git show pinned-b11b274d:<path>` 只读核对）：
//   - `osu.Game.Rulesets.Osu/Objects/Drawables/DrawableHitCircle.cs`（`CheckForResult`/`ResultFor`）
//   - `osu.Game.Rulesets.Osu/UI/StartTimeOrderedHitPolicy.cs`（note lock）
// 与 `osu.Game/Rulesets/Scoring/HitWindows.cs`（`ResultFor`/`CanBeHit`/`LowestSuccessfulHitResult`）。
//
// AR→preempt / OD→命中窗口 / CS→半径 全部经 `src/difficulty/difficultyRanges.ts`——16 号票的单一
// 映射来源模块（12 号票已建好并按官方 float32 建模，见该文件头注释的"临时所有权声明"；16 号票选择
// 复用而不是搬迁/重复实现，理由见本票 PR 描述）。判定窗口因此"来自单一来源模块，未就地重推"。
//
// 有意的范围缩减（未做的部分，供后续票或复核参考）：
//   - `osuComboGroup`/`osuSliderPart` 不传给 `JudgementResult`——`OsuHealthProcessor` 会因此拿不到
//     连击组末端的奖励血量，掉血模型比官方略保守（血只会更低不会更高，不影响"完美演奏"验收：
//     该场景不掉血）。血量/失败流程的完整保真属于 21 号票范围。
//   - `HealthProcessor.addFailVeto` 恒返回 false（等价 NoFail）——避免真实血量归零时
//     `ScoreProcessor.applyResultInternal` 因为 `failedAtJudgement` 提前 return 而卡分（这是
//     11 号票 `ScoreProcessor`/`HealthProcessor` 官方行为本身，不是本票引入的 bug）。真正的失败
//     流程/结算/暂停菜单属于 21 号票。
//   - "点击命中哪个物件"的空间仲裁改成"候选（未判定且在半径内）里选 |timeOffset| 最小的一个"，
//     不是官方框架那套"场景图空间最上层 Drawable 接收指针事件"模型——纯逻辑层没有场景图/绘制序，
//     两者在物件不重叠时行为恒等；仅在物件近距离重叠这种边缘情况上可能与官方逐帧不同。
//     note lock（谁能被点、点中后谁被回溯 miss）完整对照官方 `StartTimeOrderedHitPolicy`。

import type { Beatmap, HitObject } from '../../beatmap/types.ts'
import { computeStacking } from '../../beatmap/stacking.ts'
import {
  arToPreemptMs,
  preemptToFadeInMs,
  csToRadius,
  csToScale,
  odToHitWindows,
  MISS_WINDOW_MS,
  type OsuHitWindowsMs,
} from '../../difficulty/difficultyRanges.ts'
import { HitResult, defaultMinResultFor } from '../../scoring/hitResult.ts'
import { OsuScoreProcessor } from '../../scoring/scoreProcessor.ts'
import { OsuHealthProcessor } from '../../scoring/healthProcessor.ts'
import { createJudgementResult, type JudgementDescriptor, type JudgementResult, type JudgementResultInit } from '../../scoring/judgementResult.ts'
import type { ModeRuleset, ModeRulesetScoreState } from '../types.ts'

/** 官方 `OsuHitObject.StackOffset => StackHeight * Scale * -6.4f`——两个分量（x/y）用同一个标量，
 *  对角线方向的错位。渲染与判定必须读同一个已经加过这份偏移的坐标，不能各算各的（16 号票正文
 *  第 2 条"playfield 像素↔画布像素的换算只能有一处"的姊妹不变量：判定坐标本身也只能有一处）。 */
const STACK_OFFSET_MULTIPLIER = -6.4

export interface OsuCircleState {
  readonly index: number
  readonly time: number
  /** 已加堆叠偏移的最终判定/渲染坐标（osu!pixels，512x384 空间）。 */
  readonly x: number
  readonly y: number
  readonly radius: number
  readonly preemptMs: number
  readonly fadeInMs: number
  readonly windows: OsuHitWindowsMs
  /** 连击色序号（从 0 起，未做 8 色取模——`defaultSkin.getComboColour` 自己处理任意非负整数的
   *  循环取色）。渲染专用，判定不读这个字段。简化：按 `newCombo`/`comboColourSkip` 顺序推进，
   *  不区分物件种类（官方是"任意 hit object 的 newCombo 都会推进连击色"，本票只渲染圆圈，
   *  但推进节奏仍然按整份谱面的物件顺序算，滑条/转盘一样会让计数往前走，只是不渲染它们）。 */
  readonly comboIndex: number
  judged: boolean
  result: HitResult | null
}

/** 一次点击输入：`x`/`y` 是已经过坐标变换、落在 osu!pixel 判定坐标系（512x384）里的位置；
 *  `timeMs` 是这次输入实际发生的谱面时间（已经按 02 号票的时基收口点/墙钟排队延迟回推过）。 */
export interface OsuInputEvent {
  x: number
  y: number
  timeMs: number
}

function resultFor(timeOffsetMs: number, windows: OsuHitWindowsMs): HitResult {
  // 对照官方 HitWindows.ResultFor：Math.Abs 之后按 Great→Ok→Meh→Miss 由紧到松逐档尝试，
  // 一个都够不上就是 None（osu! 的 IsHitResultAllowed 只放行这四档，Good/Perfect 恒跳过）。
  const t = Math.abs(timeOffsetMs)
  if (t <= windows.great) return HitResult.Great
  if (t <= windows.ok) return HitResult.Ok
  if (t <= windows.meh) return HitResult.Meh
  if (t <= MISS_WINDOW_MS) return HitResult.Miss
  return HitResult.None
}

/** 对照官方 HitWindows.CanBeHit：`timeOffset <= WindowFor(LowestSuccessfulHitResult())`。
 *  osu! 的 LowestSuccessfulHitResult 是 Meh（IsHitResultAllowed 顺序 Meh→Ok→Good→Perfect 里
 *  第一个放行的），不是 400ms 的 Miss 窗——早于这个阈值随时能被判出非 Miss 结果，晚于它只能
 *  自动判 Miss（`DrawableHitCircle.CheckForResult` 的 `!userTriggered` 分支）。刻意不取绝对值：
 *  这是官方源码本身的写法（`timeOffset` 可以是很负的数，此时天然满足 `<= meh`）。 */
function canBeHit(timeOffsetMs: number, windows: OsuHitWindowsMs): boolean {
  return timeOffsetMs <= windows.meh
}

export class OsuRuleset implements ModeRuleset {
  private circles: OsuCircleState[] = []
  private judgedCount = 0
  private scoreProcessor = new OsuScoreProcessor()
  private healthProcessor = new OsuHealthProcessor(0, 0)

  loadBeatmap(beatmap: Beatmap): void {
    const scale = csToScale(beatmap.difficulty.circleSize)
    const radius = csToRadius(beatmap.difficulty.circleSize)
    const preemptMs = arToPreemptMs(beatmap.difficulty.approachRate)
    const fadeInMs = preemptToFadeInMs(preemptMs)
    const windows = odToHitWindows(beatmap.difficulty.overallDifficulty)

    // 连击色序号：按整份谱面（不只是圆圈）的 newCombo/comboColourSkip 顺序推进，渲染专用。
    const comboIndexByObject = new Map<HitObject, number>()
    let comboIndex = -1
    for (let i = 0; i < beatmap.hitObjects.length; i++) {
      const object = beatmap.hitObjects[i]!
      if (i === 0) comboIndex = 0
      else if (object.newCombo) comboIndex += 1 + object.comboColourSkip
      comboIndexByObject.set(object, comboIndex)
    }

    // 全谱一起跑堆叠（含滑条/转盘参与阈值判定），本票只渲染/判定其中的圆圈——堆叠偏移量不因为
    // "旁边那个滑条本身不画"而改变，圆圈的最终坐标必须和官方一致。
    const stackedAll = computeStacking(beatmap)
    const circles: OsuCircleState[] = []
    let index = 0
    for (const { object, stackHeight } of stackedAll) {
      if (object.kind !== 'circle') continue
      const stackOffset = stackHeight * scale * STACK_OFFSET_MULTIPLIER
      circles.push({
        index: index++,
        time: object.time,
        x: object.x + stackOffset,
        y: object.y + stackOffset,
        radius,
        preemptMs,
        fadeInMs,
        windows,
        comboIndex: comboIndexByObject.get(object) ?? 0,
        judged: false,
        result: null,
      })
    }
    // computeStacking 保序（beatmap.hitObjects 本身已按 startTime 升序排过，见 parser.ts 头注释），
    // note lock 与自动 miss 都依赖这个升序不变量。
    this.circles = circles
    this.judgedCount = 0

    const descriptors: JudgementDescriptor[] = circles.map((c) => ({
      maxResult: HitResult.Great,
      hasHitWindows: true,
      endTimeMs: c.time,
      gameplayRate: 1,
    }))

    this.scoreProcessor = new OsuScoreProcessor()
    this.scoreProcessor.applyBeatmap(descriptors)

    // drainStartTime = 第一个物件的开始时间，对照官方 Player.cs：
    // `ruleset.CreateHealthProcessor(playableBeatmap.HitObjects[0].StartTime)`。
    const drainStartTime = circles.length > 0 ? circles[0]!.time : 0
    this.healthProcessor = new OsuHealthProcessor(drainStartTime, 0)
    // NoFail 等价否决：真正的失败流程属于 21 号票，这里只避免 HP 归零后 ScoreProcessor 卡分
    // （见文件头"有意的范围缩减"）。
    this.healthProcessor.addFailVeto(() => false)
    this.healthProcessor.applyBeatmap(descriptors, { hpSetting: beatmap.difficulty.hpDrainRate })
  }

  /** 第一个圆圈需要完整的 approach circle 时间——不早于 `firstObjectTime - preemptMs` 开始播放，
   *  第一个物件才不会"半个 approach circle 都没收缩就已经到点"。恒 `<= 0`，供 `AudioClock.play()`
   *  的负数谱面时间（前奏/倒计时）直接消费。 */
  getRecommendedStartTimeMs(): number {
    const first = this.circles[0]
    if (!first) return 0
    return Math.min(0, first.time - first.preemptMs)
  }

  advance(trackTimeMs: number): void {
    for (const c of this.circles) {
      if (c.judged) continue
      const timeOffsetMs = trackTimeMs - c.time
      if (!canBeHit(timeOffsetMs, c.windows)) {
        this.judge(c, defaultMinResultFor(HitResult.Great), timeOffsetMs, null)
      }
    }
  }

  applyInput(input: OsuInputEvent): void {
    const { x, y, timeMs } = input

    let target: OsuCircleState | null = null
    let bestAbsOffset = Number.POSITIVE_INFINITY
    for (const c of this.circles) {
      if (c.judged) continue
      const dx = x - c.x
      const dy = y - c.y
      if (dx * dx + dy * dy > c.radius * c.radius) continue
      const offset = Math.abs(timeMs - c.time)
      if (offset < bestAbsOffset) {
        bestAbsOffset = offset
        target = c
      }
    }
    // 没有任何未判定圆圈的接收区覆盖这次点击——官方框架里这等价于"没有任何 Drawable 收到这次
    // OnMouseDown"，不产生判定，也不 shake（shake 是"点中了接收区但被拒绝"才有的反馈）。
    if (!target) return

    const timeOffsetMs = timeMs - target.time
    const result = resultFor(timeOffsetMs, target.windows)

    // note lock（StartTimeOrderedHitPolicy.CheckHittable）：找最近的一个"更早开始、还没判定"的
    // 圆圈；如果它还没判定、且这次点击的时间还没到它的开始时间，这次点击被吃掉（shake），
    // 不产生任何判定——包括不判 target。
    let blocking: OsuCircleState | null = null
    for (const c of this.circles) {
      if (c.time >= target.time) break
      if (!c.judged) blocking = c
    }
    if (blocking && timeMs < blocking.time) return
    if (result === HitResult.None) return // 官方：result===None 时 CheckHittable 本身也返回 Shake。

    this.judge(target, result, timeOffsetMs, { x, y })

    // StartTimeOrderedHitPolicy.HandleHit：命中之后，把所有更早、仍未判定的圆圈强制 miss
    // （"hit circles 恒会阻挡未来命中"，回溯只发生在真正 Hit 这条分支，note lock 拒绝分支不触发）。
    for (const c of this.circles) {
      if (c.time >= target.time) break
      if (!c.judged) this.judge(c, HitResult.Miss, timeMs - c.time, null)
    }
  }

  getScoreState(): ModeRulesetScoreState {
    return {
      totalScore: this.scoreProcessor.totalScore,
      accuracy: this.scoreProcessor.accuracy,
      combo: this.scoreProcessor.combo,
      highestCombo: this.scoreProcessor.highestCombo,
      health: this.healthProcessor.health,
      hasFailed: this.healthProcessor.hasFailed,
      rank: this.scoreProcessor.getRank(),
      judgedCount: this.judgedCount,
      totalCount: this.circles.length,
    }
  }

  isComplete(): boolean {
    if (this.circles.length === 0) return true
    return this.circles[this.circles.length - 1]!.judged
  }

  dispose(): void {
    this.circles = []
    this.judgedCount = 0
  }

  /** 渲染器只读消费——见文件头"渲染是另一个模块的职责"。数组本身在 `loadBeatmap` 时整份替换，
   *  元素是 mutable 的（`judged`/`result` 由 `judge()` 原地更新），渲染器每帧读一次即可看到最新值。 */
  get circleStates(): readonly OsuCircleState[] {
    return this.circles
  }

  private judge(circle: OsuCircleState, result: HitResult, timeOffsetMs: number, position: { x: number; y: number } | null): void {
    circle.judged = true
    circle.result = result
    this.judgedCount++

    const init: JudgementResultInit = {
      type: result,
      maxResult: HitResult.Great,
      timeOffsetMs,
      endTimeMs: circle.time,
      gameplayRate: 1,
      position,
      hitObject: circle,
      hasHitWindows: true,
    }
    const judgementResult: JudgementResult = createJudgementResult(init)
    // 固定顺序，对照官方 Player.cs：HealthProcessor 先跑（ScoreProcessor 要读它写入的
    // failedAtJudgement），见 src/scoring/scoreProcessor.ts 头注释。
    this.healthProcessor.applyResult(judgementResult)
    this.scoreProcessor.applyResult(judgementResult)
  }
}

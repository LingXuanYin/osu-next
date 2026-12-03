<script lang="ts">
  // #17 PR-B：结算页的评级揭晓（取代 PR-2 的 D 形评级盘 `AccuracyCircle.svelte`）：总分左边一块评级牌（R2 实心斜切牌，`RankPlate.svelte`）。
  //
  // 时间线与声音照旧（PR-1 / PR-2 的契约，出处在 `resultsAccuracyTimeline.ts`、`rankDisc.ts`、`resultsSounds.ts`）：
  //   - 挂载起算的时钟（`resultsNow()`，可注入），每帧问一次该响的声音（`cuesDue`）与填充打点音（`nextScoreTick`，音高随填充目标）；
  //     离开结算页（`exitScreen`）后不再出声、掌声停（官方 `ResultsScreen.OnExiting`）。
  //   - 填充（`fill`）照旧 450 起 3000 ms OutPow10 走到准确率，分级展开（`gradeProgress`）150 起 800 ms：圆环换成牌位上的一条「蓄能」横条——
  //     斜切的牌形里，各评级段按准确率的分界铺开（`gradedRingSegments`，各段用自己的牌色），淡底随分级展开露出，亮色随填充推进；
  //     1950 ms 评级落下时牌淡入、蓄能条淡出（`rankDiscAt` 的 `glyphAlpha`），所以静止时只剩牌。填充条的露出用两层相反的位移（外层裁、内层反移），只走合成，不逐帧重画（205）。
  //   - 入场（组 2，从左侧滑入）由宿主的判决块（`results-hero`）带着走，牌自己不再另做位移。
//   - 评级落下：牌淡入，上面一层加色副本 1 → 1.2 放大淡出（`additiveAlpha`、`additiveScale`）；够 S、只因 miss 得 A 时红牌闪 2000 ms（`redAlpha`）。
  // 去掉的（PR 正文登记）：D 形底板、右半边的评级色光（`glowAlpha`）、评级后面的径向光：V8 版式不要发光，静止的光与闪光都不画。
  // 节拍：牌的顶边有一道细的高光，不透明度随节拍（`--beat-pulse`，宿主的 `attachBeatSync` 写到 `.plate-sheen` 上）；不是发光，是牌面的一道斜面。
  import { untrack } from 'svelte'
  import type { ScoreRank } from '../../scoring/rank.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import type { UiOneShotHandle } from '../../audio/ui/uiSoundHub.ts'
  import { scoreRankName } from '../resultsRank.ts'
  import type { AccuracyCutoffs } from '../../scoring/scoreProcessor.ts'
  import { TIMELINE_END, accuracyFillTarget, accuracyTimelineAt, isFailedSDueToMisses } from '../resultsAccuracyTimeline.ts'
  import { resultsNow } from './resultsClock.ts'
  import { cuesDue, nextScoreTick, resultsSoundCues } from './resultsSounds.ts'
  import { gradedRingSegments, rankDiscAt } from './rankDisc.ts'
  import { PLATE_SHEAR, plateGeometry, plateTokenOf } from './rankPlate.ts'
  import RankPlate from './RankPlate.svelte'

  interface Props {
    /** 本局评级（已经过银色升级；失败为 `ScoreRank.F`）。 */
    rank: ScoreRank
    accuracy: number
    /** 本局是否开了 HD / FL：只影响声音（牌色已在 `rank` 里）。 */
    silver: boolean
    /** 评级的展示文本（`computeRankDisplay` 的结果）：读屏与 `results-rank` 的文字。 */
    text: string
    /** 是否播入场时间线。false 时直接是终态（官方 `FinishAnimating`）。 */
    playTimeline: boolean
    /** 本局模式的截断准确率（`accuracyCutoffsForMode`）。 */
    cutoffs: AccuracyCutoffs
  }

  let { rank, accuracy, silver, text, playTimeline, cutoffs }: Props = $props()

  let elapsed = $state(Number.POSITIVE_INFINITY)

  let exited = false
  let applause: UiOneShotHandle | null = null
  export function exitScreen(): void {
    exited = true
    applause?.stop()
    applause = null
  }

  $effect.pre(() => {
    if (!playTimeline) {
      elapsed = Number.POSITIVE_INFINITY
      return
    }
    elapsed = 0
    const startMs = resultsNow()
    const cues = untrack(() => resultsSoundCues({ rank, accuracy, silver, cutoffs }))
    const fillTarget = untrack(() => accuracyFillTarget(accuracy, rank, cutoffs))
    let lastTickMs = Number.NEGATIVE_INFINITY
    let fired = 0
    let frame = 0
    const tick = (): void => {
      const nowMs = resultsNow()
      elapsed = nowMs - startMs
      const next = cuesDue(cues, fired, elapsed)
      fired = next.fired
      if (!exited) {
        for (const cue of next.due) {
          const voice = uiSounds.play({ sample: cue.sample, pitch: cue.pitch, volume: cue.volume, tag: `results-${cue.kind}` })
          if (cue.kind === 'applause') applause = voice
        }
        const scoreTick = nextScoreTick(elapsed, lastTickMs, fillTarget)
        if (scoreTick !== null) {
          lastTickMs = scoreTick.atMs
          uiSounds.play({ sample: 'resultsScoreTick', pitch: scoreTick.pitch, volume: scoreTick.volume, tag: 'results-score-tick' })
        }
      }
      if (elapsed < TIMELINE_END) frame = requestAnimationFrame(tick)
      else elapsed = Number.POSITIVE_INFINITY
    }
    frame = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(frame)
      applause?.stop()
      applause = null
    }
  })

  const timeline = $derived(accuracyTimelineAt({ rank, accuracy, silver, cutoffs }, elapsed))
  const segments = $derived(gradedRingSegments(cutoffs))
  const failedS = $derived(isFailedSDueToMisses(rank, accuracy, cutoffs))
  const disc = $derived(rankDiscAt(rank, failedS, elapsed))
  const geometry = $derived(plateGeometry(rank, 'hero'))
  /** 牌形（百分比）：蓄能条与顶边高光都裁成同一个平行四边形。 */
  const plateClip = $derived.by(() => {
    const sh = ((PLATE_SHEAR * geometry.height) / geometry.width) * 100
    return `polygon(${sh}% 0, 100% 0, ${100 - sh}% 100%, 0 100%)`
  })
  /** 顶边高光条（牌高的 12%）：牌形的最上面一截，左右两条斜边照牌的斜率收进去；平涂白色，不用渐变。 */
  const SHEEN_HEIGHT = 0.12
  const sheenClip = $derived.by(() => {
    const sh = ((PLATE_SHEAR * geometry.height) / geometry.width) * 100
    const inset = sh * SHEEN_HEIGHT
    return `polygon(${sh}% 0, 100% 0, ${100 - inset}% ${SHEEN_HEIGHT * 100}%, ${sh - inset}% ${SHEEN_HEIGHT * 100}%)`
  })
  /** 蓄能条只在揭晓之前看得见。 */
  const chargeOpacity = $derived(1 - disc.glyphAlpha)
  const gradeSegmentsAttr = $derived(JSON.stringify(segments.map((seg) => ({ rank: seg.rank, start: seg.start, end: seg.end }))))
</script>

<div
  class="rank-reveal"
  data-testid="results-rank-reveal"
  data-elapsed={elapsed}
  data-fill={timeline.fill}
  data-grade-progress={timeline.gradeProgress}
  data-grade-segments={gradeSegmentsAttr}
  data-glyph-alpha={disc.glyphAlpha}
  data-additive-alpha={disc.additiveAlpha}
  data-additive-scale={disc.additiveScale}
  data-red-alpha={disc.redAlpha}
  style:aspect-ratio={`${geometry.width} / ${geometry.height}`}
>
  {#if chargeOpacity > 0}
    <!-- 蓄能条：评级落下之前代替圆环显示填充。两层：淡底随分级展开露出，亮色随填充推进；都用「外层裁、内层反移」露出（只改 transform）。 -->
    <div class="charge" aria-hidden="true" style:clip-path={plateClip} style:opacity={chargeOpacity}>
      <div class="charge-window charge-track" style:transform={`translateX(${(timeline.gradeProgress - 1) * 100}%)`}>
        <div class="charge-content" style:transform={`translateX(${(1 - timeline.gradeProgress) * 100}%)`}>
          {#each segments as seg, i (i)}
            <span class="charge-seg" style:left={`${seg.start * 100}%`} style:width={`${(seg.end - seg.start) * 100}%`} style:background={`var(${plateTokenOf(seg.rank)})`}></span>
          {/each}
        </div>
      </div>
      <div class="charge-window" style:transform={`translateX(${(timeline.fill - 1) * 100}%)`}>
        <div class="charge-content" style:transform={`translateX(${(1 - timeline.fill) * 100}%)`}>
          {#each segments as seg, i (i)}
            <span class="charge-seg" style:left={`${seg.start * 100}%`} style:width={`${(seg.end - seg.start) * 100}%`} style:background={`var(${plateTokenOf(seg.rank)})`}></span>
          {/each}
        </div>
      </div>
    </div>
  {/if}
  <!-- `results-rank` 的文字就是评级文本（读屏与测试读 `textContent`），所以标签之间不留空白。 -->
  <div class="rank" data-testid="results-rank" data-rank={scoreRankName(rank)}
    ><div class="glyph" style:opacity={disc.glyphAlpha}
      ><RankPlate {rank} /><div class="plate-sheen" aria-hidden="true" style:clip-path={sheenClip}></div></div
    ><div class="glyph glyph-additive" style:opacity={disc.additiveAlpha} style:transform={`scale(${disc.additiveScale})`}><RankPlate {rank} /></div
    >{#if failedS}<div class="glyph" data-testid="results-rank-red" style:opacity={disc.redAlpha * disc.glyphAlpha}><RankPlate {rank} colourVar="--danger" /></div
      >{/if}<span class="visually-hidden">{text}</span
    ></div
  >
</div>

<style>
  /* 高由宿主给（`--plate-h`，长度），宽按牌的宽高比。 */
  .rank-reveal {
    position: relative;
    height: var(--plate-h);
    flex: none;
    pointer-events: none;
  }

  .charge {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: color-mix(in srgb, var(--ov-background6) 70%, transparent);
  }

  .charge-window {
    position: absolute;
    inset: 0;
    overflow: hidden;
    will-change: transform;
  }

  .charge-content {
    position: absolute;
    inset: 0;
    will-change: transform;
  }

  .charge-track {
    opacity: 0.22;
  }

  .charge-seg {
    position: absolute;
    top: 0;
    bottom: 0;
  }

  .rank {
    position: absolute;
    inset: 0;
  }

  .glyph {
    position: absolute;
    inset: 0;
  }

  .glyph-additive {
    mix-blend-mode: plus-lighter;
    will-change: opacity, transform;
  }

  /* 牌的顶边一道细高光（牌高的 12%，由 `sheenClip` 裁出，在字母之上、不压字），平涂白色，随节拍变亮一点。只改 opacity。 */
  .plate-sheen {
    position: absolute;
    inset: 0;
    background: rgb(255 255 255 / 0.5);
    opacity: 0.35;
    will-change: opacity;
  }

  :global(main.beat-live) .plate-sheen {
    opacity: calc(0.3 + 0.4 * var(--beat-pulse, 0));
  }

  :global(main.idle) .plate-sheen {
    opacity: calc(0.3 + 0.15 * var(--beat-pulse, 0));
  }

  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    border: 0;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>

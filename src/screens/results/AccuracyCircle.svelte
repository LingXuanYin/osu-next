<script lang="ts">
  // 结算页的准确率圈（46g，DEBTS D290）：圈、分级圈、准确率填充、六个评级徽章、圈心的评级字母，
  // 以及评级字母的出场动画（D287）。几何与时刻照官方 `AccuracyCircle.cs`，状态全部由
  // `resultsAccuracyTimeline.ts` 的纯函数算出，这里只负责画。
  //
  // 几何（S = 230，`ExpandedPanelMiddleContent.cs:106-120` 的容器高度）：`CircularProgress.InnerRadius` 是环的粗细
  // 占外半径的比例（`CircularProgress.cs:61-63`），所以环的内半径 = 外半径 × (1 − InnerRadius)。
  import { ScoreRank } from '../../scoring/rank.ts'
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { RANK_LETTER_SPACING_EM } from '../resultsRank.ts'
  import {
    ACCURACY_CIRCLE_RADIUS,
    RANK_CIRCLE_RADIUS,
    TIMELINE_END,
    accuracyTimelineAt,
    gradeRevealFraction,
    gradeSegments,
  } from '../resultsAccuracyTimeline.ts'

  interface Props {
    /** 本局评级（已经过银色升级；失败为 `ScoreRank.F`）。 */
    rank: ScoreRank
    accuracy: number
    /** 本局是否开了 HD / FL：只影响徽章的 SH / XH。 */
    silver: boolean
    /** 圈心字母的展示文本（`computeRankDisplay` 的结果）。 */
    text: string
    /** 字母颜色的 CSS 变量名（`--rank-*`）。 */
    cssVar: string
    /** 是否播入场时间线。false 时直接是终态（官方：从排行榜等不播的入口进来，`ExpandedPanelMiddleContent.cs:262-263`）。 */
    playTimeline: boolean
  }

  let { rank, accuracy, silver, text, cssVar, playTimeline }: Props = $props()

  const SIZE = 230
  const CENTRE = SIZE / 2
  /** 徽章环的半径 = 圈的半径加 padding（`AccuracyCircle.cs:181` 的 Horizontal -20、Vertical -15）。 */
  const BADGE_RX = CENTRE + 20
  const BADGE_RY = CENTRE + 15
  const BADGE_W = 28
  const BADGE_H = 14

  /** 圈的外半径与各环的粗细（`:145-164`、`:165-176`）。 */
  const OUTER = CENTRE
  const BG_INNER = OUTER * (1 - (ACCURACY_CIRCLE_RADIUS + 0.01))
  const ACC_INNER = OUTER * (1 - ACCURACY_CIRCLE_RADIUS)
  const GRADE_OUTER = (0.8 * SIZE - 2 * 2.5) / 2
  const GRADE_INNER = GRADE_OUTER * (1 - RANK_CIRCLE_RADIUS)

  // 时间线的时钟：挂载时刻起算，每一帧在同一个回调里取 `performance.now()`，再算状态（按时刻读数的契约）。
  const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
  let elapsed = $state(Number.POSITIVE_INFINITY)

  $effect.pre(() => {
    if (!playTimeline || reduceMotion) {
      elapsed = Number.POSITIVE_INFINITY
      return
    }
    elapsed = 0
    const startMs = performance.now()
    let frame = 0
    const tick = (): void => {
      const nowMs = performance.now()
      elapsed = nowMs - startMs
      if (elapsed < TIMELINE_END) frame = requestAnimationFrame(tick)
      else elapsed = Number.POSITIVE_INFINITY
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  })

  const timeline = $derived(accuracyTimelineAt({ rank, accuracy, silver }, elapsed))
  const segments = gradeSegments()
  const badges = $derived(
    timeline.badges.map((b) => {
      const t = -Math.PI / 2 - (1 - b.position) * Math.PI * 2
      return {
        ...b,
        x: CENTRE + BADGE_RX * Math.cos(t),
        y: CENTRE + BADGE_RY * Math.sin(t),
        label: badgeLabel(b.rank),
        colourVar: badgeColourVar(b.rank),
      }
    }),
  )

  function badgeLabel(r: ScoreRank): string {
    switch (r) {
      case ScoreRank.X:
        return 'SS'
      case ScoreRank.XH:
        return 'XH'
      case ScoreRank.SH:
        return 'SH'
      case ScoreRank.S:
        return 'S'
      case ScoreRank.A:
        return 'A'
      case ScoreRank.B:
        return 'B'
      case ScoreRank.C:
        return 'C'
      default:
        return 'D'
    }
  }

  function badgeColourVar(r: ScoreRank): string {
    switch (r) {
      case ScoreRank.X:
        return '--rank-x'
      case ScoreRank.XH:
        return '--rank-xh'
      case ScoreRank.SH:
        return '--rank-sh'
      case ScoreRank.S:
        return '--rank-s'
      case ScoreRank.A:
        return '--rank-a'
      case ScoreRank.B:
        return '--rank-b'
      case ScoreRank.C:
        return '--rank-c'
      default:
        return '--rank-d'
    }
  }

  /** 第 f 个点（f 为整圈的比例，从正上方起顺时针；`RankBadge.cs:100` 同一个约定）。 */
  function point(r: number, f: number): [number, number] {
    const theta = -Math.PI / 2 + 2 * Math.PI * f
    return [CENTRE + r * Math.cos(theta), CENTRE + r * Math.sin(theta)]
  }

  /** 环上从 f0 到 f1 的一段，外半径 rOut、内半径 rIn。f1 - f0 不超过 1。 */
  function ringPath(rOut: number, rIn: number, f0: number, f1: number): string {
    if (f1 - f0 <= 1e-9) return ''
    if (f1 - f0 > 0.5) {
      const mid = f0 + (f1 - f0) / 2
      return ringPath(rOut, rIn, f0, mid) + ringPath(rOut, rIn, mid, f1)
    }
    const [ox0, oy0] = point(rOut, f0)
    const [ox1, oy1] = point(rOut, f1)
    const [ix1, iy1] = point(rIn, f1)
    const [ix0, iy0] = point(rIn, f0)
    return `M${ox0} ${oy0}A${rOut} ${rOut} 0 0 1 ${ox1} ${oy1}L${ix1} ${iy1}A${rIn} ${rIn} 0 0 0 ${ix0} ${iy0}Z`
  }

  const bgPath = ringPath(OUTER, BG_INNER, 0, 1)
  const accPath = $derived(ringPath(OUTER, ACC_INNER, 0, timeline.fill))
  const gradePaths = $derived(
    segments.map((seg) => ({
      rank: seg.rank,
      d: ringPath(GRADE_OUTER, GRADE_INNER, seg.start, seg.start + gradeRevealFraction(seg, timeline.gradeProgress)),
      colourVar: badgeColourVar(seg.rank),
    })),
  )

  const failed = $derived(timeline.failedS)
  const letterStyle = $derived(
    `opacity: ${timeline.rankText.alpha}; transform: translateY(${timeline.rankText.offsetY}px) rotate(${timeline.rankText.rotation}deg);`,
  )
  const textStyle = $derived(`letter-spacing: ${RANK_LETTER_SPACING_EM}em; transform: scale(${timeline.rankText.scale});`)
</script>

<div
  class="accuracy-circle"
  data-testid="results-accuracy-circle"
  data-fill={timeline.fill}
  data-grade-progress={timeline.gradeProgress}
  data-circle-scale={timeline.circleScale}
  style:transform={`scale(${timeline.circleScale})`}
>
  <svg class="ring" viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true">
    <defs>
      <linearGradient id="results-accuracy-gradient" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="var(--hud-accent)" />
        <stop offset="1" stop-color="var(--hud-accent-subtle)" />
      </linearGradient>
    </defs>
    <path class="ring-background" d={bgPath} data-testid="results-accuracy-background" />
    <path class="ring-accuracy" d={accPath} fill="url(#results-accuracy-gradient)" data-testid="results-accuracy-fill" />
    {#each gradePaths as seg (seg.rank)}
      <path class="ring-grade" d={seg.d} style:fill={`var(${seg.colourVar})`} data-rank={seg.rank} />
    {/each}
  </svg>

  {#each badges as b, i (i)}
    <div
      class="badge"
      data-testid={`results-rank-badge-${b.label}`}
      data-appear-at={b.appearAt}
      style:left={`${b.x - BADGE_W / 2}px`}
      style:top={`${b.y - BADGE_H / 2}px`}
      style:opacity={b.alpha}
    >
      <span class="badge-core" style:background={`var(${b.colourVar})`}>{b.label}</span>
      <span
        class="badge-glow"
        style:opacity={b.overlayAlpha}
        style:box-shadow={`0 0 10px color-mix(in srgb, var(${b.colourVar}) 20%, transparent)`}
      ></span>
    </div>
  {/each}

  <div class="letter" style={letterStyle}>
    <div class="super-flash" style:opacity={timeline.rankText.superFlashAlpha} aria-hidden="true"></div>
    <span class="flash" style:opacity={timeline.rankText.flashAlpha} style:color={`var(${cssVar})`} aria-hidden="true">{text}</span>
    <div class="letter-text" style={textStyle}>
      <div class="rank-glow" aria-hidden="true" data-testid="results-rank-glow" style:color={`var(${cssVar})`}>
        <FixedWidthText text={text} />
      </div>
      <div class="rank" data-testid="results-rank">
        <FixedWidthText text={text} />
      </div>
    </div>
    {#if failed}
      <span
        class="failed-s"
        aria-hidden="true"
        style:opacity={failed.alpha}
        style:color={`color-mix(in srgb, hsl(0 85% 60%) ${failed.red * 100}%, #fff)`}
        style:transform={`translateY(${failed.offsetY}px) rotate(${failed.rotation}deg)`}>S</span
      >
    {/if}
  </div>
</div>

<style>
  .accuracy-circle {
    position: relative;
    width: min(100%, 230px);
    aspect-ratio: 1;
    margin: 0 auto 0.5rem;
  }

  .ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    overflow: visible;
  }

  .ring-background {
    fill: var(--gray-800);
    opacity: 0.5;
  }

  .ring-accuracy {
    stroke: none;
  }

  .badge {
    position: absolute;
    width: 28px;
    height: 14px;
  }

  .badge-core {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 800;
    color: var(--surface-1);
  }

  .badge-glow {
    position: absolute;
    inset: 0;
    border-radius: 999px;
    mix-blend-mode: plus-lighter;
    pointer-events: none;
  }

  .letter {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  /* 评级字母：官方 `RankText.cs:51` 字号 76。字距在 `letter-spacing` 上（`RankText.cs:49`，见 `resultsRank.ts`）。 */
  .letter-text {
    position: relative;
    font-size: 76px;
    font-weight: 800;
    line-height: 1;
  }

  .rank {
    position: relative;
    color: #fff;
  }

  /* 光晕是字的一份副本，画在字的下面（46e，DEBTS D282）。 */
  .rank-glow {
    position: absolute;
    inset: 0;
    filter: blur(var(--rank-glow));
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    user-select: none;
  }

  /* beatSync 挂载（38 号票）：`beat-live`/`idle` 由 `attachBeatSync` 写入 `<main>`，见 `Results.svelte` 原注释。 */
  @media (prefers-reduced-motion: no-preference) {
    :global(main.beat-live) .rank-glow {
      filter: blur(calc(var(--rank-glow) + 10px * var(--beat-pulse, 0)));
    }
    :global(main.idle) .rank-glow {
      filter: blur(calc(var(--rank-glow) + 4px * var(--beat-pulse, 0)));
    }
  }

  /* 闪光层：官方 `RankText.cs:73-96`，模糊 35、放大 1.8、加法混合。 */
  .flash {
    position: absolute;
    left: 50%;
    top: 50%;
    font-size: 76px;
    font-weight: 800;
    white-space: nowrap;
    transform: translate(-50%, -50%) scale(1.8);
    filter: blur(35px);
    mix-blend-mode: plus-lighter;
    pointer-events: none;
  }

  /* 白色大光晕：官方 `RankText.cs:54-72`，150 见方、模糊 85、加法混合。 */
  .super-flash {
    position: absolute;
    left: 50%;
    top: 50%;
    width: 150px;
    height: 150px;
    background: #fff;
    transform: translate(-50%, -50%);
    filter: blur(85px);
    mix-blend-mode: plus-lighter;
    pointer-events: none;
  }

  .failed-s {
    position: absolute;
    font-size: 76px;
    font-weight: 800;
    line-height: 1;
  }
</style>

<script lang="ts">
  // 结算页的准确率圈（46g，DEBTS D290）：圈、分级圈、准确率填充、六个评级徽章、圈心的评级字母，
  // 以及评级字母的出场动画（D287）。几何与时刻照官方 `AccuracyCircle.cs`，状态全部由
  // `resultsAccuracyTimeline.ts` 的纯函数算出，这里只负责画。
  //
  // 205：圈（背景环、准确率环、分级环）画在一张 `<canvas>` 上，不再是 SVG `<path>`。进度每帧在变（2.5 s 里每帧一次）：SVG 的 `d` 一改，主线程要重算形状、
  // 重画所在的绘制层、重新光栅（本机 DPR 1 实测：窗口里 Paint 159 次 / 62 帧、圈所在合成层 82 个光栅任务，见 `tests/205-accuracy-ring-repaint.spec.ts`）；
  // canvas 自成一层，改它的位图只更新这一层的纹理，页面其余部分不重画。官方的圈是着色器画的 `CircularProgress`（`AccuracyCircle.cs:156`，进度 `:269` 的 `ProgressTo`），
  // 进度同样只影响圈自己。几何（环的路径串）、填充规则与颜色与原来的 SVG 逐项一致；时长与缓动不动（`resultsAccuracyTimeline.ts`，`:269` ProgressTo 3000 ms OutPow10）。
  //
  // 几何（S = 230，`ExpandedPanelMiddleContent.cs:106-120` 的容器高度）：`CircularProgress.InnerRadius` 是环的粗细
  // 占外半径的比例（`CircularProgress.cs:61-63`），所以环的内半径 = 外半径 × (1 − InnerRadius)。
  import { untrack } from 'svelte'
  import { ScoreRank } from '../../scoring/rank.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import type { UiOneShotHandle } from '../../audio/ui/uiSoundHub.ts'
  import FixedWidthText from '../../shell/FixedWidthText.svelte'
  import { RANK_LETTER_SPACING_EM, rankLetter, scoreRankName } from '../resultsRank.ts'
  import DrawableRank from '../../scores/DrawableRank.svelte'
  import type { AccuracyCutoffs } from '../../scoring/scoreProcessor.ts'
  import {
    ACCURACY_CIRCLE_RADIUS,
    RANK_CIRCLE_RADIUS,
    TIMELINE_END,
    accuracyFillTarget,
    accuracyTimelineAt,
    gradeRevealFraction,
    gradeSegments,
  } from '../resultsAccuracyTimeline.ts'
  import { resultsNow } from './resultsClock.ts'
  import { cuesDue, nextScoreTick, resultsSoundCues } from './resultsSounds.ts'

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
    /** 本局模式的截断准确率（`accuracyCutoffsForMode`）：分级圈、填充目标与徽章位置都按它算。 */
    cutoffs: AccuracyCutoffs
  }

  let { rank, accuracy, silver, text, cssVar, playTimeline, cutoffs }: Props = $props()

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

  // 时间线的时钟：挂载时刻起算，每一帧在同一个回调里取 `resultsNow()`（可注入，见 `resultsClock.ts`），再算状态（按时刻读数的契约）。
  // `data-elapsed` 把当前用的经过时间写到 DOM 上，测试在同一次 `page.evaluate` 里连同样式一起读。终态（不播、或时间线已走完）写 `Infinity`，属性值即 "Infinity"。
  let elapsed = $state(Number.POSITIVE_INFINITY)

  // 入场音（44 段 D，E7；时刻表与出处在 `resultsSounds.ts`）：只在这条时间线播放时出声（`!playTimeline` 在上面已经返回，不取用时刻表），
  // 与可视的时间线同一个时钟：每一帧把时刻已到的声音触发出来，一帧跳过多个时刻时一并补上；离开结算页（组件卸载）取消帧回调，之后的声音不再触发
  // （官方 `PlayApplause` 只在结算页仍是当前屏时才播，`ResultsScreen.cs:265-266`）。
  // 47a：已经起播的掌声也在离开时停（官方 `ResultsScreen.OnExiting` 的 `rankApplauseSound?.Stop()`，`:423`）。只停掌声，swoosh / dink / impact 照响完
  // （官方只停掌声）。官方从结算页进回放时结算页是挂起而不是退出，掌声不停；本仓没有挂起的屏幕，结算页离开就卸载，一律卸载即停（票面写明的已知偏离）。
  // 121（F-08）：结算页退场淡出（100 ms）期间组件还挂着，卸载要等淡出走完。所以停掌声、不再触发时间线上的声音放在退场开始那一刻
  // （`exitScreen`，由结算页的 out 过渡调用），对应官方 `OnExiting` 里的 `rankApplauseSound?.Stop()`（`:423`）与「只在仍是当前屏时播」（`:265-266`）；
  // 画面照常走完淡出。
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
    // 填环打点音（#17 PR-1，`AccuracyCircle.cs:271-288`、`:360-366`）：每帧问一次 `nextScoreTick`（去抖在那里），音高随填充目标；评级落下时它自己不再返回声音。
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
  const segments = $derived(gradeSegments(cutoffs))
  const badges = $derived(
    timeline.badges.map((b) => {
      const t = -Math.PI / 2 - (1 - b.position) * Math.PI * 2
      return {
        ...b,
        x: CENTRE + BADGE_RX * Math.cos(t),
        y: CENTRE + BADGE_RY * Math.sin(t),
        label: rankLetter(b.rank),
        colourVar: badgeColourVar(b.rank),
      }
    }),
  )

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

  // ---- 画圈（205）----

  /** 绘制用到的颜色：画布不认 `var()`，在画布元素上取一次计算值（挂载与尺寸变化时刷新，不在逐帧的路径上读计算样式，免得每帧强制样式重算）。 */
  interface RingPalette {
    readonly background: string
    readonly accent: string
    readonly accentSubtle: string
    readonly rank: Readonly<Record<string, string>>
  }
  const RANK_VARS = ['--rank-x', '--rank-xh', '--rank-sh', '--rank-s', '--rank-a', '--rank-b', '--rank-c', '--rank-d']

  function readPalette(el: HTMLElement): RingPalette {
    const cs = getComputedStyle(el)
    const get = (name: string): string => cs.getPropertyValue(name).trim() || 'transparent'
    return {
      background: get('--gray-800'),
      accent: get('--hud-accent'),
      accentSubtle: get('--hud-accent-subtle'),
      rank: Object.fromEntries(RANK_VARS.map((v) => [v, get(v)])),
    }
  }

  /** 环上 f0..f1 一段的纵向范围（SVG `objectBoundingBox` 的渐变按路径的包围盒铺：填充比例变，渐变的两端跟着变）。 */
  function ringYBounds(rOut: number, rIn: number, f0: number, f1: number): [number, number] {
    let lo = Number.POSITIVE_INFINITY
    let hi = Number.NEGATIVE_INFINITY
    for (const r of [rOut, rIn]) {
      const stops = [f0, f1]
      for (let q = Math.floor(f0 * 4) + 1; q / 4 < f1; q++) stops.push(q / 4)
      for (const f of stops) {
        const y = point(r, f)[1]
        lo = Math.min(lo, y)
        hi = Math.max(hi, y)
      }
    }
    return [lo, hi]
  }

  const bgPath = new Path2D(ringPath(OUTER, BG_INNER, 0, 1))

  function drawRing(el: HTMLCanvasElement, px: number, colours: RingPalette, fill: number, gradeProgress: number): void {
    const ctx = el.getContext('2d')
    if (!ctx) return
    if (el.width !== px || el.height !== px) {
      el.width = px
      el.height = px
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, px, px)
    const k = px / SIZE
    ctx.setTransform(k, 0, 0, k, 0, 0)
    // 背景环：Gray(47) 乘 0.5（`AccuracyCircle.cs:145-155`）。
    ctx.globalAlpha = 0.5
    ctx.fillStyle = colours.background
    ctx.fill(bgPath)
    ctx.globalAlpha = 1
    // 准确率环：自上而下的渐变（`:156-164`）。
    const acc = ringPath(OUTER, ACC_INNER, 0, fill)
    if (acc) {
      const [y0, y1] = ringYBounds(OUTER, ACC_INNER, 0, fill)
      const gradient = ctx.createLinearGradient(0, y0, 0, y1)
      gradient.addColorStop(0, colours.accent)
      gradient.addColorStop(1, colours.accentSubtle)
      ctx.fillStyle = gradient
      ctx.fill(new Path2D(acc))
    }
    // 分级环（`:165-176`）：每段一个颜色。
    for (const seg of segments) {
      const d = ringPath(GRADE_OUTER, GRADE_INNER, seg.start, seg.start + gradeRevealFraction(seg, gradeProgress))
      if (!d) continue
      ctx.fillStyle = colours.rank[badgeColourVar(seg.rank)] ?? 'transparent'
      ctx.fill(new Path2D(d))
    }
  }

  let ringCanvas = $state<HTMLCanvasElement | undefined>()
  /** 画布的设备像素边长；见下面的 effect。0 = 还没量到。 */
  let ringPixels = $state(0)
  let palette = $state.raw<RingPalette | null>(null)

  // 画布的设备像素边长 = 布局边长（不受祖先 `scale()` 影响）× 设备像素比。不用 `device-pixel-content-box`：圈在一个带缩放动画的祖先里，
  // 它在 DPR 2 下报的是 CSS 像素数（实测 204 而不是 409），画出来是糊的。设备像素比变了（换显示器、系统缩放）而 CSS 尺寸没变时 ResizeObserver 不会触发，
  // 所以另听 `(resolution: Ndppx)` 的变化重新量一次。
  $effect(() => {
    const el = ringCanvas
    if (!el) return
    // 350：挂载那一刻不同步读布局（`clientWidth` 会强制整页排版，结算页挂载时约 30 ms）。尺寸只从 ResizeObserver 来：它的第一次回调在这一帧的布局之后、
    // 绘制之前，画布在同一帧出来；在它到之前 `cssSize` 是 0，`measure` 不动作（画布的 `ringPixels` 仍是 0，绘制 effect 不画）。
    let cssSize = 0
    const measure = (): void => {
      if (cssSize <= 0) return
      ringPixels = Math.max(1, Math.round(cssSize * window.devicePixelRatio))
      palette = readPalette(el)
    }
    const observer = new ResizeObserver((entries) => {
      cssSize = entries[entries.length - 1]?.contentBoxSize[0]?.inlineSize ?? el.clientWidth
      measure()
    })
    observer.observe(el)
    const dpr = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    dpr.addEventListener('change', measure)
    return () => {
      observer.disconnect()
      dpr.removeEventListener('change', measure)
    }
  })

  // 进度、分级进度、尺寸与颜色都没变时不重画（时间线 3450 ms 之后准确率不再变，字母那一段的每一帧都不用动圈）。
  let drawnKey = ''
  $effect(() => {
    const el = ringCanvas
    const px = ringPixels
    const colours = palette
    const fill = timeline.fill
    const gradeProgress = timeline.gradeProgress
    if (!el || px === 0 || !colours) return
    const key = `${px}|${fill}|${gradeProgress}|${colours.accent}`
    if (key === drawnKey) return
    drawnKey = key
    drawRing(el, px, colours, fill, gradeProgress)
  })

  /** 六段分级环的起止（测试读它核对分界；环本身在画布上，没有 DOM 节点）。 */
  const gradeSegmentsAttr = $derived(JSON.stringify(segments.map((seg) => ({ rank: seg.rank, start: seg.start, end: seg.end }))))

  const failed = $derived(timeline.failedS)
  const letterStyle = $derived(
    `opacity: ${timeline.rankText.alpha}; transform: translateY(calc(var(--u) * ${timeline.rankText.offsetY})) rotate(${timeline.rankText.rotation}deg);`,
  )
  const textStyle = $derived(`letter-spacing: ${RANK_LETTER_SPACING_EM}em; transform: scale(${timeline.rankText.scale});`)
</script>

<div
  class="accuracy-circle"
  data-testid="results-accuracy-circle"
  data-elapsed={elapsed}
  data-fill={timeline.fill}
  data-grade-progress={timeline.gradeProgress}
  data-circle-scale={timeline.circleScale}
  data-grade-segments={gradeSegmentsAttr}
  style:transform={`scale(${timeline.circleScale})`}
>
  <canvas class="ring" bind:this={ringCanvas} aria-hidden="true" data-testid="results-accuracy-ring"></canvas>

  <!-- 46g 裁定 3：评级小牌整层 aria-hidden。圈心字母与成绩卡的可读名称不变，读屏不再把六个小牌的字母读出来。 -->
  <div class="badge-layer" aria-hidden="true">
    {#each badges as b, i (i)}
      <div
        class="badge"
        data-testid={`results-rank-badge-${b.label}`}
        data-appear-at={b.appearAt}
        style:left={`calc(var(--u) * ${b.x - BADGE_W / 2})`}
        style:top={`calc(var(--u) * ${b.y - BADGE_H / 2})`}
        style:opacity={b.alpha}
      >
        <DrawableRank rank={b.rank} colourVar={b.colourVar} />
        <span
          class="badge-glow"
          style:opacity={b.overlayAlpha}
          style:box-shadow={`0 0 calc(var(--u) * 10) color-mix(in srgb, var(${b.colourVar}) 20%, transparent)`}
        ></span>
      </div>
    {/each}
  </div>

  <div class="letter" style={letterStyle}>
    <div class="super-flash" style:opacity={timeline.rankText.superFlashAlpha} aria-hidden="true"></div>
    <span class="flash" style:opacity={timeline.rankText.flashAlpha} style:color={`var(${cssVar})`} style:letter-spacing={`${RANK_LETTER_SPACING_EM}em`} aria-hidden="true">{text}</span>
    <div class="letter-text" style={textStyle}>
      <div class="rank-glow" aria-hidden="true" data-testid="results-rank-glow" style:color={`var(${cssVar})`}>
        <FixedWidthText text={text} />
      </div>
      <div class="rank" data-testid="results-rank" data-rank={scoreRankName(rank)}>
        <FixedWidthText text={text} />
      </div>
    </div>
    {#if failed}
      <span
        class="failed-s"
        aria-hidden="true"
        style:opacity={failed.alpha}
        style:color={`color-mix(in srgb, var(--danger) ${failed.red * 100}%, var(--text-primary))`}
        style:transform={`translateY(calc(var(--u) * ${failed.offsetY})) rotate(${failed.rotation}deg)`}>S</span
      >
    {/if}
  </div>
</div>

<style>
  /* 尺寸单位（46c）：结算页在屏幕层，一个官方单位是全局 `--u`（见 `Results.svelte` 样式头注释）。圈本身是 `viewBox` 230 的 SVG，
     随容器缩放；小牌的位置、字母的位移（时间线给的是单位数）与下面的长度一律 `calc(var(--u) * 单位数)`。 */
  /* 上边距 40、高 230：官方 `ExpandedPanelMiddleContent.cs:110-112`（容器 `Margin Top 40`、`Height 230`）。小牌的轨道伸到圈顶上方约 22，靠这 40 放下它。 */
  .accuracy-circle {
    position: relative;
    width: min(100%, calc(var(--u) * 230));
    aspect-ratio: 1;
    margin: calc(var(--u) * 40) auto 0;
  }

  /* 画布自成合成层：进度每帧在变，改它的位图只更新这一层的纹理，不让页面其余部分重画（205）。 */
  .ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    will-change: transform;
  }

  .badge-layer {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .badge {
    position: absolute;
    width: calc(var(--u) * 28);
    height: calc(var(--u) * 14);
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

  /* 评级字母：官方 `RankText.cs:51` 字号 76、`OsuFont.Numeric`。字族用基础字族的令牌（46g 修复轮 C 裁定 4）；字重取打包的最粗（700）。字距在 `letter-spacing` 上（`RankText.cs:49`，见 `resultsRank.ts`）。 */
  .letter-text {
    position: relative;
    font-family: var(--font-family-rank);
    font-size: calc(var(--u) * 76);
    font-weight: var(--font-weight-bold);
    line-height: 1;
  }

  /* 字面：官方的白在本仓对应 `--text-primary`（46g 裁定 2）。不加阴影：官方 `RankText` 的字是 `Shadow = false`（`GlowingSpriteText.cs:71`、`RankText.cs:93`）。
     这里的 none 只管 `.rank` 本身；字形在 `FixedWidthText` 的子元素里，由下面的后代规则关掉（46g 修复轮 D）。 */
  .rank {
    position: relative;
    color: var(--text-primary);
    text-shadow: none;
  }

  /* 光晕是字的一份模糊副本，画在字的下面（官方 `GlowingDrawable`：整串字模糊后 `DrawOriginal`，字本身不带阴影，`GlowingSpriteText.cs:71`；46e，DEBTS D282）。 */
  .rank-glow {
    position: absolute;
    inset: 0;
    filter: blur(var(--rank-glow));
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    user-select: none;
    text-shadow: none;
  }

  /* 字形在 `FixedWidthText` 的子元素里（`.fw-cell`、其中的 `.fw-glyph`）。全站默认阴影 `:where(*)` 逐元素声明，容器上的 none 不往下传：
     实测字形的计算 text-shadow 是 0 4.56px 的黑（α≈0.19），光晕副本是 α≈0.16。后一个字形的阴影压在前一个字形的字面上，并在两字形下方留下暗带。
     这里关掉容器下的每个元素（46g 修复轮 D）。 */
  .rank :global(*),
  .rank-glow :global(*) {
    text-shadow: none;
  }

  /* beatSync 挂载（38 号票）：`beat-live`/`idle` 由 `attachBeatSync` 写入 `<main>`，见 `Results.svelte` 原注释。 */
  :global(main.beat-live) .rank-glow {
    filter: blur(calc(var(--rank-glow) + var(--u) * 10 * var(--beat-pulse, 0)));
  }
  :global(main.idle) .rank-glow {
    filter: blur(calc(var(--rank-glow) + var(--u) * 4 * var(--beat-pulse, 0)));
  }

  /* 闪光层：官方 `RankText.cs:73-96`，模糊 35、放大 1.8、加法混合；字 `Shadow = false`（`RankText.cs:93`）。 */
  .flash {
    position: absolute;
    left: 50%;
    top: 50%;
    font-family: var(--font-family-rank);
    font-size: calc(var(--u) * 76);
    font-weight: var(--font-weight-bold);
    white-space: nowrap;
    transform: translate(-50%, -50%) scale(1.8);
    filter: blur(calc(var(--u) * 35));
    mix-blend-mode: plus-lighter;
    pointer-events: none;
    text-shadow: none;
  }

  /* 白色大光晕：官方 `RankText.cs:54-72`，150 见方、模糊 85、加法混合。 */
  .super-flash {
    position: absolute;
    left: 50%;
    top: 50%;
    width: calc(var(--u) * 150);
    height: calc(var(--u) * 150);
    background: #fff;
    transform: translate(-50%, -50%);
    filter: blur(calc(var(--u) * 85));
    mix-blend-mode: plus-lighter;
    pointer-events: none;
  }

  /* 失败的 S（官方 `RankText(ScoreRank.S)`，`Shadow = false`）：字族、字重同圈心字母，不加阴影。 */
  .failed-s {
    position: absolute;
    font-family: var(--font-family-rank);
    font-size: calc(var(--u) * 76);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    text-shadow: none;
  }
</style>

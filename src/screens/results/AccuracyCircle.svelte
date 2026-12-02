<script lang="ts">
  // 结算页右侧的 D 形评级盘（#17 PR-2，照官方 V2 `osu.Game/Screens/RankingV2/Argon/ArgonScoreRankDisplay.cs`，`latest-20261126`）。
  // 文件名与 `results-accuracy-circle` 沿用 46g 起的准确率圈（V1 `AccuracyCircle.cs`）：入场时间线、声音、填环的时钟都没变，换的是画面。
  //
  // 版式（单位数，`ArgonScoreRankDisplay.cs:73-136`）：
  //   - 640 见方的框贴屏幕右缘、竖直居中（`:74-77`，`Anchor.CentreRight`），框里一块 1280 × 640、圆角取短边一半的底板（`:82-96`），被框裁掉右半，
  //     看到的是左边一道半径 320 的圆弧、右边贴屏幕边的「D 形」盘；底色 Background4，横向 0.99 → 0.9 不透明（`:91-94`）。
  //   - 盘内留 20（`:100`），放 600 直径的分级环（`GradedCirclesV2.cs:80-82`：粗 0.08 × 半径、圆头；分段见 `rankDisc.ts` 的 `gradedRingSegments`）。
  //   - 评级图占盘内 0.7、等比（`:109-126`），上面一层加色副本（揭晓时 1 → 1.2 放大淡出）。
  //   - 右半边一层评级色的横向渐变光（`:129-136`，加色）：静止 0 → 0.3，揭晓时闪到 0.7 再用 1000 ms OutSine 落回（`:293-303`）；C 及以下 300 ms 淡入。
  //   - 够 S 只因 miss 得 A：字形与光一起红闪 2000 ms（`:339-349`）。
  // 状态全部由纯函数算（`rankDisc.ts`，填环仍是 `resultsAccuracyTimeline.ts`），这里只负责画。
  //
  // 有意偏离（PR 正文登记）：
  //   - 时刻沿用 PR-1（填环 450 起 3000 ms OutPow10、评级 1950 落下、声音时刻同 V1），不是 V2 的串行组时刻（见 `rankDisc.ts` 头注释）；
  //   - 环下面多画一道淡的整圈分级底（各段本色 0.16），未达到的评级也看得见，随 V1 的分级圈展开（150 起 800 ms）；
  //   - 评级图是自绘的 SVG（`rankGlyph.ts`），官方是 osu-resources 的贴图，不能用；
  //   - 盘随组 0 从右侧 50 滑入并淡入（官方 V2 的盘没有入场动画）；
  //   - 评级后面一层评级色的径向光跟着节拍呼吸（`.rank-glow`，PR-1 的节拍源；只改 opacity，不再逐帧改 `filter`）。
  //
  // 环画在一张 `<canvas>` 上（205：进度每帧在变，canvas 自成一层，改位图不连累页面其余部分重画）。
  import { untrack } from 'svelte'
  import { ScoreRank } from '../../scoring/rank.ts'
  import { uiSounds } from '../../audio/ui/uiSounds.ts'
  import type { UiOneShotHandle } from '../../audio/ui/uiSoundHub.ts'
  import { scoreRankName } from '../resultsRank.ts'
  import type { AccuracyCutoffs } from '../../scoring/scoreProcessor.ts'
  import { svgDataUri } from '../../skin/svg/primitives.ts'
  import { TIMELINE_END, accuracyFillTarget, accuracyTimelineAt, isFailedSDueToMisses } from '../resultsAccuracyTimeline.ts'
  import { resultsNow } from './resultsClock.ts'
  import { cuesDue, nextScoreTick, resultsSoundCues } from './resultsSounds.ts'
  import { gradedRingSegments, rankDiscAt, ringSegmentRevealEnd } from './rankDisc.ts'
  import { glyphPalette, rankGlyphSvg } from './rankGlyph.ts'
  import { panelEntryAt } from './resultsEntry.ts'

  interface Props {
    /** 本局评级（已经过银色升级；失败为 `ScoreRank.F`）。 */
    rank: ScoreRank
    accuracy: number
    /** 本局是否开了 HD / FL：只影响徽章的 SH / XH 与声音。 */
    silver: boolean
    /** 评级的展示文本（`computeRankDisplay` 的结果）：读屏与 `results-rank` 的文字。 */
    text: string
    /** 评级颜色的 CSS 变量名（`--rank-*`）。 */
    cssVar: string
    /** 是否播入场时间线。false 时直接是终态（官方 `FinishAnimating`）。 */
    playTimeline: boolean
    /** 本局模式的截断准确率（`accuracyCutoffsForMode`）。 */
    cutoffs: AccuracyCutoffs
  }

  let { rank, accuracy, silver, text, cssVar, playTimeline, cutoffs }: Props = $props()

  /** 盘内分级环的直径（`:100` 的 20 边距，640 − 2 × 20）与粗细（`GradedCirclesV2.cs:80` `InnerRadius = 0.08`）。 */
  const RING_SIZE = 600
  const RING_THICKNESS = (RING_SIZE / 2) * 0.08

  // 时间线的时钟：挂载时刻起算，每一帧在同一个回调里取 `resultsNow()`（可注入，见 `resultsClock.ts`）。终态写 `Infinity`。
  let elapsed = $state(Number.POSITIVE_INFINITY)

  // 入场音（时刻表与出处在 `resultsSounds.ts`）：只在这条时间线播放时出声；离开结算页（`exitScreen`）后不再触发，已起播的掌声停（官方 `ResultsScreen.OnExiting`）。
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
  const segments = $derived(gradedRingSegments(cutoffs))
  /** 够 S、只因 miss 拿到 A（官方 `isFailedSDueToMisses`，`ArgonScoreRankDisplay.cs:181`）。 */
  const failedS = $derived(isFailedSDueToMisses(rank, accuracy, cutoffs))
  const disc = $derived(rankDiscAt(rank, failedS, elapsed))
  const entry = $derived(panelEntryAt(0, elapsed))

  function rankVar(r: ScoreRank): string {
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
      case ScoreRank.D:
        return '--rank-d'
      default:
        return '--rank-f'
    }
  }

  // ---- 读一次颜色（画布与 data URI 不认 `var()`）----
  const RANK_VARS = ['--rank-x', '--rank-s', '--rank-a', '--rank-b', '--rank-c', '--rank-d']
  /** 红闪的颜色（官方 `Colour4.Red`，`ArgonScoreRankDisplay.cs:343`）：本仓的危险色令牌。 */
  const RED_VAR = '--danger'

  let discEl = $state<HTMLElement | undefined>()
  let colours = $state.raw<Readonly<Record<string, string>> | null>(null)
  $effect(() => {
    const el = discEl
    if (!el) return
    const cs = getComputedStyle(el)
    const read = (name: string): string => cs.getPropertyValue(name).trim() || 'rgb(128, 128, 128)'
    colours = Object.fromEntries([...RANK_VARS, RED_VAR, cssVar].map((v) => [v, read(v)]))
  })

  function glyphUri(colour: string): string {
    const g = rankGlyphSvg(rank, glyphPalette(colour))
    return svgDataUri(g.width, g.height, g.body)
  }
  const glyphSrc = $derived(colours ? glyphUri(colours[cssVar] ?? 'rgb(128, 128, 128)') : null)
  const redGlyphSrc = $derived(colours && failedS ? glyphUri(colours[RED_VAR] ?? 'rgb(128, 128, 128)') : null)

  // ---- 画环 ----
  function drawRing(el: HTMLCanvasElement, px: number, palette: Readonly<Record<string, string>>, fill: number, trackProgress: number): void {
    const ctx = el.getContext('2d')
    if (!ctx) return
    if (el.width !== px || el.height !== px) {
      el.width = px
      el.height = px
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, px, px)
    const k = px / RING_SIZE
    ctx.setTransform(k, 0, 0, k, 0, 0)
    const c = RING_SIZE / 2
    const r = c - RING_THICKNESS / 2
    const angle = (f: number): number => -Math.PI / 2 + 2 * Math.PI * f
    ctx.lineWidth = RING_THICKNESS
    ctx.lineCap = 'round'
    // 底：整圈分级（本仓补的，见头注释），随分级圈展开。
    ctx.globalAlpha = 0.16
    for (const seg of segments) {
      const end = ringSegmentRevealEnd(seg, trackProgress)
      if (end === null) continue
      ctx.strokeStyle = palette[rankVar(seg.rank === ScoreRank.X ? ScoreRank.X : seg.rank)] ?? 'gray'
      ctx.beginPath()
      ctx.arc(c, c, r, angle(seg.start), angle(end))
      ctx.stroke()
    }
    // 填充到准确率（`GradedCircle.RevealProgress`）。
    ctx.globalAlpha = 1
    for (const seg of segments) {
      const end = ringSegmentRevealEnd(seg, fill)
      if (end === null) continue
      ctx.strokeStyle = palette[rankVar(seg.rank)] ?? 'gray'
      ctx.beginPath()
      ctx.arc(c, c, r, angle(seg.start), angle(end))
      ctx.stroke()
    }
  }

  let ringCanvas = $state<HTMLCanvasElement | undefined>()
  /** 画布的设备像素边长；0 = 还没量到（尺寸只从 ResizeObserver 来，挂载那一刻不同步读布局，350）。 */
  let ringPixels = $state(0)
  $effect(() => {
    const el = ringCanvas
    if (!el) return
    let cssSize = 0
    const measure = (): void => {
      if (cssSize <= 0) return
      ringPixels = Math.max(1, Math.round(cssSize * window.devicePixelRatio))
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

  // 进度、底的展开与尺寸都没变时不重画。
  let drawnKey = ''
  $effect(() => {
    const el = ringCanvas
    const px = ringPixels
    const palette = colours
    const fill = timeline.fill
    const track = timeline.gradeProgress
    if (!el || px === 0 || !palette) return
    const key = `${px}|${fill}|${track}`
    if (key === drawnKey) return
    drawnKey = key
    drawRing(el, px, palette, fill, track)
  })

  /** 分级环的段（测试读它核对分界；环本身在画布上，没有 DOM 节点）。 */
  const gradeSegmentsAttr = $derived(JSON.stringify(segments.map((seg) => ({ rank: seg.rank, start: seg.start, end: seg.end }))))
</script>

<div
  class="rank-disc"
  data-testid="results-accuracy-circle"
  data-elapsed={elapsed}
  data-fill={timeline.fill}
  data-grade-progress={timeline.gradeProgress}
  data-grade-segments={gradeSegmentsAttr}
  data-glyph-alpha={disc.glyphAlpha}
  data-additive-alpha={disc.additiveAlpha}
  data-additive-scale={disc.additiveScale}
  data-glow-alpha={disc.glowAlpha}
  data-red-alpha={disc.redAlpha}
  style:--disc-rank={`var(${cssVar})`}
  style:opacity={entry.opacity}
  style:transform={entry.offsetX === 0 ? undefined : `translateX(calc(var(--u) * ${-entry.offsetX}))`}
  bind:this={discEl}
>
  <div class="disc-plate" aria-hidden="true"></div>
  <!-- 节拍呼吸的评级色径向光（PR-1 的节拍源写 `--beat-pulse` 到这一层；只读 opacity）。 -->
  <div class="rank-glow" data-testid="results-rank-glow" aria-hidden="true"></div>
  <div class="disc-inner">
    <canvas class="ring" bind:this={ringCanvas} aria-hidden="true" data-testid="results-accuracy-ring"></canvas>
    <!-- `results-rank` 的文字就是评级文本（读屏与测试读 `textContent`），所以标签之间不留空白。 -->
    <div class="rank" data-testid="results-rank" data-rank={scoreRankName(rank)}
      >{#if glyphSrc}<img class="glyph" src={glyphSrc} alt="" style:opacity={disc.glyphAlpha} /><img
          class="glyph glyph-additive"
          src={glyphSrc}
          alt=""
          style:opacity={disc.additiveAlpha}
          style:transform={`scale(${disc.additiveScale})`}
        />{#if redGlyphSrc}<img class="glyph" src={redGlyphSrc} alt="" data-testid="results-rank-red" style:opacity={disc.redAlpha * disc.glyphAlpha} />{/if}{/if}<span
        class="visually-hidden">{text}</span
      ></div
    >
  </div>
  <div class="disc-glow" data-testid="results-rank-disc-glow" aria-hidden="true" style:opacity={disc.glowAlpha}></div>
  {#if failedS}
    <div class="disc-glow disc-glow-red" aria-hidden="true" style:opacity={disc.redAlpha}></div>
  {/if}
</div>

<style>
  /* 尺寸单位：结算页在屏幕层，一个官方单位是全局 `--u`。盘的边长由宿主给（`--disc`，长度，官方 640 单位，窄窗口时缩小，见 `Results.svelte`）。 */
  .rank-disc {
    position: relative;
    width: var(--disc);
    height: var(--disc);
    overflow: hidden;
    pointer-events: none;
    /* 入场时逐帧改不透明度与位移（`panelEntryAt`）：自成一层，只走合成。 */
    will-change: opacity, transform;
  }

  /* 底板：两倍宽、圆角取短边一半，右半被框裁掉（`:82-96`）。阴影同官方 `CreateShadowEdgeEffect`（半径 4、黑 0.2）。 */
  .disc-plate {
    position: absolute;
    top: 0;
    left: 0;
    width: 200%;
    height: 100%;
    border-radius: calc(var(--disc) / 2);
    background: linear-gradient(to right, color-mix(in srgb, var(--ov-background4) 99%, transparent), color-mix(in srgb, var(--ov-background4) 90%, transparent));
    box-shadow: 0 0 calc(var(--u) * 4) rgb(0 0 0 / 0.2);
  }

  /* 盘内留 20（`:100`，按盘边长的比例：20 / 640）。 */
  .disc-inner {
    position: absolute;
    inset: calc(var(--disc) * 20 / 640);
  }

  .ring {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    will-change: transform;
  }

  /* 评级图：盘内 0.7、等比居中（`:109-126`）。 */
  .rank {
    position: absolute;
    inset: 15%;
  }

  .glyph {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  .glyph-additive {
    mix-blend-mode: plus-lighter;
    will-change: opacity, transform;
  }

  /* 右半边的评级色光（`:129-136`）：横向渐变 透明 → 评级色，加色混合；峰值不透明度由脚本给（0.3 静止，揭晓时 0.7）。 */
  .disc-glow {
    position: absolute;
    top: 0;
    right: 0;
    width: 50%;
    height: 100%;
    background: linear-gradient(to right, transparent, var(--disc-rank));
    mix-blend-mode: plus-lighter;
    will-change: opacity;
  }

  .disc-glow-red {
    background: linear-gradient(to right, transparent, var(--danger));
  }

  /* 节拍呼吸：评级后面一层预先画好的径向光，只改 opacity（不再逐帧改 `filter: blur`）。`--beat-pulse` 由 `attachBeatSync` 逐帧写在这一层上。 */
  .rank-glow {
    position: absolute;
    inset: 12%;
    border-radius: 50%;
    background: radial-gradient(closest-side, color-mix(in srgb, var(--disc-rank) 55%, transparent), transparent);
    mix-blend-mode: plus-lighter;
    opacity: 0.12;
    /* 自己一层：节拍每帧改它的不透明度，只在合成器上做，不连累盘的其余部分重新光栅（205）。 */
    will-change: opacity;
  }

  :global(main.beat-live) .rank-glow {
    opacity: calc(0.12 + 0.22 * var(--beat-pulse, 0));
  }

  :global(main.idle) .rank-glow {
    opacity: calc(0.12 + 0.08 * var(--beat-pulse, 0));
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

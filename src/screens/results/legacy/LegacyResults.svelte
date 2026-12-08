<script lang="ts">
  // #198 档 2：旧版皮肤的结算页（导入的 `.osk` 且设置为「对齐 stable」，皮肤带 `ranking-panel` 时由 `Results.svelte` 换上）。
  //
  // 照官方 tag `2026.1117.0-lazer` 的 `osu.Game/Screens/RankingV2/Legacy/*` 与 `LegacySkin.cs:478-583` 的组装（版式数字与时序在 `legacyRanking.ts`）：
  //   背景光、页头黑条与三行字、`ranking-title`、面板（`ranking-panel`、总分、各模式的判定图与计数、最大连击、准确率）、`ranking-graph`、
  //   `ranking-perfect`、大评级（`ranking-{评级}`）、重试与回放按钮（`ranking-retry` / `pause-retry`、`ranking-replay` / `pause-replay`）。
  //
  // 坐标系：官方屏幕层是 1024 × 768 的「保尺寸填充」（`DrawSizePreservingFillContainer` 的 Minimum 策略），一个逻辑单位 = `--lr-u` 像素
  // = min(区域宽 / 1024, 区域高 / 768)；锚在左上的从左缘量，锚在右上的从右缘量；比 4:3 高的屏上坐标系往下延伸（内容贴顶，同官方）。
  // 区域是工具栏与本仓底栏之间的那块：底栏不透明，盖在坐标系上会挡住最下面的回放钮（官方 V2 没有接进正式流程，没有可照的底栏关系）。
  //
  // 回退（工单「共同底座」）：只问玩家导入的那一层；某张图缺了或解不出来，那一件就画本仓的样子——大评级写评级字母，分数字体缺 `{前缀}-0` 时用本仓的字，
  // 判定图缺了只写计数；装饰件（标题、血量图框、完美标记）缺了不画。重试、回放两张图都缺时不在这里画按钮，由底栏的本仓按钮接手（`Results.svelte`）。
  //
  // 没做的部分（写进回报）：
  //   - 血量曲线：官方只在成绩带回放数据时画（`LegacyRankingHealthGraph.cs:114-127`）；本仓的成绩状态里没有血量历史，所以和官方没有数据时一样只画图框。
  //   - 背景光的贴图 `ranking-background-overlay` 官方取自 lazer 自带资源、不从皮肤读（`LegacyRankingBackgroundOverlay.cs:30-32`），那份资源不可抄：
  //     这里画一份本仓原创的放射光（内联 SVG），位置、加色混合与 20 s 一圈照官方。
  //   - mods 显示与在线排名按钮（`SkinnableModDisplay`、`LegacyOnlineRankingButton`）不在工单的「包含」里，没做。
  import { onMount, untrack } from 'svelte'
  import type { RulesetId } from '../../../beatmap/types.ts'
  import type { HitResult } from '../../../scoring/hitResult.ts'
  import type { ScoreRank } from '../../../scoring/rank.ts'
  import { layoutLegacyText, legacyGlyphTextureNames, type LegacyTextLayout } from '../../../skin/legacyFont.ts'
  import { metadataText, t } from '../../../i18n/index.ts'
  import { ResultsStrings } from '../../../i18n/strings/results.ts'
  import type { ResultsBeatmapInfo } from '../../resultsTypes.ts'
  import { resultsNow } from '../resultsClock.ts'
  import {
    BACKGROUND_ROTATION_MS,
    BUTTON_FADE_MS,
    BUTTON_IDLE_OPACITY,
    ELEMENT_TEXT_SCALE,
    MIN_TOUCH_TARGET_PX,
    elementStateAt,
    formatLegacyTotalScore,
    gradeStateAt,
    legacyButtonLift,
    legacyButtonsInRow,
    legacyRankingCounts,
    legacyRankingPanel,
    legacyRankingScreenLayout,
    legacyRankingTimeline,
    legacyRankingTimelineEnd,
    legacyScoreTextAt,
    legacyUnitPx,
    perfectStateAt,
    usesNewRankingLayout,
    type LegacyRankingElementSpec,
  } from './legacyRanking.ts'
  import {
    legacyScoreFont,
    legacySkinVersion,
    rankingGradeTextureName,
    skinElementTexture,
    skinTexture,
    type LegacyRankingSkin,
    type SkinTexture,
  } from './legacyRankingAssets.ts'
  import { skinImageSize, type ImageSize } from './skinImageSize.ts'

  interface Props {
    /** 玩家导入的那一层（`activeStableLegacyLayer()`）。 */
    layer: LegacyRankingSkin
    ruleset: RulesetId
    counts: ReadonlyMap<HitResult, number>
    totalScore: number
    accuracy: number
    maxCombo: number
    /** 显示的评级（银色已升级、失败为 F）。 */
    rank: ScoreRank
    /** 缺大评级图时的回退：本仓的评级字母与它的颜色变量。 */
    rankText: string
    rankColourVar: string
    /** 满连（`IsPerfect`：最大连击等于可达连击）。 */
    perfect: boolean
    beatmapInfo?: ResultsBeatmapInfo
    playedOnText: string | null
    playTimeline: boolean
    /** 重试钮的皮肤图（调用方按候选顺序取好；`null` = 不在这里画重试钮）。 */
    retry: SkinTexture | null
    onRetry?: () => void
    replay: SkinTexture | null
    onWatchReplay?: () => void
    /** 按钮按下的声音（官方 `menuhit`，走界面音效通道）。 */
    onButtonSound: (which: 'retry' | 'replay') => void
    /** 大评级开始落下的那一刻（只在播入场时间线时）。 */
    onGradeAppear?: () => void
    portrait: boolean
    /** 触屏手机：工具栏是 `安全区 + max(工具栏高, 44px)`（`Toolbar.svelte`），比结算页留给它的 `--toolbar-height` 高，页头要往下让开这一截。 */
    phoneTouch: boolean
    /** 底栏在屏底占的高（px；手机上返回钮至少 44 px，取两者大）：舞台铺到屏底，底栏浮在上面，按钮要让开它。 */
    footerInsetPx: number
    /** 触屏：按钮的命中区至少 44 px（见样式里的 `[data-touch-hit]`）。 */
    touchHit: boolean
  }

  let {
    layer,
    ruleset,
    counts,
    totalScore,
    accuracy,
    maxCombo,
    rank,
    rankText,
    rankColourVar,
    perfect,
    beatmapInfo,
    playedOnText,
    playTimeline,
    retry,
    onRetry,
    replay,
    onWatchReplay,
    onButtonSound,
    onGradeAppear,
    portrait,
    phoneTouch,
    footerInsetPx,
    touchHit,
  }: Props = $props()

  const newLayout = $derived(usesNewRankingLayout(legacySkinVersion(layer)))
  const screen = $derived(legacyRankingScreenLayout(newLayout))
  const panel = $derived(legacyRankingPanel(ruleset, legacyRankingCounts(ruleset, counts), maxCombo, accuracy, newLayout))
  const timeline = $derived(legacyRankingTimeline(panel))
  const scoreFinal = $derived(formatLegacyTotalScore(totalScore))
  const font = $derived(legacyScoreFont(layer))

  const tex = $derived({
    panel: skinTexture(layer, 'ranking-panel'),
    title: skinTexture(layer, 'ranking-title'),
    graph: skinTexture(layer, 'ranking-graph'),
    perfect: skinTexture(layer, 'ranking-perfect'),
    grade: skinTexture(layer, rankingGradeTextureName(rank)),
    maxCombo: skinTexture(layer, panel.maxCombo.name),
    accuracy: skinTexture(layer, panel.accuracy.name),
  })
  const elementTex = $derived(panel.elements.map((e) => skinElementTexture(layer, e.name)))
  const glyphTex = $derived(
    new Map(
      font === null
        ? []
        : legacyGlyphTextureNames(font.prefix)
            .map((name) => [name, skinTexture(layer, name)] as const)
            .filter((entry): entry is readonly [string, SkinTexture] => entry[1] !== null),
    ),
  )

  // ---- 贴图尺寸：全部解完再摆（`data:` URI，毫秒级） ----
  let sizes = $state<ReadonlyMap<string, ImageSize>>(new Map())
  let ready = $state(false)
  $effect(() => {
    const all = [...Object.values(tex), ...elementTex, ...glyphTex.values(), retry, replay].filter((x): x is SkinTexture => x !== null)
    let cancelled = false
    ready = false
    void Promise.all(all.map(async (x) => [x.url, await skinImageSize(x.url, x.name)] as const)).then((entries) => {
      if (cancelled) return
      const map = new Map<string, ImageSize>()
      for (const [url, size] of entries) if (size !== null) map.set(url, size)
      sizes = map
      ready = true
    })
    return () => {
      cancelled = true
    }
  })

  /** 显示尺寸（逻辑单位）：原生像素 / ScaleAdjust。没有这张图或解不出来时 `null`。 */
  function dims(x: SkinTexture | null): { readonly w: number; readonly h: number } | null {
    if (x === null) return null
    const size = sizes.get(x.url)
    return size === undefined ? null : { w: size.width / x.scale, h: size.height / x.scale }
  }

  /** 皮肤字形排一行（`LegacySpriteText`：字距 = -overlap，`fixedWidth` 只给总分）。 */
  function glyphLayout(text: string, overlap: number, fixedWidth: boolean): LegacyTextLayout | null {
    if (font === null) return null
    return layoutLegacyText(text, {
      prefix: font.prefix,
      overlap,
      fixedWidth,
      lookup: (name) => {
        const d = dims(glyphTex.get(name) ?? null)
        return d === null ? null : { width: d.w, height: d.h }
      },
    })
  }

  // ---- 入场时间线（可注入的结算页时钟 `resultsNow`，与本页其余动画同一个） ----
  let elapsed = $state(Number.POSITIVE_INFINITY)
  $effect(() => {
    if (!ready || !playTimeline) {
      elapsed = Number.POSITIVE_INFINITY
      return
    }
    const gradeStart = untrack(() => timeline.gradeStart)
    const end = untrack(() => legacyRankingTimelineEnd(timeline, scoreFinal))
    const start = resultsNow()
    let gradeFired = false
    let frame = 0
    const tick = (): void => {
      const e = resultsNow() - start
      if (!gradeFired && e >= gradeStart) {
        gradeFired = true
        untrack(() => onGradeAppear?.())
      }
      if (e < end) {
        elapsed = e
        frame = requestAnimationFrame(tick)
      } else {
        elapsed = Number.POSITIVE_INFINITY
      }
    }
    elapsed = 0
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  })

  // ---- 区域与单位 ----
  let rootEl: HTMLElement | undefined = $state()
  let areaW = $state(0)
  let areaH = $state(0)
  /** 视口高：舞台铺到屏底，单位按它算（同暂停层）。 */
  let viewportH = $state(0)
  onMount(() => {
    if (!rootEl) return
    // 尺寸读布局尺寸（`contentRect`），不读 `getBoundingClientRect`：结算页入场时外层有缩放动画，变换中的矩形会把单位与按钮上让量算错，
    // 而动画结束时布局尺寸不变、观察器不会再报。
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect
      if (!rect) return
      areaW = rect.width
      areaH = rect.height
      viewportH = window.innerHeight
    })
    observer.observe(rootEl)
    const onResize = (): void => {
      viewportH = window.innerHeight
    }
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
  })
  const lu = $derived(areaH > 0 ? legacyUnitPx({ widthPx: areaW, viewportHeightPx: viewportH }) : 0)

  const retryDims = $derived(dims(retry))
  const replayDims = $derived(dims(replay))
  /** 竖屏里按钮缩到 44 px 以下时改排在底部一行（`legacyButtonsInRow`）。 */
  const buttonsInRow = $derived(
    legacyButtonsInRow({
      portrait,
      unitPx: lu,
      buttonHeights: [retryDims, replayDims].filter((d) => d !== null).map((d) => d.h),
    }),
  )

  /** 按钮按官方坐标会落进底栏时，两个一起往上让的像素数（`legacyButtonLift`）。竖屏按钮列不用它。 */
  const buttonLift = $derived(
    buttonsInRow
      ? 0
      : legacyButtonLift({
          unitPx: lu,
          areaHeightPx: areaH,
          // 再留 4 px 缝：量到的底栏高是取整的（`offsetHeight`），按钮下缘不贴着底栏上沿。
          bottomInsetPx: footerInsetPx + 4,
          minHitPx: touchHit ? MIN_TOUCH_TARGET_PX : 0,
          buttons: [
            ...(retry !== null && retryDims !== null ? [{ y: screen.retry.y, height: retryDims.h }] : []),
            ...(replay !== null && replayDims !== null ? [{ y: screen.replay.y, height: replayDims.h }] : []),
          ],
        }),
  )

  /** 竖屏回退里按钮的共同缩放（像素 / 单位）：较高的那张图高 44 px，两张图之间的大小关系照官方。 */
  const rowScale = $derived(MIN_TOUCH_TARGET_PX / Math.max(1, ...[retryDims, replayDims].filter((d) => d !== null).map((d) => d.h)))

  // ---- 摆放 ----
  interface Place {
    readonly x: number
    readonly y: number
    readonly w: number
    readonly h: number
    /** 锚在右缘（x 从右缘量，负数向左）。 */
    readonly right?: boolean
    /** 原点在图里的比例位置（0..1）。 */
    readonly ox?: number
    readonly oy?: number
    readonly scale?: number
    readonly rotate?: number
    readonly opacity?: number
    /** 在单位坐标之外再往下挪的像素（负数向上；按钮让底栏用）。 */
    readonly dyPx?: number
  }

  /** 一件的样式：左上角放在「锚点 + 位置」，再绕原点缩放、旋转（官方 `Origin`）。 */
  function place(p: Place): string {
    const left = p.right ? `calc(100% + var(--lr-u) * ${p.x})` : `calc(var(--lr-u) * ${p.x})`
    const transforms: string[] = []
    if (p.scale !== undefined && p.scale !== 1) transforms.push(`scale(${p.scale})`)
    if (p.rotate) transforms.push(`rotate(${p.rotate}deg)`)
    transforms.push(`translate(${-(p.ox ?? 0) * 100}%, ${-(p.oy ?? 0) * 100}%)`)
    const parts = [`left: ${left}`, `top: calc(var(--lr-u) * ${p.y} + ${p.dyPx ?? 0}px)`, `width: calc(var(--lr-u) * ${p.w})`, `height: calc(var(--lr-u) * ${p.h})`, `transform: ${transforms.join(' ')}`]
    if (p.opacity !== undefined && p.opacity !== 1) parts.push(`opacity: ${p.opacity}`)
    return parts.join('; ')
  }

  const scoreShown = $derived(legacyScoreTextAt(scoreFinal, elapsed, Math.random))
  /** 总分的字距：新版式固定 2（`LegacyRankingPanel.cs:127-128`），否则皮肤的 ScoreOverlap。 */
  const scoreOverlap = $derived(panel.score.spacing === null ? (font?.overlap ?? 0) : -panel.score.spacing)
  const grade = $derived(gradeStateAt(elapsed, timeline.gradeStart, rank))
  const perfectState = $derived(perfectStateAt(elapsed, timeline.perfectStart, perfect))
  const gradeDims = $derived(dims(tex.grade))

  const artistTitle = $derived(beatmapInfo ? `${metadataText(beatmapInfo.artist, beatmapInfo.artistUnicode)} - ${metadataText(beatmapInfo.title, beatmapInfo.titleUnicode)} [${beatmapInfo.version}]` : null)

  function pressRetry(): void {
    onButtonSound('retry')
    onRetry?.()
  }
  function pressReplay(): void {
    onButtonSound('replay')
    onWatchReplay?.()
  }

  /** 入场中的判定件（面板里第 `i` 个），覆盖层要画在最上面（`LegacyRankingPanel.cs:344-354` 用代理提层）。 */
  const elementOrder = $derived([...panel.elements.keys()].sort((a, b) => Number(panel.elements[a]!.overlay) - Number(panel.elements[b]!.overlay)))
</script>

{#snippet glyphs(text: string, overlap: number, fixedWidth: boolean, style: string, testid: string, label: string, fallbackSize: number)}
  {@const row = glyphLayout(text, overlap, fixedWidth)}
  {#if row !== null && row.glyphs.length > 0}
    <span class="lr-glyphs" data-testid={testid} data-font="skin" role="img" aria-label={label} style={`${style}; width: calc(var(--lr-u) * ${row.width}); height: calc(var(--lr-u) * ${row.height})`}>
      {#each row.glyphs as g, i (i)}
        <img class="lr-glyph" alt="" src={glyphTex.get(g.textureName)?.url} style:left={`calc(var(--lr-u) * ${g.x})`} style:width={`calc(var(--lr-u) * ${g.width})`} style:height={`calc(var(--lr-u) * ${g.height})`} />
      {/each}
    </span>
  {:else}
    <!-- 皮肤没有分数字体：本仓的字（字号是本仓选的值，约等于常见分数字形的高）。 -->
    <span class="lr-text-fallback" data-testid={testid} data-font="native" role="img" aria-label={label} style={`${style}; font-size: calc(var(--lr-u) * ${fallbackSize})`}><span aria-hidden="true">{text}</span></span>
  {/if}
{/snippet}

{#snippet element(spec: LegacyRankingElementSpec, texture: SkinTexture | null, start: number, testid: string, label: string, textFinal: string | null)}
  {@const st = elementStateAt(elapsed, start, spec)}
  {@const d = dims(texture)}
  {#if d !== null && texture !== null}
    {@const origin = spec.origin === 'centre' ? 0.5 : 0}
    <span
      class="lr-sprite"
      class:is-tinted={spec.colour !== null}
      data-testid={`${testid}-image`}
      data-texture={texture.name}
      style={`${place({ x: spec.position.x, y: spec.position.y, w: d.w, h: d.h, ox: origin, oy: origin, scale: st.scale, rotate: spec.rotationDeg, opacity: st.opacity })}; --lr-tint: ${spec.colour ?? 'transparent'}; --lr-mask: url("${texture.url}")`}
      ><img alt="" src={texture.url} /></span
    >
  {/if}
  {#if spec.text !== null}
    {@render glyphs(
      spec.text,
      font?.overlap ?? 0,
      false,
      `left: calc(var(--lr-u) * ${spec.position.x + spec.textPosition.x + st.textOffsetX}); top: calc(var(--lr-u) * ${spec.position.y + spec.textPosition.y}); transform: scale(${ELEMENT_TEXT_SCALE}); transform-origin: 0 0; opacity: ${st.textOpacity}`,
      testid,
      label.length > 0 ? `${label} ${textFinal ?? spec.text}` : (textFinal ?? spec.text),
      28,
    )}
  {/if}
{/snippet}

{#snippet button(which: 'retry' | 'replay', texture: SkinTexture, d: { w: number; h: number }, y: number, label: string, onpress: () => void)}
  <button
    type="button"
    class="lr-button"
    data-testid={`results-legacy-${which}`}
    data-texture={texture.name}
    aria-label={label}
    style={buttonsInRow ? `--lr-button-w: ${d.w * rowScale}px; --lr-button-h: ${d.h * rowScale}px` : place({ x: 0, y, w: d.w, h: d.h, right: true, ox: 1, oy: 0.5, dyPx: -buttonLift })}
    style:--lr-fade={`${BUTTON_FADE_MS}ms`}
    style:--lr-idle={BUTTON_IDLE_OPACITY}
    onclick={onpress}><img alt="" src={texture.url} /></button
  >
{/snippet}

<section class="lr-root" class:is-ready={ready && lu > 0} data-testid="results-legacy" data-ready={ready ? 'true' : 'false'} data-layout={newLayout ? 'new' : 'old'} data-elapsed={elapsed} bind:this={rootEl} data-phone-touch={phoneTouch ? '' : undefined} data-touch-hit={touchHit ? '' : undefined} data-button-lift={buttonLift} style:--lr-u={`${lu}px`} style:--lr-footer-inset={`${footerInsetPx}px`}>
  <h1 class="lr-visually-hidden">{t(ResultsStrings.heading)}</h1>
  <div class="lr-canvas">
    <!-- 背景光（官方 `LegacyRankingBackgroundOverlay`）：本仓原创的放射光，加色混合，20 s 一圈；锚右上、中心原点。 -->
    <div class="lr-overlay" aria-hidden="true" style={place({ x: screen.backgroundOverlay.x, y: screen.backgroundOverlay.y, w: 640, h: 640, right: true, ox: 0.5, oy: 0.5 })} style:--lr-spin={`${BACKGROUND_ROTATION_MS}ms`}>
      <svg viewBox="-100 -100 200 200" aria-hidden="true" focusable="false">
        <defs>
          <radialGradient id="lr-ray-fade">
            <stop offset="0" stop-color="#fff" stop-opacity="0.16" />
            <stop offset="1" stop-color="#fff" stop-opacity="0" />
          </radialGradient>
        </defs>
        {#each Array.from({ length: 16 }, (_, i) => i) as i (i)}
          <path d="M0 0 L-7 -100 L7 -100 Z" fill="url(#lr-ray-fade)" transform={`rotate(${i * 22.5})`} />
        {/each}
      </svg>
    </div>

    <!-- 页头（`LegacySkin.cs:503-523`）：黑条铺满宽度，字号照官方（22 / 16 / 16 × 1.6 单位）。官方三行是给拉丁窄字体的固定 y（0、20、34 × 1.6），
         换成 CJK 字体行高变大会叠在一起：这里三行纵向排、行高随字号（1.1 倍），黑条至少官方的高；
         左边留 max(8 px, 10 单位) 的内边距（官方第一行贴 x = 0，CJK 字贴边会被裁）。 -->
    <div class="lr-header" data-testid="results-legacy-header" style={`min-height: calc(var(--lr-u) * ${screen.header.y + screen.header.height})`}>
      {#if artistTitle !== null}
        <p class="lr-line" data-testid="results-legacy-title-line" style={`font-size: calc(var(--lr-u) * ${screen.artistTitle.fontSize})`}>{artistTitle}</p>
      {/if}
      {#if beatmapInfo?.creator}
        <p class="lr-line" style={`font-size: calc(var(--lr-u) * ${screen.creator.fontSize})`}>{t(ResultsStrings.mappedBy)} {beatmapInfo.creator}</p>
      {/if}
      {#if playedOnText !== null}
        <p class="lr-line" style={`font-size: calc(var(--lr-u) * ${screen.playedBy.fontSize})`}>{playedOnText}</p>
      {/if}
    </div>
    {#if dims(tex.title) !== null && tex.title !== null}
      {@const d = dims(tex.title)!}
      <img class="lr-image" alt="" data-testid="results-legacy-ranking-title" src={tex.title.url} style={place({ x: screen.title.x, y: screen.title.y, w: d.w, h: d.h, right: true, ox: 1, oy: 0 })} />
    {/if}

    <!-- 面板（`LegacyRankingPanel`）：锚左上。 -->
    <div class="lr-panel" style={`left: calc(var(--lr-u) * ${screen.panel.x}); top: calc(var(--lr-u) * ${screen.panel.y})`}>
      {#if dims(tex.panel) !== null && tex.panel !== null}
        {@const d = dims(tex.panel)!}
        <img class="lr-image" alt="" data-testid="results-legacy-panel" src={tex.panel.url} style={place({ x: 0, y: 0, w: d.w, h: d.h })} />
      {/if}
      {@render glyphs(
        scoreShown,
        scoreOverlap,
        true,
        `left: calc(var(--lr-u) * ${panel.score.position.x}); top: calc(var(--lr-u) * ${panel.score.position.y}); transform: translate(-50%, -50%) scale(${panel.score.scale})`,
        'results-legacy-score',
        scoreFinal,
        40,
      )}
      {#each elementOrder as i (i)}
        {@const spec = panel.elements[i]!}
        {@render element(spec, elementTex[i] ?? null, timeline.elementStarts[i] ?? 0, `results-legacy-element-${i}`, '', null)}
      {/each}
      {@render element(panel.maxCombo, tex.maxCombo, timeline.maxComboStart, 'results-legacy-combo', '', null)}
      {@render element(panel.accuracy, tex.accuracy, timeline.accuracyStart, 'results-legacy-accuracy', '', null)}
    </div>

    {#if dims(tex.graph) !== null && tex.graph !== null}
      {@const d = dims(tex.graph)!}
      <img class="lr-image" alt="" data-testid="results-legacy-graph" src={tex.graph.url} style={place({ x: screen.graph.x, y: screen.graph.y, w: d.w, h: d.h })} />
    {/if}
    {#if dims(tex.perfect) !== null && tex.perfect !== null}
      {@const d = dims(tex.perfect)!}
      <img class="lr-image" alt="" data-testid="results-legacy-perfect" data-perfect={perfect ? 'true' : 'false'} src={tex.perfect.url} style={place({ x: screen.perfect.x, y: screen.perfect.y, w: d.w, h: d.h, ox: 0.5, oy: 0.5, scale: perfectState.scale, opacity: perfectState.opacity })} />
    {/if}

    <!-- 大评级（`LegacyRankingGrade`）：锚右上、中心原点；高于 C 时叠一份加色的闪光。缺图时写本仓的评级字母。 -->
    {#if gradeDims !== null && tex.grade !== null}
      <span class="lr-grade" data-testid="results-legacy-grade" data-rank={tex.grade.name} data-source="skin" role="img" aria-label={rankText}>
        <img class="lr-image" alt="" src={tex.grade.url} style={place({ x: screen.grade.x, y: screen.grade.y, w: gradeDims.w, h: gradeDims.h, right: true, ox: 0.5, oy: 0.5, scale: grade.scale, opacity: grade.opacity })} />
        <img class="lr-image lr-additive" alt="" src={tex.grade.url} style={place({ x: screen.grade.x, y: screen.grade.y, w: gradeDims.w, h: gradeDims.h, right: true, ox: 0.5, oy: 0.5, scale: grade.flashScale, opacity: grade.flashOpacity })} />
      </span>
    {:else}
      <span class="lr-grade-fallback" data-testid="results-legacy-grade" data-rank={rankingGradeTextureName(rank)} data-source="native" role="img" aria-label={rankText} style={`left: calc(100% + var(--lr-u) * ${screen.grade.x}); top: calc(var(--lr-u) * ${screen.grade.y}); transform: translate(-50%, -50%) scale(${grade.scale}); opacity: ${grade.opacity}; color: var(${rankColourVar})`}><span aria-hidden="true">{rankText}</span></span>
    {/if}

    {#if !buttonsInRow}
      {#if retry !== null && retryDims !== null}{@render button('retry', retry, retryDims, screen.retry.y, t(ResultsStrings.retry), pressRetry)}{/if}
      {#if replay !== null && replayDims !== null}{@render button('replay', replay, replayDims, screen.replay.y, t(ResultsStrings.replay), pressReplay)}{/if}
    {/if}
  </div>
  {#if buttonsInRow}
    <!-- 竖屏回退：官方坐标里的按钮按宽度缩放后矮于 44 px，改成区域右下角的一列（重试在上、回放在下，同官方的顺序与右对齐）：
         两张图按同一个比例放大到较高的那张高 44 px；图比屏宽时从左边裁掉（这类图常在左边留大片透明，靠右的文字与图标保留）。 -->
    <div class="lr-button-row" data-testid="results-legacy-button-row">
      {#if retry !== null && retryDims !== null}{@render button('retry', retry, retryDims, 0, t(ResultsStrings.retry), pressRetry)}{/if}
      {#if replay !== null && replayDims !== null}{@render button('replay', replay, replayDims, 0, t(ResultsStrings.replay), pressReplay)}{/if}
    </div>
  {/if}
</section>

<style>
  /* 舞台从工具栏下沿铺到屏底（结算页 `main` 两行网格都跨），底栏排在后面、浮在舞台上（`Results.svelte` 把底栏钉在第 2 行）。 */
  .lr-root {
    grid-row: 1 / 3;
    grid-column: 1;
    position: relative;
    min-height: 0;
    overflow: hidden;
    visibility: hidden;
    text-align: left;
  }

  .lr-root.is-ready {
    visibility: visible;
  }

  /* 触屏手机上工具栏比 `--toolbar-height` 高（同 `App.svelte` 的 `.settings-overlay[data-phone-touch]`），让开多出来的那截。 */
  .lr-root[data-phone-touch] {
    margin-top: calc(var(--safe-top) + max(var(--toolbar-height), 44px) - var(--toolbar-height));
  }

  /* 页面标题只给读屏（写法同 `Results.svelte` 的 `.visually-hidden`）。 */
  .lr-visually-hidden {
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

  .lr-canvas {
    position: absolute;
    inset: 0;
  }

  .lr-canvas > *,
  .lr-panel > :global(*) {
    position: absolute;
  }

  .lr-panel {
    width: 0;
    height: 0;
  }

  .lr-image,
  .lr-sprite,
  .lr-glyphs,
  .lr-overlay {
    display: block;
    pointer-events: none;
  }

  .lr-sprite {
    isolation: isolate;
  }

  /* `place()` 的变换绕左上角（= 摆放点）做，见脚本里 `place` 的注释。 */
  .lr-image,
  .lr-sprite,
  .lr-overlay,
  .lr-canvas > .lr-button {
    transform-origin: 0 0;
  }

  .lr-sprite > img,
  .lr-button > img {
    display: block;
    width: 100%;
    height: 100%;
  }

  /* 乘色（官方 `Colour = ElementColour`）：只在图的不透明处乘一层色。 */
  .lr-sprite.is-tinted::after {
    content: '';
    position: absolute;
    inset: 0;
    background: var(--lr-tint);
    mix-blend-mode: multiply;
    mask: var(--lr-mask) 0 0 / 100% 100% no-repeat;
  }

  .lr-glyphs {
    position: absolute;
    transform-origin: center center;
  }

  .lr-glyph {
    position: absolute;
    top: 0;
    display: block;
  }

  .lr-text-fallback {
    position: absolute;
    color: #fff;
    font-family: var(--font-family-mono);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    white-space: nowrap;
    transform-origin: center center;
  }

  /* 加色混合（官方 `BlendingParameters.Additive`）。 */
  .lr-additive,
  .lr-overlay {
    mix-blend-mode: plus-lighter;
  }

  .lr-overlay > svg {
    display: block;
    width: 100%;
    height: 100%;
    animation: lr-spin var(--lr-spin) linear infinite;
  }

  @keyframes lr-spin {
    to {
      transform: rotate(360deg);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .lr-overlay > svg {
      animation: none;
    }
  }

  .lr-header {
    top: 0;
    left: 0;
    right: 0;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    box-sizing: border-box;
    padding-left: max(8px, calc(var(--lr-u) * 10));
    padding-right: max(8px, calc(var(--lr-u) * 10));
    background: #000;
  }

  .lr-line {
    max-width: 100%;
    margin: 0;
    overflow: hidden;
    color: #fff;
    font-family: var(--font-family-base);
    /* 行高 1.1 倍字号（随字号缩放）：三行 (22 + 16 + 16) × 1.6 × 1.1 ≈ 95 单位，正好落在官方 96 单位高的黑条里、面板（y = 102 单位）之上；
     * 中文与拉丁字的字形都在 1.1 倍的行盒里，相邻两行的字不会碰。用字体自己的行高（`normal`，中文常到 1.3 倍以上）三行会长出黑条、压到面板下面。 */
    line-height: 1.1;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .lr-grade {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }

  .lr-grade > .lr-image {
    position: absolute;
  }

  .lr-grade-fallback {
    font-family: var(--font-family-rank);
    font-size: calc(var(--lr-u) * 200);
    font-weight: var(--font-weight-bold);
    line-height: 1;
    transform-origin: center center;
    pointer-events: none;
  }

  /* 按钮（`LegacyRankingButton`）：平时 0.7，悬停 / 键盘焦点 1，200 ms（`:79-82`）。 */
  .lr-button {
    padding: 0;
    border: 0;
    background: transparent;
    cursor: pointer;
    opacity: var(--lr-idle);
    transition: opacity var(--lr-fade);
  }

  .lr-button:hover,
  .lr-button:focus-visible {
    opacity: 1;
  }

  .lr-button:focus-visible {
    outline: 2px solid var(--focus-ring);
    outline-offset: 2px;
  }

  /* 触屏：按官方缩放后的按钮可能矮于 44 px（横屏手机），命中区向上下撑到 44 px，画面不变。 */
  .lr-root[data-touch-hit] .lr-canvas .lr-button::before {
    content: '';
    position: absolute;
    left: 0;
    right: 0;
    top: 50%;
    height: max(100%, 44px);
    transform: translateY(-50%);
  }

  .lr-button-row {
    position: absolute;
    left: 0;
    right: 0;
    /* 舞台铺到屏底、底栏浮在上面：列底停在底栏（含手机上向上探出的返回钮，`--lr-footer-inset`）上方再留 24 px。 */
    bottom: calc(var(--lr-footer-inset) + 24px);
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    gap: 8px;
  }

  .lr-button-row > .lr-button {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: flex-end;
    width: min(var(--lr-button-w), 100%);
    height: max(var(--lr-button-h), 44px);
    overflow: hidden;
  }

  .lr-button-row > .lr-button > img {
    flex: none;
    width: var(--lr-button-w);
    height: var(--lr-button-h);
  }
</style>

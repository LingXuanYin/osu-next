<script lang="ts">
  // 148：跑马灯（官方 `osu.Game/Overlays/MarqueeContainer.cs`，点唱机的标题、艺术家与播放列表行用）。
  // 内容比容器（扣掉左右内边距）宽、且允许滚动时：内容复制一份、相隔 15 单位，以 50 单位 / 秒向左无缝循环；每一圈开头先停 `initialDelayMs`
  // （官方 `MoveToX(0).Delay(d).MoveToX(-target, t).Loop()` 把停留放在每一圈里）。不溢出（或不允许滚动）时不动：`align` 决定放哪（官方 `NonOverflowingContentAnchor`），
  // 溢出又不允许滚动的内容用省略号收尾（官方是直接裁掉；省略号是本仓的补充，让玩家知道后面还有字）。
  // 停止滚动（允许标志变假、内容不再溢出）：从此刻的位置 300 ms OutQuint 回 0（`MarqueeContainer.cs:127`）。
  // 用 Web Animation 推 `translate`（合成器上走，不触发布局）。`prefers-reduced-motion: reduce` 下不滚动，保留省略号（官方没有这条，本仓的无障碍约定）。
  // 尺寸都是官方单位 × `--s1`；时间线的计算在 `jukeboxOverlayMotion.ts` 的 `marqueeTimeline`。
  import type { Snippet } from 'svelte'
  import { onMount } from 'svelte'
  import { outQuint } from '../design/officialEasing.ts'
  import { MARQUEE_OVERFLOW_SPACING, MARQUEE_RESET_MS, marqueeTimeline } from './jukeboxOverlayMotion.ts'
  import { setProp, tweenTo } from './overlayMotion.ts'

  interface Props {
    /** 官方 `AllowScrolling`。 */
    allowScrolling?: boolean
    /** 官方 `InitialMoveDelay`（毫秒）。 */
    initialDelayMs?: number
    /** 不溢出时内容放哪：`center`（标题 / 艺术家）或 `start`（列表行）。 */
    align?: 'center' | 'start'
    /** 左右内边距（官方单位）。官方 `Padding = Horizontal 15`：只参与「溢出与否」的判断，不裁内容。 */
    paddingUnits?: number
    /** 一个官方单位的 CSS 长度（缺省 `var(--s1)`）。选歌页的标题楔形按自己的缩放（`var(--ss-u)`）排版，传它。间距、内边距、滚动速度都按这个单位。 */
    unit?: string
    /** 官方 `OverflowSpacing`（单位）：滚动时两份内容的间距，缺省 15；选歌页标题楔形 50（`BeatmapTitleWedge.cs:57-59`）。 */
    overflowSpacing?: number
    /** 内容变了就换一个值（比如文字本身）：内容换了要立刻重新量，不等尺寸观察器下一轮回调，免得换曲那几帧还拿着旧宽度在滚。 */
    contentKey?: string
    /** 内容本身，会渲染两份：主份（参数 false）与滚动时的补位份（参数 true，调用方在补位份里别带 data-testid 之类的标识）。 */
    children: Snippet<[boolean]>
  }
  let { allowScrolling = true, initialDelayMs = 1000, align = 'center', paddingUnits = 15, unit = 'var(--s1)', overflowSpacing = MARQUEE_OVERFLOW_SPACING, contentKey = '', children }: Props = $props()

  let rootEl: HTMLDivElement | null = $state(null)
  let flowEl: HTMLDivElement | null = $state(null)
  /** 主份里的内联文字壳：量内容的自然宽用它（块级的主份在不滚动时撑满容器，量它的 scrollWidth 会把「刚好放得下」量成溢出）。 */
  let textEl: HTMLSpanElement | null = $state(null)
  /** 一个官方单位的探针：宽 = `unit`，读它的计算宽得到像素。 */
  let probeEl: HTMLSpanElement | null = $state(null)
  let contentWidth = $state(0)
  let containerWidth = $state(0)
  let unitPx = $state(1)
  let reducedMotion = $state(false)

  const timeline = $derived(reducedMotion ? null : marqueeTimeline({ contentWidth, containerWidth, allowScrolling, initialDelayMs, unitPx, overflowSpacing }))
  const scrolling = $derived(timeline !== null)

  function measure(): void {
    if (!rootEl || !textEl) return
    const style = getComputedStyle(rootEl)
    // 用布局宽（offsetWidth / clientWidth），不用 getBoundingClientRect：浮层进场时外层有 scale 0.9 → 1 的动画，包围盒宽会被它缩小，量出来的一圈就短了 10%。
    containerWidth = rootEl.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    contentWidth = textEl.offsetWidth
    unitPx = (probeEl ? parseFloat(getComputedStyle(probeEl).width) : 0) || 1
  }

  onMount(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    reducedMotion = media.matches
    const onMedia = (e: MediaQueryListEvent): void => {
      reducedMotion = e.matches
    }
    media.addEventListener('change', onMedia)
    // 261 / F-04：挂载时不同步量。尺寸观察器开始观察后在这一帧排版之后、绘制之前必回调一次（规范的「初次观察」），第一帧画出来的就是量过的样子；
    // 同步量会在挂载它的那次脚本中途逼浏览器把刚挂上的整页先排一遍（选歌页新文档首进时 38 ms，排完同一帧还要再排）。
    const observer = new ResizeObserver(measure)
    if (rootEl) observer.observe(rootEl)
    if (textEl) observer.observe(textEl)
    return () => {
      media.removeEventListener('change', onMedia)
      observer.disconnect()
    }
  })

  // 内容换了：在这一帧绘制之前重新量（见 `contentKey`）。挂载那一次不量（交给尺寸观察器的初次回调，见 `onMount`）。
  let contentKeySeen = false
  $effect(() => {
    contentKey
    if (!contentKeySeen) {
      contentKeySeen = true
      return
    }
    measure()
  })

  // 一圈：先停在 0，再线性移 `travelPx`，无限循环。关键帧偏移 = 停留 / 一圈。
  $effect(() => {
    const tl = timeline
    const flow = flowEl
    if (!tl || !flow) return
    const stay = tl.cycleMs > 0 ? tl.delayMs / tl.cycleMs : 0
    const animation = flow.animate(
      [
        { translate: '0px 0px', offset: 0 },
        { translate: '0px 0px', offset: stay },
        { translate: `${-tl.travelPx}px 0px`, offset: 1 },
      ],
      { duration: tl.cycleMs, iterations: Infinity, easing: 'linear' },
    )
    return () => {
      // 停止：从此刻的位置 300 ms OutQuint 回 0（官方 `flow.ClearTransforms(); flow.MoveToX(0, 300, Easing.OutQuint)`）。
      const current = getComputedStyle(flow).translate
      animation.cancel()
      if (current && current !== 'none' && parseFloat(current) !== 0) {
        setProp(flow, 'translate', current)
        void tweenTo(flow, 'translate', '0px', MARQUEE_RESET_MS, outQuint)
      }
    }
  })
</script>

<div
  class="marquee"
  class:is-scrolling={scrolling}
  class:align-start={align === 'start'}
  bind:this={rootEl}
  style="padding-inline: calc({unit} * {paddingUnits})"
  data-testid="marquee"
  data-scrolling={scrolling ? 'true' : 'false'}
>
  <span class="marquee-probe" bind:this={probeEl} style="width: {unit}" aria-hidden="true"></span>
  <div class="marquee-flow" bind:this={flowEl} style={scrolling ? `gap: calc(${unit} * ${overflowSpacing})` : undefined}>
    <span class="marquee-main"><span class="marquee-text" bind:this={textEl}>{@render children(false)}</span></span>
    {#if scrolling}<span class="marquee-filler" aria-hidden="true"><span class="marquee-text">{@render children(true)}</span></span>{/if}
  </div>
</div>

<style>
  .marquee {
    box-sizing: border-box;
    width: 100%;
    text-align: center;
  }
  .marquee {
    position: relative;
  }
  .marquee-probe {
    position: absolute;
    height: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .marquee.align-start {
    text-align: left;
  }

  /* 不滚动：主份占满一行，放不下用省略号收尾。 */
  .marquee-flow {
    display: block;
  }
  .marquee-main {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* 滚动：两份并排（相隔 15 单位），整条随 `translate` 左移；不再裁、不要省略号。 */
  .marquee.is-scrolling .marquee-flow {
    display: flex;
    width: max-content;
  }
  .marquee.is-scrolling .marquee-main,
  .marquee.is-scrolling .marquee-filler {
    display: block;
    flex: 0 0 auto;
    overflow: visible;
    text-overflow: clip;
    white-space: nowrap;
  }
</style>

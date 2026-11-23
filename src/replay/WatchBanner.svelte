<script lang="ts">
  // 27-3b：回放横幅（官方 `ReplayPlayer.cs:111-127` 的 `ScrollingMessage`）。
  //
  // - 结构照官方「Watching <玩家> play <谱面> on <日期>」，三处半粗（`:112-120`）；整句是一条译文（`ReplayStrings.bannerText`），zh / ja / ko 自译。
  // - 顶部居中、Y = 96（`:122-127`）。整条横幅占满宽（`ScrollingMessage.cs:15`），文字从右缘外 10 个单位起（`:41`），
  //   每帧左移 Δt × 0.05 个单位（`:29-37`），整段越过左缘后回到右缘外重来。挂载起淡入 2000 ms OutQuint（`:25`）。
  //   这里的「单位」是官方屏幕层单位（61）：X、DrawWidth、0.05、10 都按它算，一个单位 = `--hud-u` 个屏幕像素，位置存单位、画出来时乘 u。
  //   纯函数见 `watchBanner.ts`。走墙钟：官方横幅挂在 `GameplayClockContainer` 的内容层下，那一层继承墙钟，回放暂停时照样滚动。
  // - 显隐不归这里：与回放面板同一个容器，由 Ctrl+H 一起淡入淡出（`ReplayOverlay.cs:36-44`，见 `Gameplay.svelte`）。
  import { onMount } from 'svelte'
  import { bannerFadeInAlpha, bannerFrame, bannerParts, bannerSpawn } from './watchBanner.ts'
  import { hudUnit } from '../screens/hud/hudLayout.ts'

  interface Props {
    playerName: string
    beatmapTitle: string
    dateText: string
  }
  let { playerName, beatmapTitle, dateText }: Props = $props()

  /** 整句译文拆成「普通文字 / 半粗的值」，占位符的位置各语言不同（`bannerParts`）。 */
  const parts = $derived(bannerParts(playerName, beatmapTitle, dateText))

  let hostEl: HTMLDivElement | undefined = $state()
  let textEl: HTMLParagraphElement | undefined = $state()
  /** 画到屏幕上的 translateX（px）= 官方单位的 X × u（`bannerFrame`）。X 本身（官方单位）只在帧循环里存，不进渲染。 */
  let screenX = $state(0)
  let alpha = $state(0)

  // 327：尺寸由 ResizeObserver 缓存，帧循环里不读布局（每帧读 clientWidth / offsetWidth 会强制同步排版，追帧时最贵）。
  // 量在 RO 的回调里（布局之后、绘制之前），与 `ArgonHud` 的 `measurePlayfield` 同一种做法。
  // 一个官方单位的屏幕像素（61）：回放浮层铺满游玩屏，单位同 HUD 与回放面板（`hudLayout.ts` 的 `hudUnit`，CSS 里的 `--hud-u` 是同一个量），
  // 取法同 `WatchControls.svelte`：用浮层（本组件的父元素）的宽高；浮层还没量过时是 0，帧循环等它量好再出生。
  onMount(() => {
    const host = hostEl
    const parent = host?.parentElement
    const text = textEl
    if (!host || !parent || !text) return
    const start = performance.now()
    let last = start
    /** 官方单位的 X；还没出生是 null。出生在第一个能换算的帧（浮层已量过、u > 0）：`ScrollingMessage.cs:26` 挂载时复位到 `DrawWidth + 10`。 */
    let x: number | null = null
    /** 缓存的尺寸：一个官方单位的屏幕像素（0 = 还没量过）、横幅宽、文字宽（屏幕像素）。 */
    let u = 0
    let hostWidthPx = 0
    let textWidthPx = 0
    const measure = (): void => {
      u = hudUnit(parent.clientWidth, parent.clientHeight)
      hostWidthPx = host.clientWidth
      textWidthPx = text.offsetWidth
    }
    // border-box：读的 clientWidth / offsetWidth 包含 padding 与 border，内容盒不变而 padding 变了也要重量。
    const observer = new ResizeObserver(measure)
    const box = { box: 'border-box' } as const
    observer.observe(parent, box)
    observer.observe(host, box)
    observer.observe(text, box)
    let raf = requestAnimationFrame(function frame(now: number) {
      alpha = bannerFadeInAlpha(now - start)
      if (u > 0) {
        const placed = x === null ? bannerSpawn(hostWidthPx, u) : bannerFrame(x, now - last, hostWidthPx, textWidthPx, u)
        x = placed.x
        screenX = placed.screenX
      }
      last = now
      raf = requestAnimationFrame(frame)
    })
    return () => {
      cancelAnimationFrame(raf)
      observer.disconnect()
    }
  })
</script>

<div class="watch-banner" data-testid="watch-banner" bind:this={hostEl}>
  <p class="message" bind:this={textEl} style:transform={`translateX(${screenX}px)`} style:opacity={alpha}>
    {#each parts as part, i (i)}{#if part.strong}<strong>{part.text}</strong>{:else}{part.text}{/if}{/each}
  </p>
</div>

<style>
  /* Y = 96 是 1024×768 参考画布上的官方单位（`ReplayPlayer.cs:122-127`），乘 HUD 单位 `--hud-u`（50a，`Gameplay.svelte` 的 `.watch-overlay` 定义）。
     此前换成百分比 96 / 768 = 12.5%：只在高度是短边时成立，竖屏与超宽屏上是错的。 */
  .watch-banner {
    position: absolute;
    top: calc(var(--hud-u) * 96);
    left: 0;
    right: 0;
    overflow: hidden;
    pointer-events: none;
  }

  .message {
    display: inline-block;
    margin: 0;
    white-space: nowrap;
    color: var(--text-primary);
    font-family: var(--font-family-base);
    font-size: calc(var(--hud-u) * 16);
    text-shadow: 0 1px 3px rgb(0 0 0 / 0.6);
  }

  strong {
    font-weight: var(--font-weight-semibold);
  }
</style>

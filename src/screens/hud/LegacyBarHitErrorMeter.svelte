<script lang="ts">
  // #10 A15：旧版横条误差条（官方 `LegacyBarHitErrorMeter.cs`，de07bcf、b45c1a2、06f2949，`2026.1204.0-tachyon`）。旧版整套布局里 osu / taiko / mania 用它（底部居中）；
  // 布局 JSON 里写了 `LegacyBarHitErrorMeter` 的也用它。常数与数据流在 `legacyBarHitErrorMeterModel.ts`，这里只画。
  //
  //   - 黑底 0.6、高 19.2，宽 = 最宽的色带；色带高 4.8、居中，每档宽 = 单侧窗 × 1.6，宽的在下、窄的叠在上（`:41-62`、`:78-88`）；
  //   - 正中白线 2.4 × 19.2（`:56-61`）；顶上朝下的三角箭头 10.2 × 4.8，横向位置 = 浮动误差，800 ms `Easing.Out`（`:68-75`、`:112`）；
  //   - 判定线：宽 3 / |Scale.X|、整条高、判定色、加法混合，透明度 0.4 后 10 s 线性淡出（`:100-107`、`:128-149`）。线画在一张画布上，每帧在 JS 里画（同竖条 342 的做法）。
  //   颜色照 `OsuColour.ForHitResult`（`judgementColourVar`；官方说颜色有意与 stable 不同）。
  import { judgementColourVar } from '../resultsBreakdown.ts'
  import { HitResult } from '../../scoring/hitResult.ts'
  import type { MeterWindow } from './hitErrorMeterModel.ts'
  import { placementStyle, type Placement } from './hudLayout.ts'
  import { bitmapSide } from './hitErrorLineRect.ts'
  import { LEGACY_BAR, legacyBarSpecs, legacyLineAlpha, legacyLineWidth, type LegacyBarLine } from './legacyBarHitErrorMeterModel.ts'

  interface Props {
    side: string
    windows: readonly MeterWindow[]
    lines: readonly LegacyBarLine[]
    /** 浮动误差（相对整条宽、以中心为 0）。 */
    floatingError: number
    placement: Placement
  }
  let { side, windows, lines, floatingError, placement }: Props = $props()

  const u = (n: number): string => `calc(var(--hud-u) * ${n})`
  const specs = $derived(legacyBarSpecs(windows))
  const lineWidthUnits = $derived(legacyLineWidth(placement.scale.x))

  let canvas: HTMLCanvasElement | undefined
  let cssW = 0
  let cssH = 0
  let devW: number | undefined
  let devH: number | undefined
  let frameId = 0
  let hasInk = false
  const FALLBACK_COLOUR = '#ffffff'
  const colours = new Map<string, string>()
  const JUDGEMENT_TOKENS = [...new Set(Object.values(HitResult).map((r) => judgementColourVar(r)))]
  let warmed = false
  function colourOf(el: Element, name: string): string {
    const cached = colours.get(name)
    if (cached !== undefined) return cached
    const v = getComputedStyle(el).getPropertyValue(name).trim()
    if (v === '') return FALLBACK_COLOUR
    colours.set(name, v)
    return v
  }

  function kick(): void {
    if (frameId === 0) frameId = requestAnimationFrame(tick)
  }

  function tick(now: number): void {
    frameId = 0
    if (draw(now)) frameId = requestAnimationFrame(tick)
  }

  /** 画一帧；返回还有没有线没淡完。时刻与 `LegacyBarFeed` 的 `nowMs` 同一条 `performance.now()` 时间轴。 */
  function draw(now: number): boolean {
    const c = canvas
    if (!c || cssW <= 0 || cssH <= 0) return false
    const dpr = window.devicePixelRatio || 1
    const bw = bitmapSide(cssW, dpr, devW)
    const bh = bitmapSide(cssH, dpr, devH)
    if (c.width !== bw || c.height !== bh) {
      c.width = bw
      c.height = bh
      hasInk = false
    }
    const ctx = c.getContext('2d')
    if (!ctx) return false
    if (hasInk) ctx.clearRect(0, 0, bw, bh)
    hasInk = false
    const kx = bw / cssW
    const unitPx = specs.width > 0 ? cssW / specs.width : 0
    const w = lineWidthUnits * unitPx * kx
    ctx.globalCompositeOperation = 'lighter'
    let alive = false
    for (const line of lines) {
      const alpha = legacyLineAlpha(now - line.startMs)
      if (alpha > 0) alive = true
      if (alpha <= 0 || w <= 0) continue
      ctx.globalAlpha = alpha
      ctx.fillStyle = colourOf(c, judgementColourVar(line.result))
      ctx.fillRect((0.5 + line.x) * bw - w / 2, 0, w, bh)
      hasInk = true
    }
    ctx.globalAlpha = 1
    return alive
  }

  $effect(() => {
    void lines
    void lineWidthUnits
    kick()
  })

  $effect(() => {
    const c = canvas
    if (!c) return
    const ro = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1]!
      cssW = entry.contentRect.width
      cssH = entry.contentRect.height
      const dev = entry.devicePixelContentBoxSize?.[0]
      devW = dev?.inlineSize
      devH = dev?.blockSize
      if (!warmed) {
        warmed = true
        for (const name of JUDGEMENT_TOKENS) colourOf(c, name)
      }
      kick()
    })
    try {
      ro.observe(c, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(c)
    }
    return () => {
      ro.disconnect()
      if (frameId !== 0) cancelAnimationFrame(frameId)
      frameId = 0
    }
  })
</script>

<div
  class="legacy-bar"
  data-testid={`hud-legacy-bar-error-${side}`}
  data-line-count={lines.length}
  data-floating={floatingError.toFixed(4)}
  style={`${placementStyle(placement)};width:${u(specs.width)};height:${u(LEGACY_BAR.height)}`}
>
  <div class="background" style:opacity={LEGACY_BAR.backgroundAlpha}></div>
  {#each specs.bars as bar (bar.result)}
    <span class="band" data-result={bar.result} style:width={u(bar.width)} style:height={u(LEGACY_BAR.colourBarHeight)} style:background={`var(${judgementColourVar(bar.result)})`}></span>
  {/each}
  <span class="centre" style:width={u(LEGACY_BAR.centreMarker.width)} style:height={u(LEGACY_BAR.centreMarker.height)}></span>
  <canvas class="judgements" data-testid={`hud-legacy-bar-error-${side}-canvas`} aria-hidden="true" bind:this={canvas}></canvas>
  <span class="arrow" data-testid={`hud-legacy-bar-error-${side}-arrow`} style:left={`${(0.5 + floatingError) * 100}%`} style:width={u(LEGACY_BAR.arrow.width)} style:height={u(LEGACY_BAR.arrow.height)}></span>
</div>

<style>
  .legacy-bar {
    position: absolute;
    pointer-events: none;
  }

  .background {
    position: absolute;
    inset: 0;
    background: #000;
  }

  /* 色带与中线：都以整条的中心为原点（`Anchor = Origin = Centre`）。 */
  .band,
  .centre {
    position: absolute;
    left: 50%;
    top: 50%;
    translate: -50% -50%;
  }

  .centre {
    background: #fff;
  }

  .judgements {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    mix-blend-mode: plus-lighter;
  }

  /* 箭头：顶边居中、原点底边居中、`Scale (1, −1)` ⇒ 贴着条的顶边、尖朝下（画在条里）。白色（`Triangle` 缺省色）。 */
  .arrow {
    position: absolute;
    top: 0;
    translate: -50% 0;
    background: #fff;
    clip-path: polygon(0 0, 100% 0, 50% 100%);
    transition: left 800ms var(--ease-out-quad);
  }
</style>

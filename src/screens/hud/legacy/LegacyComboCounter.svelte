<script lang="ts">
  // 39i：旧版连击计数器。出处（`pinned-b11b274d`）：
  //   - osu / taiko：`LegacyDefaultComboCounter.cs`：左下锚点与原点、缩放 1.28、四边边距 10（`:52-57`）；带 `x`；弹出副本（加色混合）与显示值两块文字，缩放支点按 stable 对齐（`:127-134`）；
  //     容器尺寸取加载时那一行字的尺寸（`:136`），不随位数变；
  //   - mania：`LegacyManiaComboCounter.cs`：顶部居中锚点、中心原点、Y = 皮肤 `ComboPosition`，上行滚动时换底边锚点、Y 取反（`:107-125`）；
  //     不带 `x`，容器随显示值的字宽变，弹出副本着 `ComboBreakColour`（缺省红，`:73`）。
  // 动画是 `legacyComboModel.ts` 的状态机（时间由这里的 rAF 给）。位置由布局 JSON 给时用它的。
  import { onMount, untrack } from 'svelte'
  import { layoutLegacyKitText, type LegacyFontKit } from '../../../skin/legacyFontKit.ts'
  import { placementStyle, type Placement, type ScrollDirection } from '../hudLayout.ts'
  import { comboModelSet, createComboModel, sampleComboModel, type ComboKind } from '../legacyComboModel.ts'
  import { LEGACY_COMBO, comboTextPivots, maniaComboPlacement } from '../legacyHudGeometry.ts'
  import type { Rgb } from '../legacyHealthModel.ts'
  import LegacyGlyphText from './LegacyGlyphText.svelte'

  interface Props {
    value: number
    kit: LegacyFontKit
    kind: ComboKind
    scrollDirection: ScrollDirection
    placement?: Placement | null
    /** mania：皮肤的 `ComboPosition`（官方单位，已按 480 → 768 折算）。 */
    maniaComboPosition?: number
    /** mania：弹出副本的着色（`ComboBreakColour`）。 */
    breakColour?: Rgb
  }
  let { value, kit, kind, scrollDirection, placement = null, maniaComboPosition = 177.6, breakColour = { r: 255, g: 0, b: 0 } }: Props = $props()

  // 种类与字体在一局里不变：挂载时取一次。
  const suffix = untrack(() => (kind === 'default' ? 'x' : ''))
  const model = createComboModel(untrack(() => kind), untrack(() => value), performance.now())
  let view = $state(sampleComboModel(model, performance.now()))
  let lastValue = untrack(() => value)

  $effect(() => {
    const next = value
    if (next === lastValue) return
    lastValue = next
    comboModelSet(model, performance.now(), next)
    view = sampleComboModel(model, performance.now())
  })

  onMount(() => {
    let frame = requestAnimationFrame(function tick() {
      view = sampleComboModel(model, performance.now())
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  })

  // osu / taiko：容器尺寸 = 加载时那一行的尺寸（官方 `updateLayout` 只在 `LoadComplete` 里跑一次）
  const initialRow = untrack(() => layoutLegacyKitText(kit, `${value}${suffix}`, false))
  const pivots = comboTextPivots(initialRow.height)
  const displayedLayout = $derived(layoutLegacyKitText(kit, view.displayedText, false))
  const margin = LEGACY_COMBO.margin
  const boxStyle = $derived(
    kind === 'default'
      ? `${placementStyle(placement ?? LEGACY_COMBO.placement)};padding:calc(var(--hud-u) * ${margin.top}) calc(var(--hud-u) * ${margin.right}) calc(var(--hud-u) * ${margin.bottom}) calc(var(--hud-u) * ${margin.left})`
      : `${placementStyle(placement ?? maniaComboPlacement(maniaComboPosition, scrollDirection))};width:calc(var(--hud-u) * ${displayedLayout.width});height:calc(var(--hud-u) * ${displayedLayout.height})`,
  )
</script>

<div class="combo" class:mania={kind === 'mania'} data-testid="hud-combo-box" data-family="legacy" data-mode={kind === 'mania' ? 'mania' : 'default'} style={boxStyle}>
  {#if kind === 'default'}
    <div class="counter" style={`width:calc(var(--hud-u) * ${initialRow.width});height:calc(var(--hud-u) * ${initialRow.height})`}>
      <div
        class="layer"
        style={`left:calc(var(--hud-u) * -3);transform-origin:calc(var(--hud-u) * ${pivots.popOut.x}) calc(var(--hud-u) * ${pivots.popOut.y});transform:scale(${view.popScale});opacity:${view.popAlpha};mix-blend-mode:plus-lighter`}
      >
        <LegacyGlyphText {kit} text={view.popText} fixedWidth={false} srText={null} />
      </div>
      <div
        class="layer"
        style={`left:0;transform-origin:calc(var(--hud-u) * ${pivots.displayed.x}) calc(var(--hud-u) * ${pivots.displayed.y});transform:scale(${view.displayedScale.x}, ${view.displayedScale.y});opacity:${view.displayedAlpha}`}
      >
        <LegacyGlyphText {kit} testid="hud-combo" text={view.displayedText} fixedWidth={false} srText={`${value}${suffix}`} />
      </div>
    </div>
  {:else}
    <div class="layer centred" style={`transform:translate(-50%, -50%) scale(${view.popScale});opacity:${view.popAlpha};mix-blend-mode:plus-lighter`}>
      <LegacyGlyphText {kit} text={view.popText} fixedWidth={false} srText={null} tint={breakColour} />
    </div>
    <div class="layer centred" style={`transform:translate(-50%, -50%) scale(${view.displayedScale.x}, ${view.displayedScale.y});opacity:${view.displayedAlpha}`}>
      <LegacyGlyphText {kit} testid="hud-combo" text={view.displayedText} fixedWidth={false} srText={`${value}`} />
    </div>
  {/if}
</div>

<style>
  .combo {
    position: absolute;
  }

  .counter {
    position: relative;
  }

  .layer {
    position: absolute;
    top: 0;
  }

  /* mania：两块文字都以容器中心为原点（`Anchor.Centre` / `Origin.Centre`，`LegacyManiaComboCounter.cs:70-81`）。 */
  .layer.centred {
    top: 50%;
    left: 50%;
  }
</style>

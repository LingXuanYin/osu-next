<script lang="ts">
  // 39i：旧版准确率计数器（官方 `LegacyAccuracyCounter.cs`，`pinned-b11b274d`）：右上锚点与原点、缩放 0.6 × 0.96、边距竖 9 / 横 17（`:17-21`）；
  // 滚动 375 ms OutQuad（`PercentageCounter.cs:13`）；文字是 `FormatAccuracy`（向下取整两位、永不进位，`formatUtils.ts`）、定宽，用皮肤的 score 位图字体（`:24-29`）。
  // 默认位置 Y = 分数计数器绘制盒的下沿（`LegacySkin.cs:431-434`）：按 "000000" 排出来的一行高 × 0.96。位置由布局 JSON 给时用它的。
  import { untrack } from 'svelte'
  import type { LegacyFontKit } from '../../../skin/legacyFontKit.ts'
  import { layoutLegacyKitText } from '../../../skin/legacyFontKit.ts'
  import { formatAccuracy } from '../../../scoring/formatUtils.ts'
  import { startRolling } from '../counterRolling.ts'
  import { placementStyle, type Placement } from '../hudLayout.ts'
  import { LEGACY_ACCURACY, formatLegacyScore, legacyAccuracyPlacement } from '../legacyHudGeometry.ts'
  import LegacyGlyphText from './LegacyGlyphText.svelte'

  interface Props {
    /** 0–1。 */
    value: number
    kit: LegacyFontKit
    placement?: Placement | null
  }
  let { value, kit, placement = null }: Props = $props()

  const ROLLING_MS = 375

  let shown = $state(untrack(() => value))
  // 滚动目标包一层 `$derived`：帧循环每帧换一份分数对象，`value` 每帧都会通知；数值相等时 `$derived` 不通知，滚动才不会被每帧重启（见 `counterRolling.ts`）。
  const rollTarget = $derived(value)
  $effect(() =>
    startRolling(
      untrack(() => shown),
      rollTarget,
      (v) => (shown = v),
      ROLLING_MS,
    ),
  )

  const defaultPlacement = $derived(legacyAccuracyPlacement(layoutLegacyKitText(kit, formatLegacyScore(0), true).height))
  const margin = LEGACY_ACCURACY.margin
</script>

<div
  class="accuracy"
  data-testid="hud-accuracy-box"
  data-family="legacy"
  style={`${placementStyle(placement ?? defaultPlacement)};padding:calc(var(--hud-u) * ${margin.top}) calc(var(--hud-u) * ${margin.right}) calc(var(--hud-u) * ${margin.bottom}) calc(var(--hud-u) * ${margin.left})`}
>
  <LegacyGlyphText {kit} testid="hud-accuracy" quad="accuracy" fixedWidth text={formatAccuracy(shown)} srText={formatAccuracy(value)} />
</div>

<style>
  .accuracy {
    position: absolute;
    display: flex;
  }
</style>

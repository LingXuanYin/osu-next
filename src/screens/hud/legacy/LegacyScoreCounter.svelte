<script lang="ts">
  // 39i：旧版分数计数器（官方 `LegacyScoreCounter.cs`，`pinned-b11b274d`）：右上锚点与原点、缩放 0.96、水平边距 10（`:20-24`）；
  // 滚动 1000 ms OutQuad（`:13-14`）；文字补零到 6 位、不加千分位（`GameplayScoreCounter.cs:30-38`）、定宽（`:31`），用皮肤的 score 位图字体。
  // 位置由布局 JSON 给时用它的（`placement`），边距仍是组件自己的。
  import { untrack } from 'svelte'
  import type { LegacyFontKit } from '../../../skin/legacyFontKit.ts'
  import { startRolling } from '../counterRolling.ts'
  import { placementStyle, type Placement } from '../hudLayout.ts'
  import { LEGACY_SCORE, formatLegacyScore } from '../legacyHudGeometry.ts'
  import LegacyGlyphText from './LegacyGlyphText.svelte'

  interface Props {
    /** 总分（取整后显示）。 */
    value: number
    kit: LegacyFontKit
    placement?: Placement | null
  }
  let { value, kit, placement = null }: Props = $props()

  const ROLLING_MS = 1000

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

  const margin = LEGACY_SCORE.margin
</script>

<div
  class="score"
  data-testid="hud-score-box"
  data-family="legacy"
  style={`${placementStyle(placement ?? LEGACY_SCORE.placement)};padding:calc(var(--hud-u) * ${margin.top}) calc(var(--hud-u) * ${margin.right}) calc(var(--hud-u) * ${margin.bottom}) calc(var(--hud-u) * ${margin.left})`}
>
  <LegacyGlyphText {kit} testid="hud-score" fixedWidth text={formatLegacyScore(shown)} srText={formatLegacyScore(value)} />
</div>

<style>
  .score {
    position: absolute;
    display: flex;
  }
</style>

<script lang="ts">
  // #198 档 3：选歌页曲目行与本地榜单行的评级徽章。导入的 `.osk` 且设置为「对齐 stable」时，换成皮肤的 `ranking-{评级}-small`
  // （stable 在这两处画的就是这张图，osu! wiki「Skinning/Interface」）；皮肤没有这张图、或图解不出来时，画调用方给的本仓徽章（`children`）。
  // 图按调用方给的盒子等比放进去（`object-fit: contain`），盒子的尺寸由调用方定。
  import type { Snippet } from 'svelte'
  import type { ScoreRank } from '../scoring/rank.ts'
  import { rankAriaLabel } from './rankBadgeStyle.ts'
  import { rankingSmallBadgeTextureName, skinTexture } from '../screens/results/legacy/legacyRankingAssets.ts'
  import { stableLegacyLayer } from '../screens/results/legacy/stableLegacyLayer.ts'

  interface Props {
    rank: ScoreRank
    /** 加在图上的类名（调用方用 `:global` 定尺寸）。 */
    class?: string
    children: Snippet
  }

  let { rank, class: className = '', children }: Props = $props()

  const texture = $derived($stableLegacyLayer === null ? null : skinTexture($stableLegacyLayer, rankingSmallBadgeTextureName(rank)))
  /** 解不出来的图（按 URL 记）：回退本仓徽章，不留破图。 */
  let failedUrl = $state<string | null>(null)
</script>

{#if texture !== null && failedUrl !== texture.url}
  <img
    class={`skin-rank-badge ${className}`}
    data-testid="skin-rank-badge"
    data-texture={texture.name}
    alt={rankAriaLabel(rank)}
    src={texture.url}
    onerror={(event) => {
      console.error(`Skin rank badge "${texture.name}" could not be decoded; showing the built-in badge instead.`, event)
      failedUrl = texture.url
    }}
  />
{:else}
  {@render children()}
{/if}

<style>
  .skin-rank-badge {
    display: block;
    object-fit: contain;
  }
</style>

<script lang="ts" module>
  /** 每个实例的渐变与遮罩 id 都不同（同一页上有大牌、小牌、加色副本、红闪副本）。 */
  let sequence = 0
</script>

<script lang="ts">
  // #17 PR-B：评级牌（R2 实心斜切牌）：几何在 `rankPlate.ts`，这里只画。内联 SVG，不走 data URI（颜色要读 CSS 令牌）。
  // 牌是评级色的斜切平行四边形，竖直方向上浅下深（上混白 16%、下混黑 10%）；字母在遮罩里画成黑色，从牌上挖空，透出牌后面的画面。
  // 牌角在遮罩里描一道圆头的边，四个角略圆（不另起圆角半径）。
  // 高度由宿主给（`height`），宽按几何的宽高比算（`aspect-ratio`），所以 SS 比 A 宽。
  import type { ScoreRank } from '../../scoring/rank.ts'
  import { plateGeometry, plateTokenOf, type PlateSize } from './rankPlate.ts'

  interface Props {
    rank: ScoreRank
    size?: PlateSize
    /** 牌色的 CSS 变量名；缺省按评级取 `--rank-plate-*`（红闪副本传 `--danger`）。 */
    colourVar?: string
  }

  let { rank, size = 'hero', colourVar }: Props = $props()

  const id = `rp${++sequence}`
  const g = $derived(plateGeometry(rank, size))
  const colour = $derived(`var(${colourVar ?? plateTokenOf(rank)})`)
  const r = (n: number): string => (Math.round(n * 1000) / 1000).toString()
</script>

<svg
  class="rank-plate"
  viewBox={`0 0 ${r(g.width)} ${g.height}`}
  style:aspect-ratio={`${r(g.width)} / ${g.height}`}
  style:--plate-colour={colour}
  aria-hidden="true"
  focusable="false"
  overflow="visible"
>
  <defs>
    <linearGradient id={`${id}g`} x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" class="stop-top" />
      <stop offset="1" class="stop-bottom" />
    </linearGradient>
    <mask id={`${id}m`} maskUnits="userSpaceOnUse" x="-4" y="-4" width={r(g.width + 8)} height={g.height + 8}>
      <path d={g.platePath} fill="#fff" stroke="#fff" stroke-width={g.cornerStroke} stroke-linejoin="round" />
      <g transform={`translate(${r(g.letterX)} ${r(g.letterY)}) scale(${r(g.letterScale)})`}>
        {#each g.glyphs as glyph, i (i)}
          <g transform={`translate(${r(glyph.x)} 0)`}>
            {#each glyph.shape.strokes as d, j (j)}
              <path {d} fill="none" stroke="#000" stroke-width={g.stroke} stroke-linecap="butt" stroke-linejoin="miter" />
            {/each}
            {#each glyph.shape.fills as d, j (j)}
              <path {d} fill="#000" fill-rule="evenodd" />
            {/each}
            {#each glyph.shape.cuts as poly, j (j)}
              <polygon points={poly.map(([x, y]) => `${r(x)},${r(y)}`).join(' ')} fill="#fff" />
            {/each}
          </g>
        {/each}
      </g>
    </mask>
  </defs>
  <rect x="-4" y="-4" width={r(g.width + 8)} height={g.height + 8} fill={`url(#${id}g)`} mask={`url(#${id}m)`} />
</svg>

<style>
  .rank-plate {
    display: block;
    height: 100%;
    width: auto;
    overflow: visible;
  }

  .stop-top {
    stop-color: color-mix(in srgb, var(--plate-colour) 84%, white);
  }

  .stop-bottom {
    stop-color: color-mix(in srgb, var(--plate-colour) 90%, black);
  }
</style>

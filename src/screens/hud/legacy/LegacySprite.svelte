<script lang="ts">
  // 39i：旧版 HUD 里的一张皮肤位图（官方 `Sprite`）。尺寸是官方单位（显示尺寸 = 原生像素 / ScaleAdjust），位置与变换由调用方用 `extraStyle` 给。
  //   - 不着色：一个图片元素，`src` 就是皮肤里的那张图（端到端测试读它）；
  //   - 着色（官方 `Colour`，对贴图相乘）：用同一张图做遮罩，底色 × 图的乘法混合，所以透明处仍然透明、不透明处是 图 × 色；
  //   - 加色混合（官方 `Blending = Additive`）：`plus-lighter`，与别处的加法混合一致。
  import type { Rgb } from '../legacyHealthModel.ts'

  interface Props {
    url: string
    width: number
    height: number
    tint?: Rgb | null
    additive?: boolean
    extraStyle?: string
    testid?: string
  }
  let { url, width, height, tint = null, additive = false, extraStyle = '', testid }: Props = $props()

  const size = $derived(`width:calc(var(--hud-u) * ${width});height:calc(var(--hud-u) * ${height})`)
  const blend = $derived(additive ? ';mix-blend-mode:plus-lighter' : '')
  const cssUrl = $derived(`url("${url.replaceAll('"', '%22')}")`)
  const rgb = $derived(tint === null ? '' : `rgb(${Math.round(tint.r)} ${Math.round(tint.g)} ${Math.round(tint.b)})`)
</script>

{#if tint === null}
  <img class="sprite" data-testid={testid} src={url} alt="" draggable="false" style={`${size}${blend};${extraStyle}`} />
{:else}
  <span
    class="sprite tinted"
    data-testid={testid}
    data-src={url}
    style={`${size}${blend};background-color:${rgb};background-image:${cssUrl};mask-image:${cssUrl};-webkit-mask-image:${cssUrl};${extraStyle}`}
  ></span>
{/if}

<style>
  .sprite {
    position: absolute;
    display: block;
    max-width: none;
    user-select: none;
    pointer-events: none;
  }

  .tinted {
    background-size: 100% 100%;
    background-blend-mode: multiply;
    mask-size: 100% 100%;
    -webkit-mask-size: 100% 100%;
  }
</style>

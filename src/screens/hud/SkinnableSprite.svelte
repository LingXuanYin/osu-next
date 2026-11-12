<script lang="ts">
  // 39i：皮肤布局 JSON 里的 `SkinnableSprite`（官方 `SkinnableSprite.cs`，`pinned-b11b274d`）：一张用皮肤里的图（设置 `sprite_name`）摆出来的精灵，
  // 自动尺寸（`AutoSizeAxes = Both`，`:45-47`）= 图的显示尺寸（原生像素 / ScaleAdjust，`@2x` 命中为 2；单位是官方单位，同 HUD 位图），
  // 位置、旋转、缩放照布局里写的（`placementStyle`）。图是用户皮肤带来的，不进仓库。
  import { legacyDisplaySize } from '../../skin/legacyTextureSize.ts'
  import { loadImageTexture } from '../../skin/loadImageTexture.ts'
  import { placementStyle, type Placement } from './hudLayout.ts'

  interface Props {
    url: string
    /** 图的倍率（`@2x` 为 2）。 */
    scale: number
    placement: Placement
    name: string
  }
  let { url, scale, placement, name }: Props = $props()

  let size = $state<{ width: number; height: number } | null>(null)
  $effect(() => {
    const source = url
    const textureScale = scale
    let alive = true
    loadImageTexture(source)
      .then((texture) => {
        if (alive) size = legacyDisplaySize(texture, textureScale)
      })
      .catch((error: unknown) => {
        // 皮肤里的图解不开：这一件不画（官方是 `SpriteNotFound` 占位），页面不受影响。
        console.warn(`SkinnableSprite: ${name} could not be decoded`, error)
      })
    return () => {
      alive = false
    }
  })
</script>

{#if size}
  <img
    class="skin-sprite"
    data-testid="skin-sprite"
    data-sprite-name={name}
    src={url}
    alt=""
    draggable="false"
    style={`${placementStyle(placement)};width:calc(var(--hud-u) * ${size.width});height:calc(var(--hud-u) * ${size.height})`}
  />
{/if}

<style>
  .skin-sprite {
    position: absolute;
    display: block;
    pointer-events: none;
  }
</style>

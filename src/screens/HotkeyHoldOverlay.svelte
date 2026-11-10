<script lang="ts">
  // 16d：按住 `quickRetry` / `quickExit` 时的全屏黑层（官方 `HoldToConfirmOverlay` 的 `overlay` 盒子：黑色、alpha = 进度，`HoldToConfirmOverlay.cs:36-57`）。
  // 游玩屏与结算页共用。进度由 `holdHotkeyDriver.ts` 逐帧算，这里只画。
  interface Props {
    /** 0–1，合成后的覆盖层不透明度。 */
    alpha: number
    /** 层级：游玩屏要低于过渡屏（20），免得盖住重开后新出现的过渡屏；结算页没有这个顾虑。 */
    zIndex: number
  }
  let { alpha, zIndex }: Props = $props()
</script>

<div class="hold-overlay" aria-hidden="true" data-testid="hold-overlay" data-hold-alpha={alpha.toFixed(3)} style:opacity={alpha} style:z-index={zIndex}></div>

<style>
  .hold-overlay {
    position: absolute;
    inset: 0;
    background: #000;
    pointer-events: none;
  }
</style>

<script lang="ts">
  // 07b / D318：血量低时的红边（官方 `FailingLayer.cs`，`pinned-b11b274d`）：盖在玩法上的整屏层，血量低于 0.2 时左右两侧各 0.2 宽的红色渐变渐入，最浓 0.4，加法混合。
  // 它是 `HUDOverlay` 的直接子件（`HUDOverlay.cs:119-125`），不在 HUD 可见性容器里：HUD 可见性设置不影响它，开关只看「血量低时淡化玩法」那一项设置（官方 FadePlayfieldWhenHealthLow）。
  // 红色是 `OsuColour.Red`（#ed1121，`OsuColour.cs:464`，值写在 `.cs` 里，可抄）。
  import { onMount } from 'svelte'
  import { getSetting, subscribeSetting } from '../../settings/store.ts'
  import { SETTINGS_SCHEMA } from '../../settings/schema.ts'
  import { FAILING_GRADIENT_SIZE, failingLayerShown, stepFailingAlpha } from './failingLayer.ts'
  import type { HudMode } from './hudLayout.ts'

  interface Props {
    /** 0–1。 */
    health: number
    mode: HudMode
  }
  let { health, mode }: Props = $props()

  let setting = $state(getSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow))
  $effect(() => subscribeSetting(SETTINGS_SCHEMA.fadePlayfieldWhenHealthLow, (v) => (setting = v)))
  /** `ShowHealth`：`ModNoFail` 才会改，读 `ShowHealthDisplayWhenCantFail`（官方默认真，本仓没有这个设置），所以恒真。 */
  const shown = $derived(failingLayerShown({ mode, setting, showHealth: true }))

  let alpha = $state(0)
  onMount(() => {
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now: number) {
      alpha = stepFailingAlpha(alpha, health, now - last)
      last = now
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  })
</script>

<!-- 350：整层脱离文档流、自己与子件都是 pointer-events:none，标 data-hit-inert：它挂上时命中检测不读样式（343 的标记，见 hoverWatch.ts）。 -->
<div class="failing" data-testid="hud-failing-layer" data-hit-inert data-shown={shown} data-alpha={alpha.toFixed(3)} style:opacity={shown ? 1 : 0} style:--hud-failing-size={`${FAILING_GRADIENT_SIZE * 100}%`}>
  <div class="boxes" style:opacity={alpha}>
    <div class="edge left"></div>
    <div class="edge right"></div>
  </div>
</div>

<style>
  /* 整层淡入淡出 400 ms OutQuint（`FailingLayer.cs:35`、`:98`，`failingLayer.ts` 的 `FAILING_FADE_MS`）。 */
  .failing {
    position: absolute;
    inset: 0;
    z-index: 4;
    pointer-events: none;
    transition: opacity 400ms var(--ease-out-quint);
  }

  .boxes {
    position: absolute;
    inset: 0;
    mix-blend-mode: plus-lighter;
  }

  .edge {
    position: absolute;
    top: 0;
    bottom: 0;
    width: var(--hud-failing-size);
  }

  .edge.left {
    left: 0;
    background: linear-gradient(to right, rgb(237 17 33), rgb(237 17 33 / 0));
  }

  .edge.right {
    right: 0;
    background: linear-gradient(to right, rgb(237 17 33 / 0), rgb(237 17 33));
  }
</style>

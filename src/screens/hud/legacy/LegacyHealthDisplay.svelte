<script lang="ts">
  // 39i：旧版血条（官方 `LegacyHealthDisplay.cs`、`HealthDisplay.cs`，`pinned-b11b274d`）：背景 + 填充条（遮罩，宽按血量 OutQuint 追）+ 标记（上升时鼓起、命中时闪）。
  // 新式（背景所在那一层有 `scorebar-marker`）与旧式（`ki` / `kidanger` / `kidanger2`）的差别、填充条位置、标记着色全在 `legacyHealthModel.ts`；
  // 默认位置 (0, 0) 左上（`LegacySkin.cs:459-468` 没给位置）；布局 JSON 给时用它的。动画是 `legacyHealthModel.ts` 的状态机，时间由这里的 rAF 给。
  import { onMount, untrack } from 'svelte'
  import { t } from '../../../i18n/index.ts'
  import { GameplayStrings } from '../../../i18n/strings/gameplay.ts'
  import { legacyAnimationFrameIndex } from '../../../modes/osu/osuLegacyFeedbackCurves.ts'
  import { placementStyle, type Placement } from '../hudLayout.ts'
  import type { LegacyHealthKit } from '../legacyHudKit.ts'
  import { FILL_OFFSET, createLegacyHealthState, legacyFillColour, legacyHealthView, legacyMarker, markerPosition, stepLegacyHealth } from '../legacyHealthModel.ts'
  import LegacySprite from './LegacySprite.svelte'

  interface Props {
    /** 0–1。 */
    health: number
    kit: LegacyHealthKit
    /** 自开局累计的成功命中判定数（每增加一次，标记闪一下）。 */
    hitCount: number
    placement?: Placement | null
  }
  let { health, kit, hitCount, placement = null }: Props = $props()

  const DEFAULT_PLACEMENT: Placement = { anchor: { x: 0, y: 0 }, origin: { x: 0, y: 0 }, position: { x: 0, y: 0 }, scale: { x: 1, y: 1 } }

  const style = untrack(() => kit.style)
  const firstFrame = untrack(() => kit.fillFrames[0]!)
  const maxFillWidth = firstFrame.width
  const fillOffset = FILL_OFFSET[style]

  const healthState = createLegacyHealthState(untrack(() => health), performance.now())
  const startMs = performance.now()
  let view = $state(legacyHealthView(healthState, performance.now()))
  let frameIndex = $state(0)

  onMount(() => {
    let last = performance.now()
    let seenHits = untrack(() => hitCount)
    let frame = requestAnimationFrame(function tick() {
      const now = performance.now()
      const hits = hitCount
      const delta = Math.max(hits - seenHits, 0)
      seenHits = hits
      stepLegacyHealth(healthState, { nowMs: now, dtMs: now - last, health, hitCount: delta, maxFillWidth })
      last = now
      view = legacyHealthView(healthState, now)
      frameIndex = legacyAnimationFrameIndex(now, startMs, kit.fillFrames.length, kit.fillFrameMs, true)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  })

  const fillTint = $derived(style === 'new' ? legacyFillColour(view.current) : null)
  const marker = $derived(legacyMarker(view.current, style))
  const markerImage = $derived(kit.markers.get(marker.texture) ?? null)
  const markerAt = $derived(markerPosition(style, fillOffset, view.fillWidth, firstFrame.height))
  const fillFrame = $derived(kit.fillFrames[Math.min(frameIndex, kit.fillFrames.length - 1)]!)
</script>

<div
  class="health"
  data-testid="hud-health"
  data-family="legacy"
  data-health={health.toFixed(3)}
  role="progressbar"
  aria-label={t(GameplayStrings.hudHealth)}
  aria-valuemin={0}
  aria-valuemax={100}
  aria-valuenow={Math.round(health * 100)}
  style={`${placementStyle(placement ?? DEFAULT_PLACEMENT)};width:calc(var(--hud-u) * ${kit.bg.width});height:calc(var(--hud-u) * ${kit.bg.height})`}
>
  <LegacySprite testid="hud-health-bg" url={kit.bg.url} width={kit.bg.width} height={kit.bg.height} extraStyle="left:0;top:0" />
  <div
    class="fill"
    data-testid="hud-health-fill"
    style={`left:calc(var(--hud-u) * ${fillOffset.x});top:calc(var(--hud-u) * ${fillOffset.y});width:calc(var(--hud-u) * ${view.fillWidth});height:calc(var(--hud-u) * ${firstFrame.height})`}
  >
    <LegacySprite url={fillFrame.url} width={fillFrame.width} height={fillFrame.height} tint={fillTint} extraStyle="left:0;top:0" />
  </div>
  <div class="marker" style={`left:calc(var(--hud-u) * ${markerAt.x});top:calc(var(--hud-u) * ${markerAt.y})`}>
    {#if markerImage}
      <LegacySprite
        testid="hud-health-marker"
        url={markerImage.url}
        width={markerImage.width}
        height={markerImage.height}
        tint={marker.tint}
        additive={marker.additive}
        extraStyle={`left:calc(var(--hud-u) * ${-markerImage.width / 2});top:calc(var(--hud-u) * ${-markerImage.height / 2});transform:scale(${view.markerScale})`}
      />
      {#if view.explode}
        <LegacySprite
          url={markerImage.url}
          width={markerImage.width}
          height={markerImage.height}
          additive={view.explode.epic}
          extraStyle={`left:calc(var(--hud-u) * ${-markerImage.width / 2});top:calc(var(--hud-u) * ${-markerImage.height / 2});transform:scale(${view.explode.scale});opacity:${view.explode.alpha}`}
        />
      {/if}
    {/if}
  </div>
</div>

<style>
  .health {
    position: absolute;
  }

  /* 填充条是遮罩（`LegacyFill.Masking = true`，`LegacyHealthDisplay.cs:178`）：宽度是此刻的显示宽，里面的图保持原尺寸、贴左上。 */
  .fill {
    position: absolute;
    overflow: hidden;
  }

  .marker {
    position: absolute;
    width: 0;
    height: 0;
  }
</style>

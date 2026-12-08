<script lang="ts">
  // #10 A7：彩色方块误差条（官方 `ColourHitErrorMeter.cs`，12df2e4 之后，`2026.1204.0-tachyon`）。catch 的默认 HUD 用它（Argon 左右各一、旧版底部一份转 −90°）；
  // 布局 JSON 里写了 `ColourHitErrorMeter` 的也用它。数据（哪些块、何时推入 / 移除）在 `colourHitErrorMeterModel.ts`，这里只画。
  //
  //   - 一列竖排的方块，宽 8、高 = 块数 × (8 + 间距) − 间距；新的在最上（`:81`、`:126`）；
  //   - 推入：200 ms OutQuint 从 0 淡入，内容从上方 8 滑到原位（`:177-187`）；已有的块 200 ms OutQuint 让位（流的 `LayoutDuration` / `LayoutEasing`，`:93-94`）；
  //   - 移除：200 ms OutQuint 淡出（`:195-201`），淡出期间仍在流的末尾占位；
  //   - 方形：12df2e4 给方块加了 `EdgeSmoothness = 0.5`（边缘抗锯齿，改善间距不是整像素时的观感，`:165-172`）。这里方块的位置全走 `transform`（不走 `top`），
  //     浏览器按小数位置画、边缘抗锯齿，不把每块各自取整到整像素（那样间距会忽大忽小，正是官方要修的现象）。圆形是 `Circle`。
  //   颜色照 `OsuColour.ForHitResult`（`judgementColourVar`）。
  import { judgementColourVar } from '../resultsBreakdown.ts'
  import { COLOUR_METER, colourMeterHeight, colourMeterSlotY, type ColourMeterEntry, type ColourMeterSettings } from './colourHitErrorMeterModel.ts'
  import { placementStyle, type Placement } from './hudLayout.ts'

  interface Props {
    /** testid 的后缀（`left` / `right` / `legacy` / `json0`…）。 */
    side: string
    entries: readonly ColourMeterEntry[]
    settings: ColourMeterSettings
    placement: Placement
  }
  let { side, entries, settings, placement }: Props = $props()

  const u = (n: number): string => `calc(var(--hud-u) * ${n})`
  const height = $derived(colourMeterHeight(settings.count, settings.spacing))
</script>

<div
  class="colour-meter"
  data-testid={`hud-colour-error-${side}`}
  data-shape={settings.shape}
  data-count={entries.filter((e) => e.removedMs === undefined).length}
  style={`${placementStyle(placement)};width:${u(COLOUR_METER.size)};height:${u(height)};--colour-meter-ms:${COLOUR_METER.animationMs}ms`}
>
  {#each entries as entry, i (entry.id)}
    <div class="slot" style:transform={`translateY(${u(colourMeterSlotY(i, settings.spacing))})`}>
      <div class="fade" class:removed={entry.removedMs !== undefined} data-testid="hud-colour-error-judgement" data-result={entry.result}>
        <div class="shape" class:circle={settings.shape === 'circle'} style:background={`var(${judgementColourVar(entry.result)})`}></div>
      </div>
    </div>
  {/each}
</div>

<style>
  .colour-meter {
    position: absolute;
    pointer-events: none;
  }

  /* 流里的一格：位置变化即让位动画（200 ms OutQuint）。 */
  .slot {
    position: absolute;
    top: 0;
    left: 0;
    width: 100%;
    height: calc(var(--hud-u) * 8);
    transition: transform var(--colour-meter-ms) var(--ease-out-quint);
  }

  .fade {
    width: 100%;
    height: 100%;
    animation: colour-in var(--colour-meter-ms) var(--ease-out-quint) both;
  }

  .fade.removed {
    animation: colour-out var(--colour-meter-ms) var(--ease-out-quint) both;
  }

  .shape {
    width: 100%;
    height: 100%;
    animation: colour-drop var(--colour-meter-ms) var(--ease-out-quint) both;
  }

  .shape.circle {
    border-radius: 50%;
  }

  @keyframes colour-in {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }

  @keyframes colour-out {
    from {
      opacity: 1;
    }
    to {
      opacity: 0;
    }
  }

  /* 内容从上方一个块高（8）滑进来（`content.MoveToY(-DrawSize.Y).MoveToY(0, …)`）。 */
  @keyframes colour-drop {
    from {
      transform: translateY(-100%);
    }
    to {
      transform: translateY(0);
    }
  }
</style>

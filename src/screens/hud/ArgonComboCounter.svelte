<script lang="ts">
  // 07b：连击计数器（官方 `ArgonComboCounter.cs`，`pinned-b11b274d`）。
  //   - 位置与大小：osu / taiko / catch 在左下 × 1.3（`ArgonSkin.cs:121-145`、`TaikoArgonSkinTransformer.cs:46`）；mania 在顶部居中、Y = 200、没有标签与 'x'（`ManiaArgonSkinTransformer.cs:52-55`、`ArgonManiaComboCounter.cs:15`），
  //     上行滚动时锚点换到底边、Y 取反（`:41-49`）。
  //   - 数字格：线框 = 2 + 多出的位数（带 'x'；mania 没有 'x'，1 + …）（`:81-86`）；变化时 250 ms 内滚到新值（`:24`）。
  //   - 变化的弹跳（`:44-57`）：数字容器的缩放先乘 1.1（增加）或 0.8（减少）、夹在 [0.6, 1.4]，再回到 1（500 ms OutQuint；断连 2000 ms，同时整块闪红）。
  import { untrack } from 'svelte'
  import { t } from '../../i18n/index.ts'
  import { GameplayStrings } from '../../i18n/strings/gameplay.ts'
  import { animateNow } from '../../design/animateNow.ts'
  import { popScaleNow } from './comboPopScale.ts'
  import { startRolling } from './counterRolling.ts'
  import { comboTemplate } from './hudGlyphs.ts'
  import { comboPlacement, placementStyle, type HudMode, type Placement, type ScrollDirection } from './hudLayout.ts'
  import ArgonCounterText from './ArgonCounterText.svelte'

  interface Props {
    value: number
    mode: HudMode
    scrollDirection: ScrollDirection
    /** 皮肤布局 JSON 给的位置（39i）；省略用官方 Argon 默认位置。 */
    placement?: Placement | null
  }
  let { value, mode, scrollDirection, placement = null }: Props = $props()

  const isMania = $derived(mode === 'mania')
  let shown = $state(untrack(() => value))
  // 滚动目标包一层 `$derived`：帧循环每帧换一份分数对象，`value` 每帧都会通知；数值相等时 `$derived` 不通知，滚动才不会被每帧重启（见 `counterRolling.ts`）。
  const rollTarget = $derived(value)
  $effect(() =>
    startRolling(
      untrack(() => shown),
      rollTarget,
      (v) => (shown = v),
    ),
  )

  const displayed = $derived(Math.round(shown))
  const suffix = $derived(isMania ? '' : 'x')

  // 弹跳：`wasIncrease`、`wasMiss`（`:45-47`）。首次不弹（没有「之前」）。
  const OUT_QUINT = 'cubic-bezier(0.23, 1, 0.32, 1)'
  let numberEl: HTMLElement | undefined = $state()
  let previous = untrack(() => value)
  let popAnimation: Animation | null = null
  /** 这段弹跳的起始缩放（关键帧 `scale(popFrom)` 缓到 1）。下一次弹跳从「此刻的缩放」起步，那个值由 `popScaleNow` 从动画进度算，不读样式（343）。 */
  let popFrom = 1
  let flashAnimation: Animation | null = null
  $effect(() => {
    const next = value
    if (next === previous) return
    const wasIncrease = next > previous
    const wasMiss = previous > 1 && next === 0
    previous = next
    const el = numberEl
    if (!el) return
    const currentScale = popScaleNow(popAnimation, popFrom)
    const newScale = Math.min(Math.max(currentScale * (wasIncrease ? 1.1 : 0.8), 0.6), 1.4)
    popFrom = newScale
    const duration = wasMiss ? 2000 : 500
    popAnimation?.cancel()
    // 216：创建即起步（`animateNow`）：官方 `ScaleTo(newScale)` 是瞬时的，`ScaleTo(1, duration, OutQuint)` 在调度那次 `Update` 起步（`ArgonComboCounter.cs:51-56`）。
    popAnimation = animateNow(el, [{ transform: `scale(${newScale})` }, { transform: 'scale(1)' }], { duration, easing: OUT_QUINT })
    if (wasMiss) {
      flashAnimation?.cancel()
      flashAnimation = animateNow(el, [{ color: 'rgb(255 0 0)' }, { color: '#fff' }], { duration, easing: OUT_QUINT })
    }
  })
</script>

<div class="combo" data-testid="hud-combo-box" data-mode={mode} style={placementStyle(placement ?? comboPlacement(mode, scrollDirection))}>
  {#if !isMania}<span class="label">{t(GameplayStrings.hudCombo)}</span>{/if}
  <span class="number" bind:this={numberEl}>
    <ArgonCounterText testid="hud-combo" text={`${displayed}${suffix}`} srText={`${value}${suffix}`} template={comboTemplate(displayed, !isMania)} />
  </span>
</div>

<style>
  .combo {
    position: absolute;
    /* #192：手机竖屏整块上抬（`--hud-combo-lift`，`ArgonHud.svelte`），不压歌曲进度的时间；`translate` 与内联的 `transform` 叠加，不改官方的定位。mania 的连击在中上，不抬。 */
    translate: 0 calc(var(--hud-combo-lift, 0px) * -1);
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    color: #fff;
  }

  .label {
    margin-left: calc(var(--hud-text-u, var(--hud-u)) * 2.5);
    /* #192：手机竖屏有最小字号（`--hud-label-min`，`ArgonHud.svelte`）。 */
    height: max(calc(var(--hud-text-u, var(--hud-u)) * 12), var(--hud-label-min, 0px));
    font-family: var(--font-family-base);
    font-size: max(calc(var(--hud-text-u, var(--hud-u)) * 12), var(--hud-label-min, 0px));
    font-weight: 700;
    line-height: max(calc(var(--hud-text-u, var(--hud-u)) * 12), var(--hud-label-min, 0px));
    color: var(--hud-accent-subtle);
    white-space: nowrap;
  }

  .combo[data-mode='mania'] {
    translate: none;
  }

  /* `NumberContainer` 锚点 / 原点都是 TopLeft：缩放绕左上角。 */
  .number {
    display: inline-flex;
    transform-origin: 0 0;
  }
</style>

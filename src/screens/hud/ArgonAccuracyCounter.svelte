<script lang="ts">
  // 07b：准确率计数器（官方 `ArgonAccuracyCounter.cs`，`pinned-b11b274d`）：右上锚点与原点、位置 (−20, 20)（`ArgonSkin.cs:198-200`）；标签在整数部分上方（`ShowLabel` 默认开）。
  // 三段水平排：整数（线框 `###`）、小数（`.##`，Scale 0.5，顶边与整数对齐）、百分号（线框 `#`）（`:73-95`）。变化时 250 ms 内滚到新值（`:20`）；
  // 文字是 `FormatAccuracy`（向下取整两位、永不进位，`formatUtils.ts`）：滚动中取当前显示值的该格式。
  import { untrack } from 'svelte'
  import { t } from '../../i18n/index.ts'
  import { GameplayStrings } from '../../i18n/strings/gameplay.ts'
  import { formatAccuracy } from '../../scoring/formatUtils.ts'
  import { startRolling } from './counterRolling.ts'
  import { ACCURACY_FRACTION_TEMPLATE, ACCURACY_PERCENT_TEMPLATE, ACCURACY_WHOLE_TEMPLATE, splitAccuracy } from './hudGlyphs.ts'
  import { PLACEMENTS, placementStyle, type Placement } from './hudLayout.ts'
  import ArgonCounterText from './ArgonCounterText.svelte'

  interface Props {
    /** 0–1。 */
    value: number
    /** 皮肤布局 JSON 给的位置（39i）；省略用官方 Argon 默认位置。 */
    placement?: Placement | null
  }
  let { value, placement = null }: Props = $props()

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

  const finalText = $derived(formatAccuracy(value))
  const parts = $derived(splitAccuracy(formatAccuracy(shown)))
</script>

<div class="accuracy" data-testid="hud-accuracy-box" data-hud-quad="accuracy" style={placementStyle(placement ?? PLACEMENTS.accuracy)}>
  <span class="label">{t(GameplayStrings.hudAccuracy)}</span>
  <!-- 节点之间不留空白：`hud-accuracy` 的 `textContent` 就是 `100.00%`（既有 spec 读它）。 -->
  <span class="flow" data-testid="hud-accuracy"><span class="sr">{finalText}</span><ArgonCounterText text={parts.whole} template={ACCURACY_WHOLE_TEMPLATE} srText={null} /><span class="fraction"><ArgonCounterText text={parts.fraction} template={ACCURACY_FRACTION_TEMPLATE} srText={null} /></span><span class="percent"><ArgonCounterText text="%" template={ACCURACY_PERCENT_TEMPLATE} srText={null} /></span></span>
</div>

<style>
  .accuracy {
    position: absolute;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    color: #fff;
  }

  /* `ArgonCounterTextComponent.cs:63-67`：标签 Torus 粗体 12，左边距 2.5；颜色 Blue0（本仓取 HUD 的淡强调色，不抄官方蓝）。 */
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

  /* 三段数字行的外壳；同 `ArgonCounterText` 的 `.numbers`：官方数字行没有阴影（`ArgonCounterTextComponent.cs:147`），显式盖过全站默认阴影。 */
  .flow {
    position: relative;
    display: inline-flex;
    align-items: flex-start;
    text-shadow: none;
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  /* 小数部分 Scale 0.5（`:87`）：格子的单位缩半，顶边与整数的顶边对齐（`:105` 的 +4 是官方位图自带的上留白，自绘字形没有）。 */
  .fraction {
    --hud-scale: 0.5;
    display: inline-flex;
  }

  .percent {
    display: inline-flex;
  }
</style>

<script lang="ts">
  // 07b：分数计数器（官方 `ArgonScoreCounter.cs`，`pinned-b11b274d`）：无标签（`ArgonSkin.cs:263`）、右上原点、位置 (250, 50)（`:191-192`）。
  // 数字不带千分位（`FormatCount` = `count.ToString()`，`:36`）；变化时在 250 ms 内 OutQuad 滚到新值（`:21`）。线框 = max(6, 位数) 格（标准化计分，`GameplayScoreCounter.cs:36-37`）。
  import { untrack } from 'svelte'
  import { startRolling } from './counterRolling.ts'
  import { scoreTemplate } from './hudGlyphs.ts'
  import { PLACEMENTS, placementStyle, type Placement } from './hudLayout.ts'
  import ArgonCounterText from './ArgonCounterText.svelte'

  interface Props {
    /** 总分（取整后显示）。 */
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

  const target = $derived(Math.round(value))
  const displayed = $derived(Math.round(shown))
</script>

<div class="score" data-testid="hud-score-box" style={placementStyle(placement ?? PLACEMENTS.score)}>
  <ArgonCounterText testid="hud-score" text={String(displayed)} srText={String(target)} template={scoreTemplate(displayed)} />
</div>

<style>
  /* flex：子件按 flex 项排，不落进行盒（行盒会在字形下面多出一截基线空隙）。 */
  .score {
    position: absolute;
    display: flex;
    color: #fff;
  }
</style>

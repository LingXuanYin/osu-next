<script lang="ts">
  // 07b：Argon 计数器的数字行（官方 `ArgonCounterTextComponent.cs`，`pinned-b11b274d`）：线框层 + 文字层，右对齐，每格一个自绘字形。
  // 字形是自绘的七段数码管（`hudGlyphs.ts`），不是字体，也不是官方位图；每格一个内联 SVG，线框的全亮幽灵与本格字符画在同一个 SVG 里。
  //
  // 无障碍与读数：真实文字（`srText`，终值）放进一个视觉隐藏的节点里，`textContent` 因此是终值，不随滚动中间态变化；格子本身对读屏隐藏。
  // 颜色取 `currentColor`（由使用方设定）；线框透明度是 `--hud-wireframe-opacity`（官方 `WireframeOpacity` 默认 0.25，`ArgonScoreCounter.cs:24`）。
  import { cellsFor, DOT_PATH, glyphFor, GLYPH, WIRE_FULL_PATH } from './hudGlyphs.ts'

  interface Props {
    /** 此刻显示的文字（滚动中是中间值）。 */
    text: string
    /** 线框模板（'#' 全亮格、'.' 点）。 */
    template: string
    /** 终值文字，给读屏与读数用；省略则同 `text`；`null` = 不放（由外层统一放，如准确率三段）。 */
    srText?: string | null
    testid?: string
  }
  let { text, template, srText, testid }: Props = $props()

  const cells = $derived(cellsFor(text, template))
  const cellWidth = (cell: { char: string | null; wire: 'full' | 'dot' | null }): number => (cell.char === '.' || (cell.char === null && cell.wire === 'dot') ? GLYPH.dotWidth : GLYPH.digitWidth)
</script>

<!-- 节点之间不留空白：`textContent` 就是 `srText`（既有的 spec 与读屏都读它），空白文本节点会混进去。 -->
<span class="numbers" data-testid={testid} data-glyphs={cells.length}>{#if srText !== null}<span class="sr">{srText ?? text}</span>{/if}{#each cells as cell, i (i)}{@const g = glyphFor(cell.char ?? '')}{@const w = cellWidth(cell)}<svg class="cell" viewBox={`0 0 ${w} ${GLYPH.height}`} style:--hud-cell-w={w} aria-hidden="true" data-char={cell.char ?? ''} data-wire={cell.wire ?? ''}>{#if cell.wire}<path class="wire" d={cell.wire === 'dot' ? DOT_PATH : WIRE_FULL_PATH} />{/if}{#if g.fill}<path class="lit" d={g.fill} />{/if}{#if g.stroke}<path class="lit stroke" d={g.stroke} />{/if}</svg>{/each}</span>

<style>
  .numbers {
    position: relative;
    display: inline-flex;
    align-items: flex-start;
    line-height: 0;
    color: inherit;
    /* 官方数字行的文字没有阴影（`ArgonCounterSpriteText` 构造里 `Shadow = false`，`ArgonCounterTextComponent.cs:147`）；显式写，盖过全站 `:where(*)` 的默认阴影（`app.css`，官方 `OsuSpriteText` 缺省 `Shadow = true`）。 */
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

  .cell {
    display: block;
    flex: none;
    /* #192：读数字形按 `--hud-text-u`（`ArgonHud.svelte` 定义；平时等于 `--hud-u`，手机竖屏有下限）。 */
    width: calc(var(--hud-text-u, var(--hud-u)) * var(--hud-scale, 1) * var(--hud-cell-w));
    height: calc(var(--hud-text-u, var(--hud-u)) * var(--hud-scale, 1) * 26);
    overflow: visible;
  }

  .wire {
    fill: currentColor;
    opacity: var(--hud-wireframe-opacity);
  }

  .lit {
    fill: currentColor;
  }

  .lit.stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 2.6;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
</style>

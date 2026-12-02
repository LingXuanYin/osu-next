<script lang="ts">
  // 定宽文本原语（46d 2b）：官方 `fixedWidth` 的 DOM 实现。切分规则见 `fixedWidth.ts`（单测 `fixedWidth.test.mts`）。
  //
  // 量宽：每个定宽格里有一个 `::before`，`content` 取 `data-ref`。它与本元素同字体、同字号、同字重、同字距排版，
  // 所以格宽 = 参考字符的前进宽（含字距），跟着字号、字重变，不需要 JS 量宽。参考字符只存在于伪元素的 `content` 里，
  // 不进 DOM 文本，`textContent` 与读屏都看不到它。
  // 与官方口径的差异（有意偏离，leader 2026-10-23 裁定）：
  //   - 官方每格的前进宽是参考字形的纹理宽（`TextBuilder.cs:333` 的 `getConstantWidth()`，`TextBuilderGlyph.cs:17` 的 `XAdvance = fixedWidth`，
  //     `TexturedCharacterGlyph.cs:18` 的 `Width`）。Torus 的 padding 为 0，纹理宽 = 墨迹宽。本仓在 CSS 里只能量到前进宽，所以格宽取参考字符的前进宽。
  //     更正：`fixedWidth.ts` 早先把官方格宽写成「参考字符的前进宽」，本文件也曾写「Argon 字形的前进宽就是纹理宽」，两处都是错的。
  //     `getConstantWidth()` 取的是参考字形的纹理宽；Argon 的前进宽与纹理宽的关系没有查证，那句已删去。
  //   - 缺省参考字符：官方是 `m`（`SpriteText.cs:542`），本仓改用 `0`（`DEFAULT_FIXED_WIDTH_REFERENCE`），这是有意偏离。
  //     当初按 Poppins（400 字重）量得：`m` 前进 1.030em、墨迹约 0.90em；`0` 前进 0.628em、墨迹约 0.52em（墨迹取 canvas measureText，精度 0.01em）。
  //     照字面用 `m`，格宽是 `0` 的 1.64 倍，结算、排行榜、星级、FPS 的数字都会被拉散。
  //     Torus 的 `m` 墨迹 0.57em 对 `0` 前进 0.53em（约 1.08 倍），官方的效果是「一格约等于一个数字宽」，`0` 复现的是这个比例。
  //   - Argon 计数器（HUD）的参考字符仍是 `5`（`ArgonCounterTextComponent.cs:141`），与官方一致。
  // 字形是格内的绝对定位子元素，水平居中。官方把字形的纹理框放在格中间（`TextBuilderGlyph.cs:16`，`(fixedWidth − Glyph.Width) / 2`）；
  // 本仓按前进框居中，与官方相差约 (lsb − rsb) / 2，可以接受。
  // 排除表里的字符（缺省 `. , :`、空格、U+00A0、U+202F）是普通文本，保持自然宽。
  import { DEFAULT_FIXED_WIDTH_REFERENCE, DEFAULT_NEVER_FIXED_WIDTH, reservedSegments } from './fixedWidth.ts'

  // 滚动数字（#17 PR-1）：给了 `reserve`（滚完之后的终值文本）时，前面补空白段到终值的段数，整个数字占终值的宽度（见 `reservedSegments`）。
  // 空白段没有字符、不进 `textContent`；占宽靠 `::before` 的伪元素文本，与数字格同一个办法。
  let {
    text,
    ref = DEFAULT_FIXED_WIDTH_REFERENCE,
    exclude = DEFAULT_NEVER_FIXED_WIDTH,
    reserve,
  }: { text: string; ref?: string; exclude?: readonly string[]; reserve?: string } = $props()

  const segments = $derived(reservedSegments(text, reserve, exclude))
</script>

<span class="fixed-width">{#each segments as seg, i (i)}{#if seg.kind === 'cell'}<span class="fw-cell" data-ref={ref}><span class="fw-glyph">{seg.ch}</span></span>{:else if seg.kind === 'blankCell'}<span class="fw-cell" data-ref={ref}></span>{:else if seg.kind === 'blankText'}<span class="fw-blank" data-ref={seg.text}></span>{:else}{seg.text}{/if}{/each}</span>

<style>
  .fixed-width {
    white-space: nowrap;
    /* 数字每帧换字符：把重排与重绘圈在这一块里，不连累外面。帧时间之后交给 AGY 在 T4 上量。 */
    contain: layout paint;
  }
  .fw-cell {
    position: relative;
    display: inline-block;
  }
  .fw-cell::before {
    content: attr(data-ref);
    visibility: hidden;
  }
  .fw-blank::before {
    content: attr(data-ref);
    visibility: hidden;
  }
  .fw-glyph {
    position: absolute;
    top: 0;
    left: 0;
    right: 0;
    text-align: center;
  }
</style>

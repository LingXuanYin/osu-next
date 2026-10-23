// 定宽文本（46d 2b）：官方 `fixedWidth` 的切分规则，纯函数，供 `FixedWidthText.svelte` 与单测使用。
//
// 官方语义（框架 `osu.Framework/Text/TextBuilder.cs` 的 `tryCreateGlyph`）：字体的 `FixedWidth` 为真时，
// 每个字形的前进宽是「参考字符」的纹理宽（`getConstantWidth()`，`TextBuilder.cs:333`），字形在格内居中；排除表里的字符保持自然宽。
// 更正：本文件早先写的「参考字符的前进宽」是错的。本仓在 CSS 里只能量前进宽，偏离的理由与数字见 `FixedWidthText.svelte` 头注释。
//   - 排除表缺省（`SpriteText.cs:34`）：`.`、`,`、`:`、空格、`U+00A0`、`U+202F`。
//   - 参考字符：官方缺省 `m`（`SpriteText.cs:542`）；本仓缺省 `0`（有意偏离，见 `DEFAULT_FIXED_WIDTH_REFERENCE`）；
//     Argon 计数器用 `5`（`ArgonCounterTextComponent.cs:141`）；Legacy 计数器也用 `5`，另排除 `, . % x`（`LegacySpriteText.cs:29-31`）。
// 本文件只做切分；量宽与居中在 `FixedWidthText.svelte` 的 CSS 里完成。
//
// 两个不可见字符用码点构造（`String.fromCharCode`），不直接写在源码里，免得被编辑器或工具悄悄换成普通空格。

const SPACE = String.fromCharCode(0x20)
const NO_BREAK_SPACE = String.fromCharCode(0xa0)
const NARROW_NO_BREAK_SPACE = String.fromCharCode(0x202f)

/** 框架缺省排除表（`SpriteText.cs:34` 的 `default_never_fixed_width_characters`，顺序照抄）。 */
export const DEFAULT_NEVER_FIXED_WIDTH: readonly string[] = ['.', ',', ':', SPACE, NO_BREAK_SPACE, NARROW_NO_BREAK_SPACE]

/**
 * 「Nx」连击后缀的排除表：x 保持自然宽，数字照常定宽。本仓的连击写作 `12x`（HUD、结算、排行榜卡片）；
 * 官方 Legacy 计数器的排除表也排除 `x`（`LegacySpriteText.cs:29-31`）。
 */
export const NEVER_FIXED_WIDTH_X_SUFFIX: readonly string[] = [...DEFAULT_NEVER_FIXED_WIDTH, 'x']

/**
 * 本仓缺省参考字符 `0`（有意偏离官方缺省 `m`，`SpriteText.cs:542`；leader 2026-10-23 裁定）。
 * 官方格宽是参考字形的纹理宽（`TextBuilder.cs:333`，`TexturedCharacterGlyph.cs:18`），Torus 的 padding 为 0，纹理宽 = 墨迹宽。
 * 本仓在 CSS 里只能量前进宽。Poppins（400 字重）的 `m` 前进 1.030em、墨迹约 0.90em，`0` 前进 0.628em、墨迹约 0.52em；
 * 照字面用 `m`，格宽是 `0` 的 1.64 倍。Torus 的 `m` 墨迹 0.57em 对 `0` 前进 0.53em（约 1.08 倍），
 * 所以用 `0` 复现的是官方「一格约等于一个数字宽」的效果。HUD 用 `5`（官方 Argon 计数器的参考字符），Poppins 的 5 与 0 前进宽在 400 字重下相同。
 */
export const DEFAULT_FIXED_WIDTH_REFERENCE = '0'

export type FixedWidthSegment = { readonly kind: 'cell'; readonly ch: string } | { readonly kind: 'text'; readonly text: string }

/**
 * 把文本切成「定宽格」（一个码点一格）与「自然宽段」（排除表里的字符，相邻的合并成一段）。
 * 按码点迭代，代理对不会被拆开；拼回全部段的文本与输入逐字相同。
 */
export function fixedWidthSegments(text: string, exclude: readonly string[] = DEFAULT_NEVER_FIXED_WIDTH): FixedWidthSegment[] {
  const out: FixedWidthSegment[] = []
  let pending = ''
  for (const ch of text) {
    if (exclude.includes(ch)) {
      pending += ch
      continue
    }
    if (pending !== '') {
      out.push({ kind: 'text', text: pending })
      pending = ''
    }
    out.push({ kind: 'cell', ch })
  }
  if (pending !== '') out.push({ kind: 'text', text: pending })
  return out
}

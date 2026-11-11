<script lang="ts">
  // 39i：一行位图字体文字（官方 `LegacySpriteText`）。排版（字距、定宽、缺字回落）全在 39e 的 `layoutLegacyText`，这里只把排好的字形摆出来。
  // 真实文字（`srText`，缺省同 `text`）放进视觉隐藏的节点：`textContent` 因此是终值，不随滚动中间态变，读屏也读它；字形是 `alt=""` 的图。
  import { layoutLegacyKitText, type LegacyFontKit } from '../../../skin/legacyFontKit.ts'
  import type { Rgb } from '../legacyHealthModel.ts'
  import LegacySprite from './LegacySprite.svelte'

  interface Props {
    kit: LegacyFontKit
    text: string
    /** 定宽：分数、准确率 true；连击、按键计数 false（`LegacySpriteText.FixedWidth`）。 */
    fixedWidth: boolean
    srText?: string | null
    tint?: Rgb | null
    additive?: boolean
    testid?: string
    extraStyle?: string
    /** 官方 `ScreenSpaceDrawQuad` 取的就是这一行（含缩放、不含 `Margin`）：布局里要按它量尺寸的件（准确率）在这里标出，`ArgonHud` 读它。 */
    quad?: string
  }
  let { kit, text, fixedWidth, srText, tint = null, additive = false, testid, extraStyle = '', quad }: Props = $props()

  const layout = $derived(layoutLegacyKitText(kit, text, fixedWidth))
</script>

<span class="row" data-testid={testid} data-hud-quad={quad} data-glyphs={layout.glyphs.length} style={`width:calc(var(--hud-u) * ${layout.width});height:calc(var(--hud-u) * ${layout.height});${extraStyle}`}>{#if srText !== null}<span class="sr">{srText ?? text}</span>{/if}{#each layout.glyphs as glyph, i (i)}{@const image = kit.glyphs.get(glyph.textureName)}{#if image}<LegacySprite url={image.url} width={glyph.width} height={glyph.height} {tint} {additive} extraStyle={`left:calc(var(--hud-u) * ${glyph.x});top:0`} />{/if}{/each}</span>

<style>
  .row {
    position: relative;
    display: block;
    flex: none;
  }

  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>

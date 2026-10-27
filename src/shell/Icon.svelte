<script lang="ts">
  // 46f：界面矢量图标（Font Awesome Free 5.15.4，path 数据与许可见 `icons.ts`）。写法照 `src/screens/RulesetIcon.svelte`：
  // 装饰性的 `aria-hidden` SVG，颜色继承 `currentColor`；高 = 1em、宽按字形比例，尺寸跟随所在元素的字号。
  // 视口与 FA5 的 em 格一致，字形的墨迹位置与官方 `SpriteIcon` 画的字形一致。
  //
  // 不接受 `class`：调用方在 `<Icon>` 上写的类名挂在本组件的 svg 上，调用方样式表里的选择器带的是调用方的 scope 类，匹配不到。
  // 需要间距或尺寸时，由调用方包一层自己的元素。
  import { ICONS, type IconName } from './icons.ts'

  let { name }: { name: IconName } = $props()

  const glyph = $derived(ICONS[name])
</script>

<svg
  class="icon"
  data-icon={name}
  viewBox="0 0 {glyph.width} {glyph.height}"
  width="{glyph.width / glyph.height}em"
  height="1em"
  fill="currentColor"
  aria-hidden="true"
  focusable="false"
>
  <path d={glyph.path} />
</svg>

<style>
  .icon {
    display: inline-block;
    overflow: visible;
    vertical-align: -0.125em;
  }
</style>

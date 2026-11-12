// 画布文字的字族与字体加载（46d 2b，D249）。
//
// Pixi 的 `Text` 不经过 CSS 的字族回落。原先两处写死 `fontFamily: 'sans-serif'`（osu 命中圈数字、taiko 判定词），
// 所以字体令牌换了它们不会跟着变。这里做两件事：
//   ① 字族读 `--font-family-base`，与 DOM 文字用的是同一份令牌。Pixi 会把它按逗号拆开、给没引号的族名加引号
//      （`pixi.js/lib/scene/text/canvas/utils/fontStringFromTextStyle.mjs`），所以整条列表可以原样交给它。
//   ② 栅格化之前等字体加载完成。Pixi 在首次渲染时把文字画进纹理并缓存；字体还没到就先画回落字体，字体到了也不会重画。
//      渲染器的 `create()` 是渲染循环开始之前唯一的 await 点，字体在这里加载。
// 字体加载失败时画面照常可用：Pixi 沿字族列表回落，列表末尾是系统字族。失败照样记到 console，不静默吞掉。

/** 读 `--font-family-base`。无 DOM 的环境（纯单测）回落到 `sans-serif`。 */
export function canvasFontFamily(): string {
  if (typeof document === 'undefined') return 'sans-serif'
  const token = getComputedStyle(document.documentElement).getPropertyValue('--font-family-base').trim()
  return token === '' ? 'sans-serif' : token
}

/**
 * 等画布要用的字体加载完成。`sample` 是画布上会出现的字符，只为它们取到对应的字面（数字与判定词都在拉丁切片里）。
 * `weight` 缺省 700，对应 osu 命中圈数字与 taiko 判定词原来的 `fontWeight: 'bold'`；mania 判定字是 Regular（订正 1），传 400。
 * 字重要和画布上 Text 的 `fontWeight` 一致：只加载一档字重的话，别的字重首次栅格化会回落到系统字体，之后不重画。
 */
export async function loadCanvasTextFonts(sample: string, weight: 400 | 700 = 700): Promise<void> {
  try {
    await document.fonts.load(`${weight} 20px ${canvasFontFamily()}`, sample)
  } catch (err) {
    console.warn('[canvasText] Canvas font failed to load, this render falls back to the system font family', err)
  }
}


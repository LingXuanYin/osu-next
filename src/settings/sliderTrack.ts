// 32c 第二阶段 2b（D254 后半）：滑块轨道的填充分界。
//
// 官方 `RoundedSliderBar`（`osu.Game/Graphics/UserInterface/RoundedSliderBar.cs:82-104`）：轨道左段是 accent、右段是底色，分界线在 nub 的中心；
// nub 中心的行程是从半个 nub 宽走到右端减半个 nub 宽（`RangePadding = Nub.DEFAULT_EXPANDED_SIZE / 2`，`:65`）。
// 原生 `<input type="range">` 留在底下，它的轨道画在 input 自己的背景上（`SettingsScreen.svelte` 的 `style:background-image`），
// 这里只算那道分界。颜色与几何都用令牌：`--accent`、`--surface-4`、`--settings-nub-width`（`app.css`）。
//
// 纯函数，单测直接调；DOM 与样式都在 `SettingsScreen.svelte`。

/** `value` 为 0–1（音量的原始比例）。越界的值夹到 0–1，非有限数当 0。返回一个 CSS `linear-gradient`，分界处硬切。 */
export function sliderTrackFill(value: number): string {
  const clamped = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
  const stop = `calc(var(--settings-nub-width) / 2 + (100% - var(--settings-nub-width)) * ${clamped.toFixed(4)})`
  return `linear-gradient(to right, var(--accent) ${stop}, var(--surface-4) ${stop})`
}

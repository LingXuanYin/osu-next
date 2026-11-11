// 33 段 A：官方 `RomanisableString`（`osu-framework` `RomanisableString.cs:46-52` `GetPreferred`）。
// 谱面标题 / 艺术家同时有拉丁版（`Title` / `Artist`）和原文（`TitleUnicode` / `ArtistUnicode`），显示哪一个由
// `FrameworkSetting.ShowUnicode`（默认 false，`FrameworkConfigManager.cs:45`）决定；这个纯函数只管「两项里取哪一项」。
// 显示点不直接调它，调 `./index.ts` 的 `metadataText()`（读那个开关，随开关响应）。

/**
 * `romanised`（`Title`）为空时用 `original`（`TitleUnicode`）；`original` 为空时用 `romanised`；两项都有时按 `preferOriginal` 取其一。
 */
export function pickRomanisable(romanised: string, original: string | undefined, preferOriginal: boolean): string {
  const originalText = original ?? ''
  if (romanised === '') return originalText
  if (originalText === '') return romanised
  return preferOriginal ? originalText : romanised
}

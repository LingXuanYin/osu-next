// 43j 第三阶段（leader 裁定 2026-10-15「审第二阶段报告后」第 4 条）：Options 弹层的纯数据部分。
//
// 官方 `FooterButtonOptions.Popover.cs`（`pinned-b11b274d`）：
//   · 标题的「上下文」：「所有难度」那一组放谱面集的显示名（`:64` `beatmap.BeatmapSet.ToString()`）。出处链：
//     `BeatmapSetInfo.cs:99` `ToString() => Metadata.GetDisplayString()`（`Metadata` 取第一个难度的元数据，`:41`）
//     → `ModelExtensions.cs:51-52`（`IBeatmapSetInfo` ⇒ `Metadata.GetDisplayTitle()`）
//     → `BeatmapMetadataInfoExtensions.cs:57-64` `GetDisplayTitle`：`"{artist} - {title}{ (author)}".Trim()`，
//       artist / title 为空时分别是 `unknown artist` / `unknown title`，作者为空则不带括号。
//     用的是罗马化字段（`Artist` / `Title`），不是 Unicode 字段。
//   · 数字键 1–9（`:146-164` `OnKeyDown`）：按住 Ctrl 不处理（`:149`，注释：`ToolbarRulesetSelector` 用 Ctrl + 数字）；
//     按键重复不处理（`:151` `!e.Repeat`）；`Key.Number1`..`Number9` 是**物理主键盘数字行**（小键盘是 `Keypad1..9`，不在范围内），
//     所以这里按 `KeyboardEvent.code`（`Digit1`..`Digit9`）判，不按 `key`。第 N 个按钮 = 弹层里按顺序的第 N 个 `OptionButton`
//     （`:155` `OfType<OptionButton>()`：标题块与 10 单位的间隔不是按钮，不计数；被禁用的按钮照样占一个序号）。

/** 取 `set.sets[0]`（官方 `BeatmapSetInfo.Metadata` 取第一个难度的元数据）；一个难度都没有时同官方 `new BeatmapMetadata()`：全空。 */
export interface SetMetadataSource {
  readonly sets: readonly { readonly artist: string; readonly title: string; readonly creator: string }[]
}

/** 官方 `GetDisplayTitle`：`"{artist} - {title}{ (author)}".Trim()`。 */
export function setDisplayTitle(set: SetMetadataSource): string {
  const meta = set.sets[0]
  const author = !meta?.creator ? '' : ` (${meta.creator})`
  const artist = !meta?.artist ? 'unknown artist' : meta.artist
  const title = !meta?.title ? 'unknown title' : meta.title
  return `${artist} - ${title}${author}`.trim()
}

export interface OptionsKeyEvent {
  readonly code: string
  readonly ctrlKey: boolean
  readonly repeat: boolean
}

/**
 * 这次按键要触发第几个动作按钮（从 0 数）；不是该处理的按键返回 `null`。
 * 条件逐条对应官方 `:149`（Ctrl）、`:151`（Repeat、`Number1`..`Number9`）、`:153`（`requested = key - Number1`）。
 */
export function optionsActionIndexForKey(event: OptionsKeyEvent): number | null {
  if (event.ctrlKey) return null
  if (event.repeat) return null
  const match = /^Digit([1-9])$/.exec(event.code)
  if (!match) return null
  return Number(match[1]) - 1
}

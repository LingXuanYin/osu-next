// 偏移控件的显示模型（09b 乙段）。纯函数，不 import Svelte。官方出处：`AudioOffsetAdjustControl.cs`（pinned-b11b274d）
// 的 `updateHintText`（:157-182）与 `BeatmapOffsetControl.GetOffsetExplanatoryText`（:353-368）。
// 文字在 `src/i18n/strings/offset.ts`（33 段 C：英文照官方 `AudioSettingsStrings.cs` / `BeatmapOffsetControlStrings.cs`，zh 是原来的中文）；
// 三态的判定、按钮与刻度的显隐照官方。

import { t } from '../../i18n/index.ts'
import { OffsetStrings } from '../../i18n/strings/offset.ts'

/** 一个整数毫秒值的写法，-0 归成 0。 */
function ms(value: number): string {
  return `${value === 0 ? 0 : value} ms`
}

/** 滑条旁的值文字：官方 `LabelFormat = v => $"{v:N0} ms"`（`AudioOffsetAdjustControl.cs:65`）。 */
export function offsetValueLabel(offsetMs: number): string {
  return ms(offsetMs)
}

/**
 * 解释文字（官方滑条的 Tooltip，`:66` 的 `TooltipFormat = GetOffsetExplanatoryText`）：0 只显示数值；
 * 正值追加「物件提前出现」，负值追加「物件延后出现」（`BeatmapOffsetControlStrings.cs:35-40`）。
 */
export function offsetExplanation(offsetMs: number): string {
  if (offsetMs === 0) return ms(0)
  return t(offsetMs > 0 ? OffsetStrings.explainEarlier : OffsetStrings.explainLater, { offset: ms(offsetMs) })
}

export type OffsetHintKind = 'none' | 'correct' | 'suggest'

export interface OffsetControlView {
  readonly hint: { readonly kind: OffsetHintKind; readonly text: string }
  /** 「应用建议偏移」按钮可点。 */
  readonly applyEnabled: boolean
  /** 历史刻度带显示。 */
  readonly ticksVisible: boolean
}

/**
 * 三态，顺序与官方一致（`updateHintText`）：
 *  - 没有历史点（建议为 null）：按钮禁用、刻度隐藏（`:161-163`）；
 *  - |建议 − 当前| < 1：按钮禁用、刻度显示，「你的偏移设置是正确的」（`:166-170`）；
 *  - 其余：按钮启用、刻度显示，写出局数与建议值（`:175-178`）。
 * `playCount` 是历史点的个数（官方 `averageHitErrorHistory.Count`）。官方文案带单复数（`PluralisableString`，1 局 / 多局），英文分两条。
 */
export function offsetControlView(params: { current: number; suggestion: number | null; playCount: number }): OffsetControlView {
  const { current, suggestion, playCount } = params
  if (suggestion === null) {
    return { hint: { kind: 'none', text: t(OffsetStrings.hintNone) }, applyEnabled: false, ticksVisible: false }
  }
  if (Math.abs(suggestion - current) < 1) {
    const text = t(playCount === 1 ? OffsetStrings.hintCorrectOne : OffsetStrings.hintCorrectMany, { count: playCount })
    return { hint: { kind: 'correct', text }, applyEnabled: false, ticksVisible: true }
  }
  const text = t(playCount === 1 ? OffsetStrings.hintSuggestOne : OffsetStrings.hintSuggestMany, { count: playCount, offset: ms(suggestion) })
  return { hint: { kind: 'suggest', text }, applyEnabled: true, ticksVisible: true }
}

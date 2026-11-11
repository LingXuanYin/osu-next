// 偏移控件的显示模型（09b 乙段）。纯函数，不 import Svelte。官方出处：`AudioOffsetAdjustControl.cs`（pinned-b11b274d）
// 的 `updateHintText`（:157-182）与 `BeatmapOffsetControl.GetOffsetExplanatoryText`（:353-368）。
// 文字是本仓的中文译名；三态的判定、按钮与刻度的显隐照官方。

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
  return `${ms(offsetMs)}（${offsetMs > 0 ? '物件提前出现' : '物件延后出现'}）`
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
 * `playCount` 是历史点的个数（官方 `averageHitErrorHistory.Count`）。
 */
export function offsetControlView(params: { current: number; suggestion: number | null; playCount: number }): OffsetControlView {
  const { current, suggestion, playCount } = params
  if (suggestion === null) {
    return { hint: { kind: 'none', text: '玩几张图，就能得到建议偏移！' }, applyEnabled: false, ticksVisible: false }
  }
  if (Math.abs(suggestion - current) < 1) {
    return { hint: { kind: 'correct', text: `根据最近 ${playCount} 局，你的偏移设置是正确的！` }, applyEnabled: false, ticksVisible: true }
  }
  return { hint: { kind: 'suggest', text: `根据最近 ${playCount} 局，建议偏移为 ${ms(suggestion)}。` }, applyEnabled: true, ticksVisible: true }
}

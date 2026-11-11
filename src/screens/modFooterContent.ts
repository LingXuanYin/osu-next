// 43u：Mods 浮层的页脚内容（官方 `ModSelectFooterContent`）与搜索框的纯决策。DOM 的读取、计时与状态写入都在 `SongSelect.svelte`。
//
// 官方出处（`pinned-b11b274d`，目录省略 `osu.Game/`；行号逐条亲验）：
//   · `Overlays/Mods/ModSelectFooterContent.cs:142-163`  叠放判定：最后一个按钮的右缘 > 内容区右缘往左 640（写死，不取展开后的实际宽度，免得展开与收起互相触发）。
//   · `Overlays/Mods/VerticalAttributeDisplay.cs:74-120` 属性值与原值差在 0.01 以内 = 白色，变小 = 难度降低色，变大 = 难度提高色；`:122-` 的计数器格式 `0.0#`。
//   · `Overlays/Mods/BeatmapAttributesDisplay.cs:155-157` BPM = `FormatUtils.RoundBPM(谱面 BPM, 速率)`，写成 `0 BPM`；`Utils/FormatUtils.cs` 的 `RoundBPM` 是 `(int)Math.Round(baseBpm * rate)`（C# 默认舍入：整数中点向偶数取整）。
//   · `Overlays/Mods/DeselectAllModsButton.cs:33-36`     已选 mod 里有非 System 类型才可用。
//   · `Overlays/Mods/ModSelectOverlay.cs:262-280`        预选：缩写或名称与搜索词完全相等（不分大小写）者优先，否则第一个可见 mod；搜索词为空则没有预选。
//   · `Overlays/Mods/ModSelectOverlay.cs:601-610`        DeselectAllMods：搜索框没有焦点、定制区收起时才触发页脚的「全部取消」。

import { roundDisplayValue } from './songSelectDetails.ts'
import { slotMatches } from './songSelectKeys.ts'
import type { GlobalActionId, PhysicalKey, Slot } from '../settings/keybinds.ts'

/** 官方写死的 640（`ModSelectFooterContent.cs:150-151`）：展开后的谱面属性显示大致有这么宽。 */
export const STACK_PROJECTION_UNITS = 640

/**
 * 排名信息与谱面属性显示要不要纵向叠放。三个数都是屏幕坐标（px）；`projectionPx` = 640 × 选歌页单位。
 * 官方 `Update()`：`rightEdgeOfLastButton > buttonFlow.ToScreenSpace(buttonFlow.DrawSize - (640, 0)).X`，
 * `buttonFlow` 是铺满内容区的一行，所以投影线 = 内容区右缘 − 640。
 */
export function displaysStackedVertically(lastButtonRightPx: number, contentRightPx: number, projectionPx: number): boolean {
  return lastButtonRightPx > contentRightPx - projectionPx
}

export type AttributeEffect = 'none' | 'reduction' | 'increase'

/** `Precision.AlmostEquals(new, old, 0.01)` ⇒ 没变（`<=`）；变小 ⇒ 降低；变大 ⇒ 提高。 */
export function attributeEffect(original: number, adjusted: number): AttributeEffect {
  if (Math.abs(adjusted - original) <= 0.01) return 'none'
  return adjusted < original ? 'reduction' : 'increase'
}

/** C# `ToLocalisableString("0.0#")`：至少一位小数、至多两位。 */
export function formatAttributeValue(value: number): string {
  const two = value.toFixed(2)
  return two.endsWith('0') ? value.toFixed(1) : two
}

/** `FormatUtils.RoundBPM`：`(int)Math.Round(baseBpm * rate)`（C# 默认舍入，中点向偶数）。 */
export function roundBpm(baseBpm: number, rate: number): number {
  return roundDisplayValue(baseBpm * rate)
}

/** `count.ToLocalisableString("0 BPM")`。 */
export function formatBpm(bpm: number): string {
  return `${bpm} BPM`
}

export interface PreselectCandidate {
  readonly acronym: string
  readonly name: string
}

/** 搜索词非空时：完全相等的缩写或名称优先，否则第一个可见 mod；没有可见 mod 或搜索词为空 ⇒ `null`。 */
export function preselectedAcronym(searchTerm: string, visible: readonly PreselectCandidate[]): string | null {
  if (searchTerm.length === 0) return null
  const term = searchTerm.toLowerCase()
  const exact = visible.find((mod) => mod.acronym.toLowerCase() === term || mod.name.toLowerCase() === term)
  return (exact ?? visible[0])?.acronym ?? null
}

/** 已选里有非 System 类型的才可用；找不到类型的缩写按非 System 算。 */
export function isDeselectAllEnabled(activeAcronyms: readonly string[], typeOf: (acronym: string) => string | undefined): boolean {
  return activeAcronyms.some((acronym) => typeOf(acronym) !== 'System')
}

export interface DeselectAllContext {
  readonly footerPanel: 'mods' | 'options' | null
  readonly searchBoxFocused: boolean
  /** 定制区收起着（`ModSelectOverlay.cs:603`）：`SongSelect.svelte` 传 `!customisationExpanded`（22f 接上：定制区里有了种子文本框，展开着时 Backspace 是删字）。 */
  readonly customisationCollapsed: boolean
}

export function deselectAllModsApplies(ctx: DeselectAllContext): boolean {
  return ctx.footerPanel === 'mods' && !ctx.searchBoxFocused && ctx.customisationCollapsed
}

/** 这次按键是不是 `deselectAllMods` 的绑定（精确修饰键，玩家改过键就按改过的）；传入 `resolveGlobalBindings('songSelect', …)` 的结果。 */
export function matchDeselectAllMods(
  songSelectBindings: ReadonlyMap<GlobalActionId, readonly Slot[]>,
  pressedKeys: ReadonlySet<PhysicalKey>,
  triggerKey: PhysicalKey,
): boolean {
  return songSelectBindings.get('deselectAllMods')?.some((slot) => slotMatches(slot, pressedKeys, triggerKey)) ?? false
}

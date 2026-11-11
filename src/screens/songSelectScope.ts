
/** 处于「仅看这一集」：限定的集合 id，以及进入前的选中项（`rowIdentityKey`，没有选中时 null）。 */
export interface ScopeState {
  readonly setId: string
  readonly before: string | null
}

/** 进入。已经处于该状态时原样返回（再点无效：不换集合，也不覆盖第一次记下的选中项）。 */
export function enterScope(current: ScopeState | null, setId: string, beforeSelectionKey: string | null): ScopeState {
  return current ?? { setId, before: beforeSelectionKey }
}

/** 退出。`restore` = 要恢复的进入前的选中项；没处于该状态、或进入时没有选中项时为 null。 */
export function exitScope(current: ScopeState | null): { next: null; restore: string | null } {
  return { next: null, restore: current?.before ?? null }
}

/** 集合面板的色块条可不可点。 */
export function setSpreadEnabled(input: { readonly expanded: boolean; readonly scoped: boolean }): boolean {
  return input.expanded && !input.scoped
}

/** 单独难度面板的色块可不可点（已处于该状态时这个色块整个不显示）。 */
export function standaloneSpreadEnabled(input: { readonly selected: boolean; readonly scoped: boolean }): boolean {
  return input.selected && !input.scoped
}

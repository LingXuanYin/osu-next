// 13rk：结算页的全局动作 QuickExit（官方 `osu.Game/Screens/Ranking/ResultsScreen.cs:493-514`，`OnPressed(KeyBindingPressEvent<GlobalAction>)`）：
//   屏幕还是当前屏时直接 `this.Exit()`（缺省 Ctrl+`，`GlobalActionContainer.cs:176`），按下即退，不是游玩里的按住确认（那是 `HotkeyExitOverlay`，只挂在 `Player` 上）；
//   也不先收什么面板（官方只有 Back 才先收统计面板，`:427-436`）。开头是 `if (e.Repeat) return false`。键位读改键表（`keybinds.ts`：`quickExit` 在 inGame 槽），修饰键精确相等，不写死。
// 官方同一处还有 `Select`（缺省 Space / Enter）切换统计面板；本仓的统计面板（「更多统计」抽屉）已经拿掉（所有者 2026-12-03），没有可切的东西，这个键不再接，
// Space / Enter 回到浏览器的原生行为（激活有焦点的按钮）。

import {
  maniaDualStageVariant,
  resolveGlobalBindings,
  resolveRulesetBindings,
  slotMatchesExactModifiers,
  type GlobalActionId,
  type GlobalCategory,
  type GlobalShortcutOverrides,
  type PhysicalKey,
  type RulesetKeyBindingOverrides,
  type RulesetName,
  type RulesetScope,
} from '../../settings/keybinds.ts'

export type ResultsKeyAction = 'quickExit'

/** 这一下按下是不是结算页的 QuickExit。按键重复不算。 */
/** #87 D4：结算页上仍然生效的全局快捷键（浮层、音量与音乐控制、通用）。「选择」与上下选择不算：Enter / Space 在结算页就是「下一张」。 */
const AUTO_NEXT_GLOBAL_CATEGORIES: readonly GlobalCategory[] = ['general', 'overlays', 'audioControl']
const AUTO_NEXT_ADVANCE_ACTIONS: ReadonlySet<GlobalActionId> = new Set<GlobalActionId>(['select', 'selectPrevious', 'selectNext'])

/** #87 D4：这一下按下是不是一个此刻生效的全局快捷键（倒数遇到它就停，键照它原来的意思走，见 `autoNextCountdown.ts` 的 `autoNextKeyEffect`）。 */
export function globalShortcutHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): boolean {
  for (const category of AUTO_NEXT_GLOBAL_CATEGORIES) {
    for (const [action, slots] of resolveGlobalBindings(category, overrides)) {
      if (AUTO_NEXT_ADVANCE_ACTIONS.has(action)) continue
      if (slots.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger))) return true
    }
  }
  return false
}

/** 这个模式在游玩里可能用到的键位作用域。mania 不知道刚才那一局是几键（结算页没有这份信息），取所有键数（单舞台 1–10、双舞台每台 1–10）。 */
function gameplayScopesOf(mode: RulesetName): RulesetScope[] {
  if (mode !== 'mania') return [{ ruleset: mode, variant: 1 }]
  const scopes: RulesetScope[] = []
  for (let k = 1; k <= 10; k++) scopes.push({ ruleset: 'mania', variant: k }, { ruleset: 'mania', variant: maniaDualStageVariant(k) })
  return scopes
}

/**
 * #87 Q10：这一下按的是不是这个模式的游玩键（改过的键位照改后的；不管修饰键：连打时手指还在击打键上）。
 * 真人打完、因「手打结算后自动下一首」开着而倒数的结算页，游玩键既不开下一张也不停倒数（谱面末尾还在连打的那几下不会跳过结算页）。
 */
export function gameplayKeyHit(mode: RulesetName, trigger: PhysicalKey, overrides: RulesetKeyBindingOverrides): boolean {
  for (const scope of gameplayScopesOf(mode)) {
    for (const slots of resolveRulesetBindings(scope, overrides).values()) {
      if (slots.some((slot) => slot !== null && slot.keys.includes(trigger))) return true
    }
  }
  return false
}

export function resultsKeyAction(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides, repeat: boolean): ResultsKeyAction | null {
  if (repeat) return null
  const bound = resolveGlobalBindings('inGame', overrides).get('quickExit')?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
  return bound ? 'quickExit' : null
}

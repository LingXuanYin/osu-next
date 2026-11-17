// 游玩里由 HUD 接的三个全局键（官方 `HUDOverlay.OnPressed`），出处见 `hudKeys.test.mts` 头注释。绑定按当前覆盖现取，修饰键精确相等（`slotMatchesExactModifiers`）。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../../settings/keybinds.ts'

export type HudKeyAction = 'toggleInGameInterface' | 'toggleInGameLeaderboard' | 'holdForHud'

/** 这次按下是不是上面三个动作之一。`pressedKeys` 含触发键本身。 */
export function hudKeyActionFor(triggerKey: PhysicalKey, pressedKeys: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): HudKeyAction | null {
  const bindings = resolveGlobalBindings('inGame', overrides)
  for (const action of ['toggleInGameInterface', 'toggleInGameLeaderboard', 'holdForHud'] as const) {
    if (bindings.get(action)?.some((slot) => slotMatchesExactModifiers(slot, pressedKeys, triggerKey))) return action
  }
  return null
}

/** 106：游玩屏收到一次 keydown 时 HUD 键的处理结果。`act` 是要执行的动作（自动重复、加载中、Meta 时为 null），`preventDefault` 是否吃掉这次按键。 */
export interface HudKeyOutcome {
  readonly act: HudKeyAction | null
  readonly preventDefault: boolean
}

export interface HudKeyContext {
  readonly metaKey: boolean
  readonly repeat: boolean
  /** 加载屏上还没有 HUD，不处理。 */
  readonly loading: boolean
  /** 暂停层 / 失败层露出。官方菜单只吃上 / 下 / 确认 / 返回（`GameplayMenuOverlay.cs:209-231`），不拦 HUD 的三个键，所以不影响动作；
   *  只影响按键吃不吃：本仓菜单用 Tab / Shift+Tab 在按钮间循环键盘焦点，菜单露出时不吃这两个键。 */
  readonly menuShown: boolean
}

/**
 * 106：游玩屏收到一次 keydown 时 HUD 键怎么处理。
 *  - 绑定了的两个 toggle：不看暂停层 / 失败层（官方 `HUDOverlay.OnPressed` 不看，`:389-424`），照样执行。自动重复不再执行（`:391-392`）。
 *    按键吃不吃：没有菜单时吃掉（官方 `OnPressed` 返回 true；不吃的话 Tab 会让浏览器挪焦点、窗口失焦而误暂停，自动重复同样要吃）；
 *    菜单露出时不吃，因为本仓的暂停层 / 失败层用 Tab / Shift+Tab 在按钮之间循环键盘焦点（`GameplayMenu.svelte` 的 `onWindowKeydown`，21b-1 裁定 g、C-11），吃掉就没法用键盘到达按钮。
 *    官方菜单没有这条焦点路径（只用上 / 下 / 确认选中），这是本仓为键盘可达性加的、与官方并存的行为。`holdForHud` 不吃按键（`:396-398`）。
 *  - 没有动作的 Tab / Shift+Tab（用户把它们改走之后）：官方没有处理者的键什么也不做，这里吃掉浏览器的焦点移动；菜单露出时留给菜单的焦点循环。带 Ctrl / Alt 的组合是浏览器与系统的，不拦。
 */
export function hudKeyOutcome(triggerKey: PhysicalKey, pressedKeys: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides, context: HudKeyContext): HudKeyOutcome {
  const none: HudKeyOutcome = { act: null, preventDefault: false }
  if (context.metaKey || context.loading) return none
  const action = hudKeyActionFor(triggerKey, pressedKeys, overrides)
  if (action === 'toggleInGameInterface' || action === 'toggleInGameLeaderboard') return { act: context.repeat ? null : action, preventDefault: !context.menuShown }
  if (action === 'holdForHud') return { act: context.repeat ? null : action, preventDefault: false }
  if (triggerKey === 'tab' && !pressedKeys.has('control') && !pressedKeys.has('alt') && !context.menuShown) return { act: null, preventDefault: true }
  return none
}

/** 官方 `OnReleased(HoldForHUD)`：按住键组合里的任一个键松开，这个动作就结束。 */
export function releasesHoldForHud(releasedKey: PhysicalKey, overrides: GlobalShortcutOverrides): boolean {
  return resolveGlobalBindings('inGame', overrides).get('holdForHud')?.some((slot) => slot?.keys.includes(releasedKey) ?? false) ?? false
}

// #87 电台自动在游玩屏这一侧的小判断（裁决本身在 `replay/radioArbiter.ts`）：这一局能不能开、F8 有没有按中、追帧与静音。

import { resolveGlobalBindings, slotMatchesExactModifiers, type GlobalShortcutOverrides, type PhysicalKey } from '../settings/keybinds.ts'
import { CATCHING_UP_THRESHOLD_MS, catchUp, type SuppressibleSamplePlayer } from './gameplaySeek.ts'

/** 不支持电台自动的 mod：官方 `ModAutoplay.cs:26` 与 Cinema、Relax、AdaptiveSpeed 不兼容；Autopilot 自己就在代打光标。 */
export const RADIO_AUTO_BLOCKING_MODS: readonly string[] = ['RX', 'AP', 'AS', 'CN']

/** `none`：不是漫游台开的一局，一切照旧；`blocked`：漫游的一局，但 mod 不支持（或这一局本来就是观看），开关不可用、失焦照旧暂停。 */
export type RadioAutoAvailability = 'none' | 'available' | 'blocked'

export function radioAutoAvailability(input: { readonly roam: boolean; readonly watching: boolean; readonly mods: readonly string[] }): RadioAutoAvailability {
  if (!input.roam) return 'none'
  if (input.watching || input.mods.some((m) => RADIO_AUTO_BLOCKING_MODS.includes(m))) return 'blocked'
  return 'available'
}

/** 这次按下是不是 `toggleRadioAutoplay`（缺省 F8，改键面板可改；修饰键精确相等，同 `saveReplay.ts`）。 */
export function radioAutoKeyHit(trigger: PhysicalKey, pressed: ReadonlySet<PhysicalKey>, overrides: GlobalShortcutOverrides): boolean {
  const slots = resolveGlobalBindings('inGame', overrides).get('toggleRadioAutoplay')
  return slots?.some((slot) => slotMatchesExactModifiers(slot, pressed, trigger)) ?? false
}

/** 电台自动追帧时打击音、故事板音效静音：标签页隐藏，或落后音轨超过 200 ms（官方 `samplePlaybackDisabled = IsCatchingUp || IsPaused`，`Player.cs:564`；
 *  `IsCatchingUp` 的阈值同 `gameplaySeek.ts` 的 `CATCHING_UP_THRESHOLD_MS`）。 */
export function radioCatchingUp(hidden: boolean, behindMs: number): boolean {
  return hidden || behindMs > CATCHING_UP_THRESHOLD_MS
}

/** 电台自动驱动时 playfield 向音轨追一次（帧稳定的步子，`gameplaySeek.ts` 的 `catchUp`；每一步经裁决按各帧自己的时刻喂自动的帧）。
 *  追帧中先把打击音静音（解除在调用方渲染之后、追近了才做，同观看局的 seek）。返回追到哪、这次有没有静音。 */
export function radioCatchUp(
  arbiter: { advanceTo(toMs: number): void },
  o: { readonly fromMs: number; readonly targetMs: number; readonly hidden: boolean; readonly budgetMs: number; readonly samplePlayer: SuppressibleSamplePlayer; readonly now: () => number },
): { readonly reachedMs: number; readonly suppressed: boolean } {
  const suppressed = radioCatchingUp(o.hidden, o.targetMs - o.fromMs)
  if (suppressed) o.samplePlayer.setSuppressed(true)
  const r = catchUp((t) => arbiter.advanceTo(t), o.fromMs, o.targetMs, o.budgetMs, o.now)
  return { reachedMs: r.reachedMs, suppressed }
}

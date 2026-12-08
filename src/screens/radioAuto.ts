// #87 电台自动在游玩屏这一侧的小判断（裁决本身在 `replay/radioArbiter.ts`）：这一局能不能开、F8 有没有按中、追帧与静音。

import {
  maniaDualStageVariant,
  resolveGlobalBindings,
  slotMatchesExactModifiers,
  type GlobalShortcutOverrides,
  type PhysicalKey,
  type RulesetActionId,
  type RulesetName,
  type RulesetScope,
  type Slot,
} from '../settings/keybinds.ts'
import { watchActionFor } from '../replay/watchKeys.ts'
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

/** #87 失焦交给电台自动的判据：只有窗口本身的 `blur` 算失焦。`Gameplay` 的监听挂在 window 的捕获阶段（先于输入层补发的松开），
 *  页面里任何元素失焦（焦点从按钮挪到舞台）也会经过它，那不是失焦。 */
export function isWindowBlur(target: EventTarget | null, win: EventTarget): boolean {
  return target === win
}

/** #139：游玩开局时交不交给电台自动（只在电台自动可用的漫游实况局）：漫游里选了 AT（`initialAuto`），或开局时窗口已经没有焦点——
 *  失焦只有 `blur` 边沿，放行到挂上监听之间失焦就收不到，开局补查一次等同一次失焦。 */
export function radioAutoOnStart(input: { readonly availability: RadioAutoAvailability; readonly initialAuto: boolean; readonly windowFocused: boolean }): boolean {
  return input.availability === 'available' && (input.initialAuto || !input.windowFocused)
}

/** #134：这一局开局时输入归电台自动——漫游的一局、电台自动可用、开局就交给自动（`Gameplay` 开局 `engageRadioAuto` 的同一判据：
 *  `initialAuto` 只在有裁决、即 `available` 的局里生效）。过渡屏据此不等窗口焦点（`playerLoaderRules.ts` 的 `windowActiveRequiredFor`）。 */
export function radioAutoAtStart(input: { readonly roam: boolean; readonly watching: boolean; readonly mods: readonly string[]; readonly initialAuto: boolean }): boolean {
  return input.initialAuto && radioAutoAvailability(input) === 'available'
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

// ---- #121：电台自动在手时 seek（照观看局的回放键与进度条），以及 Backspace 回退 10 秒 ----
// 有意偏离官方，见 #121：官方单人游玩不能 seek，失败是终局（`Player.cs:989-1025` 的 `onFail` / `onFailComplete`，`FailAnimationContainer.cs`）。

/** 这一局的游玩键作用域（与各模式输入层同一把钥匙：osu!、taiko、catch 固定 variant 1，mania 按舞台拆分，同 `mania/input.ts` 的 `buildBindings`）。 */
export function playScopeFor(ruleset: RulesetName, maniaSplit?: { readonly perStageColumns: number; readonly stageCount: number }): RulesetScope {
  if (ruleset !== 'mania') return { ruleset, variant: 1 }
  const split = maniaSplit ?? { perStageColumns: 4, stageCount: 1 }
  return { ruleset, variant: split.stageCount === 2 ? maniaDualStageVariant(split.perStageColumns) : split.perStageColumns }
}

/** `key` 是不是这局某个游玩动作的键（任一槽位的任一键）。 */
function isPlayKey(key: PhysicalKey, playKeys: ReadonlyMap<RulesetActionId, readonly Slot[]>): boolean {
  for (const slots of playKeys.values()) for (const slot of slots) if (slot?.keys.includes(key)) return true
  return false
}

/** 电台自动在手时这次按下是不是观看控制：只认观看局回放键里的两个 seek 动作（缺省 ← / →）与快进（缺省 Shift，#170），改键照新键；
 *  那个键同时是这局的游玩键时留给游玩（按下即接手），只能拖进度条（catch 缺省的移动键就是 ← / →、冲刺就是 Shift）。按实际键位判，不写死模式。
 *  暂停、逐帧、Ctrl+H 不接：实况局的暂停是暂停菜单，逐帧要停走时钟。 */
export function radioWatchKeyAction(
  trigger: PhysicalKey,
  pressed: ReadonlySet<PhysicalKey>,
  overrides: GlobalShortcutOverrides,
  playKeys: ReadonlyMap<RulesetActionId, readonly Slot[]>,
): 'seekReplayBackward' | 'seekReplayForward' | 'fastForwardReplay' | null {
  const action = watchActionFor(trigger, pressed, overrides)
  if (action !== 'seekReplayBackward' && action !== 'seekReplayForward' && action !== 'fastForwardReplay') return null
  return isPlayKey(trigger, playKeys) ? null : action
}

/** 回退一次退多少。 */
export const REWIND_MS = 10_000

/** 回退的下限：跳过前奏的落点（`GameplayStartTime − 1000`，同 `skipIntroTargetMs` 的 `MINIMUM_SKIP_TIME_MS`），不为负。 */
export function rewindFloorMs(gameplayStartTimeMs: number): number {
  return Math.max(0, gameplayStartTimeMs - 1000)
}

/** 回退落点：`max(下限, 此刻 − 10 秒)`；不往前跳，没得退（此刻不晚于下限）时为 `null`。 */
export function rewindTargetMs(nowMs: number, floorMs: number): number | null {
  const target = Math.max(floorMs, nowMs - REWIND_MS)
  return target < nowMs ? target : null
}

/** 这次按下要不要回退：Backspace（不带修饰键，不可改键：游戏内没有别的动作用它）；游玩中、失败演出中、失败层上；文字框有焦点、暂停中（暂停菜单留着自己的键）不响应。
 *  Backspace 是这局的游玩键（玩家改的）时游玩中留给游玩；失败之后不收游玩输入，照常回退。 */
export function rewindKeyAction(o: {
  readonly trigger: PhysicalKey
  readonly pressed: ReadonlySet<PhysicalKey>
  readonly available: boolean
  readonly playState: string
  readonly textInputFocused: boolean
  readonly playKeys: ReadonlyMap<RulesetActionId, readonly Slot[]>
  readonly targetMs: number | null
}): boolean {
  if (!o.available || o.textInputFocused || o.targetMs === null) return false
  // 只看修饰键（按着游玩键时照样回退：mania 手上压着长条也能按）。
  if (o.trigger !== 'backspace' || o.pressed.has('control') || o.pressed.has('alt') || o.pressed.has('shift')) return false
  if (o.playState === 'failing' || o.playState === 'failed') return true
  return o.playState === 'playing' && !isPlayKey('backspace', o.playKeys)
}

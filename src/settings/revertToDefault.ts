// 32f 段 A：设置条目的单条「恢复默认」按钮的纯函数（不碰 Svelte、DOM；段 B 的组件只调这里）。
//
// 两种样式照官方两套按钮各写一支（票面裁定 1：判定与点击只有一份，几何与禁用表现按样式分开）：
//   settings —— 设置页（官方 SettingsItemV2 + SettingsRevertToDefaultButton）：右侧叠放，不等于缺省且没禁用才显示。
//   player   —— 过渡屏右栏（官方 SettingsItem + RevertToDefaultButton）：条目左侧 20 px 的槽，等于缺省淡到 0，禁用淡到 0.2。
// 缓动只经 `applyEasing`（storyboard/easing.ts）。序号照 framework 的 `Easing` 枚举（Easing.cs，None = 0，行号减 11）。
// 时长与常数照官方，行号写在各函数上方。
//
// 过渡都从「动画开始那一刻的值」起算（参数 fromX、from、fromProgress）：官方 MoveToX、RotateTo、ScaleTo、FadeTo、FadeColour
// 都从属性当前值走到目标；framework 在新变换激活时读取当前值作起点（TargetGroupingTransformTracker.cs:153-157）。
// 中途改向时，调用方传入改向那一刻的值。同一属性上的变换怎么互相替换，见 rules.txt R36–R41。

import { applyEasing } from '../storyboard/easing.ts'
import { findConflict, slotEquals, type Conflict, type Slot } from './keybinds.ts'
import type { SettingDefinition } from './schema.ts'
import { setSetting } from './store.ts'

export type RevertStyle = 'settings' | 'player'

/** `Easing` 枚举序号：OutQuint = 13（Easing.cs:24）、OutExpo = 19（:30）、OutElasticQuarter = 27（:38）。 */
const EASE_OUT_QUINT = 13
const EASE_OUT_EXPO = 19
const EASE_OUT_ELASTIC_QUARTER = 27

/** 设置页按钮：WIDTH = 28（SettingsRevertToDefaultButton.cs:18），显示时 X 到 WIDTH − 10（:84）。 */
const SETTINGS_SHOWN_X = 28 - 10
const SETTINGS_SHOW_MS = 200 // :84
const SETTINGS_HIDE_MS = 120 // :89
const SETTINGS_HOVER_MS = 300 // :94-95（进入与离开都是 300）

/** 右栏按钮：fade_duration = 200（RevertToDefaultButton.cs:110），图标用 fade_duration * 2 = 400（:134-135）。 */
const PLAYER_FADE_MS = 200 // :129、:131、:137
const PLAYER_ICON_MS = 400 // :134-135
const PLAYER_DISABLED_OPACITY = 0.2 // :131

/** 右栏悬停（RevertToDefaultButton.cs:141-159）。进入：图标 RotateTo(-40, 500)（:145）、颜色 300 ms（:147-148）、
 *  按钮 ScaleTo(1.2, 300)（:149）。离开：图标 RotateTo(0, 100)（:153）、颜色 100 ms（:155-156）、按钮 ScaleTo(1, 100)（:157）。 */
const PLAYER_HOVER_ROTATION = -40 // :145
const PLAYER_HOVER_ROTATION_MS = 500 // :145
const PLAYER_HOVER_SCALE = 1.2 // :149
const PLAYER_HOVER_SCALE_MS = 300 // :149
const PLAYER_HOVER_IN_MS = 300 // :147-148
const PLAYER_HOVER_OUT_MS = 100 // :153、:155、:157

/** 一段过渡：从 from 到 to，时长 durationMs，缓动序号 easing；elapsedMs 超出两端时钳住。
 *  时长为 0 的瞬时设置（官方的 FadeIn()、RotateTo(150) 这类）直接到 to。 */
function tween(from: number, to: number, elapsedMs: number, durationMs: number, easing: number): number {
  const t = durationMs <= 0 ? 1 : Math.min(1, Math.max(0, elapsedMs / durationMs))
  return from + (to - from) * applyEasing(easing, t)
}

/** 等于缺省。数值带精度时用官方 BindableNumber.IsDefault（BindableNumber.cs:191-195）：
 *  |value − default| <= precision / 2（闭区间，Precision.cs:86）。不带精度的数值、布尔、枚举、字符串：严格相等。
 *  精度由调用方传入，本文件不写死任何精度（票面裁定 5）。 */
export function isAtDefault<T>(value: T, defaultValue: T, precision?: number): boolean {
  if (typeof value === 'number' && typeof defaultValue === 'number' && precision !== undefined) {
    return Math.abs(value - defaultValue) <= precision / 2
  }
  return value === defaultValue
}

/** 设置定义里的值等于缺省？精度读 `def.precision`（schema 里声明一处，票面裁定 5）。 */
export function atDefaultOf<T>(value: T, def: SettingDefinition<T>): boolean {
  return isAtDefault(value, def.default, def.precision)
}

/** 恢复一个设置：缺省值写回存储（订阅者照常收到通知），并把缺省值交给调用方（设置页拿它改本地镜像）。官方 `Bindable.SetDefault()`。 */
export function revertSetting<T>(def: SettingDefinition<T>): T {
  setSetting(def, def.default)
  return def.default
}

export interface RevertButtonState {
  /** 目标是否显示。settings：不等于缺省且没禁用（SettingsItemV2.cs:92）；player：不等于缺省（RevertToDefaultButton.cs:124 isDisplayed）。 */
  readonly shown: boolean
  /** 目标不透明度。settings：显示为 1、隐藏为 0；player：等于缺省 0、禁用 0.2、其余 1（:128-137）。 */
  readonly opacity: number
  /** 能不能点。player：显示且没禁用（官方 Enabled = !Disabled，:123；等于缺省时 alpha 为 0，IsPresent 为假，见下）。
   *  settings：与显示一致。官方在隐藏动画的 120 ms 内仍可点，但那时值已经是缺省，点了是空操作（SetDefault 不改值）。 */
  readonly clickable: boolean
}

/** 显示状态（票面裁定 1）。settings 对应 SettingsItemV2.cs:92 与 :121-125；player 对应 RevertToDefaultButton.cs:120-131 与 :82-83。
 *  player 的 alpha 为 0 时收不到位置输入：framework 的 IsPresent = Alpha > 0.0001（Drawable.cs:1336、:1342），
 *  位置输入只传给 IsPresent 为真的 drawable（Drawable.cs:2450；MouseButtonEventManager.cs:156）。 */
export function revertButtonState(style: RevertStyle, atDefault: boolean, disabled: boolean): RevertButtonState {
  if (style === 'settings') {
    const shown = !atDefault && !disabled
    return { shown, opacity: shown ? 1 : 0, clickable: shown }
  }
  const shown = !atDefault
  return {
    shown,
    opacity: !shown ? 0 : disabled ? PLAYER_DISABLED_OPACITY : 1,
    clickable: shown && !disabled,
  }
}

export type SettingsRevertTarget = 'shown' | 'hidden'

/** 设置页按钮的位移与不透明度（SettingsRevertToDefaultButton.cs:82-90）。fromX 是这段动画开始那一刻的 X：
 *  官方 MoveToX 从属性当前值走到目标，中途改向时取当时的值（TargetGroupingTransformTracker.cs:153-157）。静止时：显示前 X = 0，隐藏前 X = 18。
 *  显示：X 到 18，200 ms OutElasticQuarter（:84）；FadeIn() 瞬时，不透明度恒为 1。
 *  FadeIn() 加入时会删掉排在它后面的 Alpha 变换，所以未执行的隐藏淡出被取消（TargetGroupingTransformTracker.cs:242-253，R36）。
 *  隐藏：X 到 0，120 ms OutExpo（:89）；动画走完后 FadeOut() 瞬时，120 ms 之前不透明度仍为 1，与起点无关。 */
export function settingsRevertFrame(target: SettingsRevertTarget, elapsedMs: number, fromX: number): { x: number; opacity: number } {
  if (target === 'shown') {
    return { x: tween(fromX, SETTINGS_SHOWN_X, elapsedMs, SETTINGS_SHOW_MS, EASE_OUT_ELASTIC_QUARTER), opacity: 1 }
  }
  return {
    x: tween(fromX, 0, elapsedMs, SETTINGS_HIDE_MS, EASE_OUT_EXPO),
    opacity: elapsedMs >= SETTINGS_HIDE_MS ? 0 : 1,
  }
}

/** 右栏的淡入淡出：从 fromAlpha 到 toAlpha，200 ms OutQuint（RevertToDefaultButton.cs:129、:131、:137）。
 *  toAlpha 取 revertButtonState('player', …).opacity。 */
export function playerRevertAlpha(fromAlpha: number, toAlpha: number, elapsedMs: number): number {
  return tween(fromAlpha, toAlpha, elapsedMs, PLAYER_FADE_MS, EASE_OUT_QUINT)
}

/** 右栏图标的脉冲（RevertToDefaultButton.cs:134-135）：进入「显示且启用」那一刻，RotateTo(150) 与 ScaleTo(0.7) 瞬时，
 *  再 400 ms OutQuint 回到 0° 与 1。elapsedMs 自那一刻起算；由调用方决定何时开始计时。
 *
 *  调用顺序（段 B 组件，同一次 updateState）：先调 playerHoverTransform，后调本函数。官方就是这个顺序：
 *  :126 先 updateHover（可能排 icon.RotateTo(−40, 500)），:134 后排脉冲 icon.RotateTo(150).RotateTo(0, 400)。
 *  framework 的规则（rules.txt R36–R41）：激活时，同属性上先前的变换在新变换的起点被截断（TargetGroupingTransformTracker.cs:133-137，
 *  u.Apply(新变换的 StartTime)）；tCanRewind 为假时被截断的移除（:114、:139-146；RemoveCompletedTransforms 默认 true，Transformable.cs:86）。
 *  新变换的起点读取激活时的当前值（:153-157）。加入时 EndTime <= now 就立即 updateTransforms（Transformable.cs:414-415），瞬时步骤同帧生效（:159-163）。
 *  链式调用不用 Then()：两步同起点（TransformSequence.cs:130-133 的 Append 用 currentTime；:374-376 的 Then 才推进它）。
 *  结论（同一帧排入，悬停先排、脉冲后排）：脉冲赢。悬停的 RotateTo(−40) 起点就是 now，被截断时 Apply(now) 仍在起点，所以 −40 从不显示；
 *  瞬时的 RotateTo(150) 把 rotation 设为 150，随后 RotateTo(0, 400) 在激活时读到 150，走到 0。
 *  脉冲结束后 icon 停在 0，直到下一次 updateHover 才重排悬停旋转（OnHover :97-99、OnHoverLost :103-106，或 updateState 的 :126）。
 *  颠倒（脉冲先排、悬停后排）则悬停赢：悬停激活时截断脉冲的回位步骤，rotation 从 150 走到 −40（推断，同一规则，未运行验证）。
 *  scale 不冲突：悬停缩放在按钮本身（:149 this.ScaleTo），脉冲缩放在 icon（:135），两者是不同的 Transformable。
 *  注意：脉冲本函数不接受起点（rotation 从 150 瞬时跳起，官方 RotateTo(150) 也是瞬时，与 icon 之前的值无关）。 */
export function playerRevertIcon(elapsedMs: number): { rotation: number; scale: number } {
  return {
    rotation: tween(150, 0, elapsedMs, PLAYER_ICON_MS, EASE_OUT_QUINT),
    scale: tween(0.7, 1, elapsedMs, PLAYER_ICON_MS, EASE_OUT_QUINT),
  }
}

export interface PlayerHoverTransform {
  readonly rotation: number
  readonly scale: number
}

/** 右栏悬停的旋转（图标）与按钮缩放，从 from 起算（这段变换开始那一刻的值；中途改向时取当时的值）。
 *  悬停且启用：rotation → −40（500 ms）、scale → 1.2（300 ms）；否则 rotation → 0（100 ms）、scale → 1（100 ms）。OutQuint（:145-157）。
 *  悬停只在没禁用时生效（:143，IsHovered && Enabled），所以禁用时即使 hovered 也走离开分支。
 *  调用顺序见 playerRevertIcon：同一次 updateState 里先调本函数，后调 playerRevertIcon。 */
export function playerHoverTransform(from: PlayerHoverTransform, hovered: boolean, disabled: boolean, elapsedMs: number): PlayerHoverTransform {
  if (hovered && !disabled) {
    return {
      rotation: tween(from.rotation, PLAYER_HOVER_ROTATION, elapsedMs, PLAYER_HOVER_ROTATION_MS, EASE_OUT_QUINT),
      scale: tween(from.scale, PLAYER_HOVER_SCALE, elapsedMs, PLAYER_HOVER_SCALE_MS, EASE_OUT_QUINT),
    }
  }
  return {
    rotation: tween(from.rotation, 0, elapsedMs, PLAYER_HOVER_OUT_MS, EASE_OUT_QUINT),
    scale: tween(from.scale, 1, elapsedMs, PLAYER_HOVER_OUT_MS, EASE_OUT_QUINT),
  }
}

/** 悬停换色的进度 p ∈ [0, 1]：1 = 悬停色，0 = 静止色。调用方在两色之间按 p 插值。p 从 fromProgress 起算（中途改向时取当时的 p）。
 *  settings：进入与离开都 300 ms（SettingsRevertToDefaultButton.cs:94-95）。
 *  player：只在没禁用时悬停才生效（RevertToDefaultButton.cs:143，IsHovered && Enabled）；进入 300 ms（:147-148），离开 100 ms（:155-156）。 */
export function hoverColourProgress(style: RevertStyle, hovered: boolean, disabled: boolean, fromProgress: number, elapsedMs: number): number {
  if (style === 'settings') return tween(fromProgress, hovered ? 1 : 0, elapsedMs, SETTINGS_HOVER_MS, EASE_OUT_QUINT)
  const entering = hovered && !disabled
  return tween(fromProgress, entering ? 1 : 0, elapsedMs, entering ? PLAYER_HOVER_IN_MS : PLAYER_HOVER_OUT_MS, EASE_OUT_QUINT)
}

/** 一行改键的两组槽位：当前生效的与默认的（段 D 用）。 */
export interface KeyRow {
  readonly resolved: readonly Slot[]
  readonly defaults: readonly Slot[]
}

/** 一行的槽位是否都等于缺省。官方 KeyBindingRow.cs:593-596：KeyBindings 与 Defaults 做 SequenceEqual，有序比较。
 *  单个槽位的相等用 keybinds.ts 的 slotEquals（chord 内键序无关，同 KeyCombination 构造时排序，FW KeyCombination.cs:57、:196）。 */
export function slotsAtDefault(resolved: readonly Slot[], defaults: readonly Slot[]): boolean {
  return resolved.length === defaults.length && resolved.every((slot, i) => slotEquals(slot, defaults[i]))
}

export interface RowRestorePlan {
  /** 这个动作恢复之后的槽位（没冲突的槽位已回到缺省，有冲突的槽位保持原样）。 */
  readonly slots: Slot[]
  /** 第一个与别的动作冲突的槽位：调用方弹冲突对话框，用户选「应用新绑定」时再写它。没有冲突为 null。 */
  readonly conflict: { readonly slotIndex: number; readonly newSlot: Slot; readonly conflict: Conflict } | null
}

/** 单行「恢复默认」怎么落（官方 KeyBindingRow.RestoreDefaults，KeyBindingRow.cs:264-277）：逐个槽位按缺省写回，
 *  每个槽位走与手动改键同一条冲突检查（tryPersistKeyBinding，:561-580；缺省为空的槽位不查，:563-565）。
 *  `restoringDefaults`（:552-555）：与同一动作自己其它槽位的重复忽略——调换了顺序的情形，其它槽位随后也会被恢复。
 *  多个槽位同时冲突时只交出第一个：对话框一次只开一个，该行仍不等于缺省，按钮仍在，解决后可再点。 */
export function planRowRestore(bindings: ReadonlyMap<string, readonly Slot[]>, action: string, defaults: readonly Slot[]): RowRestorePlan {
  const others = new Map([...bindings].filter(([id]) => id !== action))
  const slots = [...(bindings.get(action) ?? [])]
  let conflict: RowRestorePlan['conflict'] = null
  defaults.forEach((target, slotIndex) => {
    const found = target ? findConflict(others, target, action, slotIndex) : null
    if (found) conflict ??= { slotIndex, newSlot: target, conflict: found }
    else slots[slotIndex] = target
  })
  return { slots, conflict }
}

/** 分类「全部恢复」可不可点。官方 KeyBindingsSubsection.cs:84：Enabled = !All(r => r.IsDefault)，即有一行不等于缺省才可点。
 *  空分类：All 对空集为真，所以不可点。 */
export function categoryResetEnabled(rows: readonly KeyRow[]): boolean {
  return !rows.every((row) => slotsAtDefault(row.resolved, row.defaults))
}

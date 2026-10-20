// 32 号票：改键数据模型。纯函数 + 纯数据，不碰 DOM/IndexedDB（持久化桥接在 `persistence.ts`）。
//
// 覆盖 draft `10-settings-i18n.md` §2.2–2.4，默认绑定表逐条核对官方源码（只读 `git show`，
// `$OW_REF_ROOT/osu` @ `pinned-b11b274d`，不是抄 draft 的转述）：
//   - `osu.Game.Rulesets.Osu/OsuRuleset.cs`            GetDefaultKeyBindings
//   - `osu.Game.Rulesets.Taiko/TaikoRuleset.cs`        GetDefaultKeyBindings
//   - `osu.Game.Rulesets.Catch/CatchRuleset.cs`        GetDefaultKeyBindings
//   - `osu.Game.Rulesets.Mania/VariantMappingGenerator.cs` + `SingleStageVariantGenerator.cs`
//     （逐算法搬运，不是硬编码 1K–10K 查表——算法本身就是官方源码，10K 向键盘中央扩张的分支
//     `leftKeys=[A,S,D,F,V]` / `rightKeys=[N,J,K,L,;]` 也原样保留）
//   - `osu.Game/Input/Bindings/GlobalActionContainer.cs` 的 6 个非编辑器分类（globalKeyBindings /
//     overlayKeyBindings / inGameKeyBindings / replayKeyBindings / songSelectKeyBindings /
//     audioControlKeyBindings）——`Editor`/`EditorTestPlay` 两类整体不搬（编辑器 out of scope，
//     见 CLAUDE.md「地图 Out of scope 段」，draft §5 缺口已记录这条待收尾）。
//   - `osu.Game/Input/RealmKeyBindingStore.cs` 的 `insertDefaults`（"多退少补"裁剪，保留最早写入
//     的几条）与 `banned_keys`（滚轮四方向仅游玩动作禁用）。
//   - `osu.Game/Overlays/Settings/Sections/Input/KeyBindingRow.cs` 的 `AllowMainMouseButtons`
//     （游玩动作允许绑主鼠标键；全局快捷键默认不允许，但 `ExtraMouseButton1/2`——侧键——不算
//     "主鼠标键"，`Back`/`SkipCutscene` 因此仍能绑侧键，不需要逐动作例外）。
//
// **全局快捷键的取舍**：官方 `GlobalActionCategory` 有 8 类，本仓只搬 6 类（去掉 `Editor`/
// `EditorTestPlay`）；即便在保留的 6 类里，也裁掉了本项目根本不存在对应功能的动作——
// `ToggleChat`/`ToggleSocial`/`ToggleProfile`/`ToggleBeatmapListing`（无聊天/好友/个人资料/
// 谱面浏览大厅——CLAUDE.md「无后端、无账号、无联机」）、`ToggleSkinEditor`（无皮肤编辑器）、
// `ToggleChatFocus`（无聊天框）。保留集合内的动作"全部可重绑"，满足票面验收条 2；
// 裁掉的动作本来就没有对应功能，不存在"应该能重绑却不能"的缺口。

import type { TaikoAction } from '../modes/taiko/TaikoRuleset.ts'
import type { CatchAction } from '../modes/catch/CatchRuleset.ts'

// ---------------------------------------------------------------------------------------------
// 物理输入
// ---------------------------------------------------------------------------------------------

/** 归一化后的物理键标识，全小写。字母/数字直接用字符本身；特殊键用官方 `InputKey` 枚举成员的
 *  语义等价名（不是抄枚举成员名字符串，是"这个物理键是什么"这件事本身，值来自键盘/鼠标事实
 *  ——CLAUDE.md 版权判据：物理按键名不是 `ppy.osu.Game.Resources` 资源名，可用）。 */
export type PhysicalKey = string

/** 一个槽位内部的组合键（chord）——必须同时按住的一组物理键，槽位间才是 OR 关系。
 *  与"槽位间 OR"是两个不同的数据结构，不能用同一套"多个物理键"概念混着实现
 *  （draft §2.2 证伪镜头指出的坑：Ctrl+F4 是 chord，不是"Ctrl 或 F4 任一个都触发"）。 */
export interface KeyChord {
  readonly keys: readonly PhysicalKey[]
}

export function chord(...keys: PhysicalKey[]): KeyChord {
  return { keys }
}

/** 一个槽位：要么是一个组合键，要么是空（官方 `InputKey.None`）。 */
export type Slot = KeyChord | null

function chordEquals(a: KeyChord, b: KeyChord): boolean {
  if (a.keys.length !== b.keys.length) return false
  const sortedA = [...a.keys].sort()
  const sortedB = [...b.keys].sort()
  return sortedA.every((k, i) => k === sortedB[i])
}

function slotEquals(a: Slot, b: Slot): boolean {
  if (a === null || b === null) return a === b
  return chordEquals(a, b)
}

/** 只有主鼠标键（左右键）才算"主鼠标键"——侧键（Back/Forward）不算，`allowsMainMouseButtons`
 *  为 false 的作用域下侧键依然可绑。出处：`KeyBindingRow.cs` `AllowMainMouseButtons`。 */
const MAIN_MOUSE_BUTTONS: ReadonlySet<PhysicalKey> = new Set(['mouseleft', 'mouseright'])

/** 官方 `banned_keys`：滚轮四方向仅在游玩动作（ruleset 作用域）里禁止绑定，全局快捷键不受限。
 *  出处：`RealmKeyBindingStore.cs` `banned_keys` + `CheckValidForGameplay`。 */
const WHEEL_KEYS: ReadonlySet<PhysicalKey> = new Set(['wheelup', 'wheeldown', 'wheelleft', 'wheelright'])

// ---------------------------------------------------------------------------------------------
// 作用域
// ---------------------------------------------------------------------------------------------

export type RulesetName = 'osu' | 'taiko' | 'catch' | 'mania'

/** 游玩动作作用域：`(ruleset, variant)`。`variant` 只有 mania 有意义——单舞台是列数 1–10；
 *  双舞台复用官方 `ManiaRuleset.cs` `enum PlayfieldType` 的编号本身（`Single = 0`、`Dual = 1000`，
 *  `git show pinned-b11b274d:osu.Game.Rulesets.Mania/ManiaRuleset.cs` 只读核对），
 *  `variant = 1000 + 2×每舞台列数`（`maniaDualStageVariant`），与单舞台的 1–10 天然不相交，
 *  不需要额外一个"是不是双舞台"的 boolean 字段——25c 号票补上（此前只有单舞台，见
 *  `maniaDualStageDefaults`/`isManiaDualStageVariant` 头注释，25b 号票遗留的双舞台键位曾经
 *  硬编码在 `modes/mania/input.ts`、不走这条可重绑通路，是这张票修的缺口之一）；
 *  osu!/taiko/catch 固定 `variant = 1`（官方用 `variant = 0` 表示"唯一变体"，这里用 1 只是避免与
 *  "未设置"的 0 值混淆，语义相同）。出处：draft §2.2「`RealmKeyBinding.RulesetName`/`Variant`
 *  两个持久化维度」。 */
export interface RulesetScope {
  readonly ruleset: RulesetName
  readonly variant: number
}

export type GlobalCategory = 'general' | 'overlays' | 'inGame' | 'replay' | 'songSelect' | 'audioControl'

export interface GlobalScope {
  readonly category: GlobalCategory
}

export type Scope = { readonly kind: 'ruleset'; readonly scope: RulesetScope } | { readonly kind: 'global'; readonly scope: GlobalScope }

export function rulesetScopeId(scope: RulesetScope): string {
  return `ruleset:${scope.ruleset}:${scope.variant}`
}

export function globalScopeId(scope: GlobalScope): string {
  return `global:${scope.category}`
}

export function scopeId(s: Scope): string {
  return s.kind === 'ruleset' ? rulesetScopeId(s.scope) : globalScopeId(s.scope)
}

// ---------------------------------------------------------------------------------------------
// 动作 id（osu!/mania 是本模块新铸的规范名；taiko/catch 复用各自 Ruleset 已有的字面量联合类型，
// 不重新发明——两个模块的类型已经是「消费方」的真值来源，这里只读 import）
// ---------------------------------------------------------------------------------------------

export type OsuAction = 'leftButton' | 'rightButton' | 'smoke'
/** mania 动作 id 按列号铸造，与 `ManiaInputEvent.column`（`ManiaRuleset.ts`）同一整数空间，
 *  相差只是"字符串 vs 数字"这层包装，方便复用同一套 `(scope, action, slot)` 存储结构。 */
export type ManiaAction = `key${number}`

export type RulesetActionId = OsuAction | TaikoAction | CatchAction | ManiaAction

interface RulesetDefaultAction {
  readonly action: RulesetActionId
  readonly slots: readonly Slot[]
}

// --- osu! ---（`OsuRuleset.cs.GetDefaultKeyBindings`：Z/MouseLeft→LeftButton, X/MouseRight→RightButton, C→Smoke）
const OSU_DEFAULTS: readonly RulesetDefaultAction[] = [
  { action: 'leftButton', slots: [chord('z'), chord('mouseleft')] },
  { action: 'rightButton', slots: [chord('x'), chord('mouseright')] },
  { action: 'smoke', slots: [chord('c')] },
]

// --- taiko ---（`TaikoRuleset.cs.GetDefaultKeyBindings`）
const TAIKO_DEFAULTS: readonly RulesetDefaultAction[] = [
  { action: 'rimLeft', slots: [chord('d'), chord('mouseright')] },
  { action: 'centreLeft', slots: [chord('f'), chord('mouseleft')] },
  { action: 'centreRight', slots: [chord('j'), null] },
  { action: 'rimRight', slots: [chord('k'), null] },
]

// --- catch ---（`CatchRuleset.cs.GetDefaultKeyBindings`）
const CATCH_DEFAULTS: readonly RulesetDefaultAction[] = [
  { action: 'moveLeft', slots: [chord('z'), chord('arrowleft')] },
  { action: 'moveRight', slots: [chord('x'), chord('arrowright')] },
  { action: 'dash', slots: [chord('shift'), chord('mouseleft')] },
]

// --- mania --- 算法搬自 `VariantMappingGenerator.GenerateKeyBindingsFor` + `SingleStageVariantGenerator`
// / `DualStageVariantGenerator`（单舞台 1K–10K + 双舞台，25c 号票补上双舞台——25b 号票只做了单舞台，
// 双舞台键位曾经硬编码在 `modes/mania/input.ts` 里、不走这条可重绑通路，见该文件最终报告缺口）。
const MANIA_LEFT_KEYS: readonly PhysicalKey[] = ['a', 's', 'd', 'f']
const MANIA_RIGHT_KEYS: readonly PhysicalKey[] = ['j', 'k', 'l', 'semicolon']
// 10K 特殊：向键盘中央扩张而不是向两侧扩张（`SingleStageVariantGenerator` 构造函数的 `variant == 10` 分支）。
const MANIA_LEFT_KEYS_10K: readonly PhysicalKey[] = ['a', 's', 'd', 'f', 'v']
const MANIA_RIGHT_KEYS_10K: readonly PhysicalKey[] = ['n', 'j', 'k', 'l', 'semicolon']
const MANIA_SPECIAL_KEY: PhysicalKey = 'space'

/** 逐字复刻 `VariantMappingGenerator.GenerateKeyBindingsFor(columns)` 的算法（不是查表）：
 *  左手从 `leftKeys` 末尾往前取 `columns/2`（整数除法）个，中间奇数列插一个特殊键，
 *  右手从 `rightKeys` 开头往后取 `columns/2` 个；每个动作固定两槽（主键 + 官方 `InputKey.None`
 *  空槽），槽序与官方"先 None 紧跟在主键后"一致。`actionStart`：动作号的起始偏移——双舞台舞台 1
 *  的动作号从舞台 0 的列数开始（官方 `ActionStart = (ManiaAction)singleStageVariant`，
 *  `DualStageVariantGenerator.GenerateMappings()`），单舞台恒为 0。 */
function generateVariantKeyBindings(
  columns: number,
  leftKeys: readonly PhysicalKey[],
  rightKeys: readonly PhysicalKey[],
  specialKey: PhysicalKey,
  actionStart: number,
): RulesetDefaultAction[] {
  const half = Math.floor(columns / 2)
  const out: RulesetDefaultAction[] = []
  let index = actionStart

  for (let i = leftKeys.length - half; i < leftKeys.length; i++) {
    out.push({ action: `key${index}`, slots: [chord(leftKeys[i]), null] })
    index++
  }
  if (columns % 2 === 1) {
    out.push({ action: `key${index}`, slots: [chord(specialKey), null] })
    index++
  }
  for (let i = 0; i < half; i++) {
    out.push({ action: `key${index}`, slots: [chord(rightKeys[i]), null] })
    index++
  }
  return out
}

export function maniaSingleStageDefaults(columns: number): readonly RulesetDefaultAction[] {
  const leftKeys = columns === 10 ? MANIA_LEFT_KEYS_10K : MANIA_LEFT_KEYS
  const rightKeys = columns === 10 ? MANIA_RIGHT_KEYS_10K : MANIA_RIGHT_KEYS
  return generateVariantKeyBindings(columns, leftKeys, rightKeys, MANIA_SPECIAL_KEY, 0)
}

// --- mania 双舞台 ---（`DualStageVariantGenerator.cs`，`git show
// pinned-b11b274d:osu.Game.Rulesets.Mania/DualStageVariantGenerator.cs` 只读核对，逐字抄常量；
// `PlayfieldType.Dual = 1000` 见 `RulesetScope` 头注释出处）。
const MANIA_DUAL_STAGE0_LEFT: readonly PhysicalKey[] = ['q', 'w', 'e', 'r']
const MANIA_DUAL_STAGE0_RIGHT: readonly PhysicalKey[] = ['i', 'o', 'p', 'bracketleft']
const MANIA_DUAL_STAGE1_LEFT: readonly PhysicalKey[] = ['s', 'd', 'f', 'g']
const MANIA_DUAL_STAGE1_RIGHT: readonly PhysicalKey[] = ['j', 'k', 'l', 'semicolon']
// 10K 特殊（每舞台列数=10 时，`DualStageVariantGenerator` 构造函数的 `singleStageVariant == 10`
// 分支）：本仓 `perStageColumns` 目前到不了 10（CS 上限 18 ⇒ 每舞台最多 9 列，见
// `modes/mania/input.ts` 头注释），但为了这份表本身对齐官方全部 10 个双舞台变体
// （`ManiaRuleset.AvailableVariants`：`for (i=2; i<=MAX_STAGE_KEYS*2=20; i+=2) yield Dual+i`
// ⇒ `getDualStageKeyCount` 取值 1..10，共 10 个，不是 20 个——`i` 的上界 20 是 variant 编码的
// 步进量，不是变体个数，只读核对时曾经把两者搞混，已改正）、不留"因为暂时
// 用不到就不搬"的缺口，仍然逐字搬运；`generateVariantKeyBindings` 对偶数列数本来就不会用到
// `specialKey`（下面的 `MANIA_DUAL_STAGE0_SPECIAL`/`1_SPECIAL` 在 10K 分支恒不生效），
// 与 `Q/W/E/R/V` 左手数组里已经包含 `V` 不冲突。
const MANIA_DUAL_STAGE0_LEFT_10K: readonly PhysicalKey[] = ['q', 'w', 'e', 'r', 'v']
const MANIA_DUAL_STAGE0_RIGHT_10K: readonly PhysicalKey[] = ['m', 'i', 'o', 'p', 'bracketleft']
const MANIA_DUAL_STAGE1_LEFT_10K: readonly PhysicalKey[] = ['s', 'd', 'f', 'g', 'b']
const MANIA_DUAL_STAGE1_RIGHT_10K: readonly PhysicalKey[] = ['n', 'j', 'k', 'l', 'semicolon']
// 官方 `SpecialKey` 与 10K 与否无关，两个生成器各自恒定：舞台 0 用 V、舞台 1 用 B。
const MANIA_DUAL_STAGE0_SPECIAL: PhysicalKey = 'v'
const MANIA_DUAL_STAGE1_SPECIAL: PhysicalKey = 'b'

/** `PlayfieldType.Dual = 1000`（`ManiaRuleset.cs` `enum PlayfieldType`）——双舞台 `variant` 编码，
 *  是官方 `getDualStageKeyCount(variant) = (variant - 1000) / 2` 的逆运算，不是本仓自创的编号。 */
export const MANIA_DUAL_STAGE_VARIANT_BASE = 1000

export function maniaDualStageVariant(perStageColumns: number): number {
  return MANIA_DUAL_STAGE_VARIANT_BASE + perStageColumns * 2
}

function isManiaDualStageVariant(variant: number): boolean {
  return variant >= MANIA_DUAL_STAGE_VARIANT_BASE
}

function maniaDualStagePerStageColumns(variant: number): number {
  return (variant - MANIA_DUAL_STAGE_VARIANT_BASE) / 2
}

/** `DualStageVariantGenerator.GenerateMappings()`：两个舞台各跑一遍 `VariantMappingGenerator`，
 *  舞台 1（第二个舞台）的动作号从 `perStageColumns` 开始，与舞台 0 的全局列号连续衔接。 */
export function maniaDualStageDefaults(perStageColumns: number): readonly RulesetDefaultAction[] {
  const is10K = perStageColumns === 10
  const stage0 = generateVariantKeyBindings(
    perStageColumns,
    is10K ? MANIA_DUAL_STAGE0_LEFT_10K : MANIA_DUAL_STAGE0_LEFT,
    is10K ? MANIA_DUAL_STAGE0_RIGHT_10K : MANIA_DUAL_STAGE0_RIGHT,
    MANIA_DUAL_STAGE0_SPECIAL,
    0,
  )
  const stage1 = generateVariantKeyBindings(
    perStageColumns,
    is10K ? MANIA_DUAL_STAGE1_LEFT_10K : MANIA_DUAL_STAGE1_LEFT,
    is10K ? MANIA_DUAL_STAGE1_RIGHT_10K : MANIA_DUAL_STAGE1_RIGHT,
    MANIA_DUAL_STAGE1_SPECIAL,
    perStageColumns,
  )
  return [...stage0, ...stage1]
}

export function rulesetDefaults(scope: RulesetScope): readonly RulesetDefaultAction[] {
  switch (scope.ruleset) {
    case 'osu':
      return OSU_DEFAULTS
    case 'taiko':
      return TAIKO_DEFAULTS
    case 'catch':
      return CATCH_DEFAULTS
    case 'mania':
      return isManiaDualStageVariant(scope.variant) ? maniaDualStageDefaults(maniaDualStagePerStageColumns(scope.variant)) : maniaSingleStageDefaults(scope.variant)
  }
}

// ---------------------------------------------------------------------------------------------
// 全局快捷键默认表 —— 逐条核对 `GlobalActionContainer.cs`（见文件头注释的取舍范围）
// ---------------------------------------------------------------------------------------------

export type GlobalActionId = string

interface GlobalDefaultAction {
  readonly action: GlobalActionId
  readonly category: GlobalCategory
  readonly slots: readonly Slot[]
}

const GLOBAL_DEFAULTS: readonly GlobalDefaultAction[] = [
  // general（源 globalKeyBindings，裁掉 ToggleSkinEditor——无皮肤编辑器）
  { action: 'selectPrevious', category: 'general', slots: [chord('arrowup')] },
  { action: 'selectNext', category: 'general', slots: [chord('arrowdown')] },
  { action: 'select', category: 'general', slots: [chord('space'), chord('enter'), chord('numpadenter')] },
  { action: 'back', category: 'general', slots: [chord('escape'), chord('mouseback')] },
  { action: 'home', category: 'general', slots: [chord('alt', 'home')] },
  { action: 'toggleToolbar', category: 'general', slots: [chord('control', 't')] },
  { action: 'resetKeyBindings', category: 'general', slots: [chord('control', 'alt', 'r')] },
  { action: 'randomSkin', category: 'general', slots: [chord('control', 'shift', 'r')] },
  { action: 'previousSkin', category: 'general', slots: [chord('control', 'shift', 'e')] },
  { action: 'nextSkin', category: 'general', slots: [chord('control', 'shift', 't')] },
  { action: 'toggleGameplayMouseButtons', category: 'general', slots: [chord('f10')] },
  { action: 'takeScreenshot', category: 'general', slots: [chord('f12')] },
  { action: 'toggleFpsDisplay', category: 'general', slots: [null] },

  // overlays（源 overlayKeyBindings，裁掉 ToggleChat/ToggleSocial/ToggleBeatmapListing/ToggleProfile——无对应功能）
  { action: 'toggleNowPlaying', category: 'overlays', slots: [chord('f6')] },
  { action: 'toggleSettings', category: 'overlays', slots: [chord('control', 'o')] },
  { action: 'toggleNotifications', category: 'overlays', slots: [chord('control', 'n')] },

  // inGame（源 inGameKeyBindings，裁掉 ToggleChatFocus——无聊天框）
  { action: 'skipCutscene', category: 'inGame', slots: [chord('space'), chord('mouseforward')] },
  { action: 'quickRetry', category: 'inGame', slots: [chord('backquote'), chord('control', 'r')] },
  { action: 'quickExit', category: 'inGame', slots: [chord('control', 'backquote')] },
  { action: 'decreaseScrollSpeed', category: 'inGame', slots: [chord('f3')] },
  { action: 'increaseScrollSpeed', category: 'inGame', slots: [chord('f4')] },
  { action: 'toggleInGameInterface', category: 'inGame', slots: [chord('shift', 'tab')] },
  { action: 'toggleInGameLeaderboard', category: 'inGame', slots: [chord('tab')] },
  { action: 'pauseGameplay', category: 'inGame', slots: [chord('mousemiddle')] },
  { action: 'holdForHud', category: 'inGame', slots: [chord('control')] },
  { action: 'saveReplay', category: 'inGame', slots: [chord('f1')] },
  { action: 'exportReplay', category: 'inGame', slots: [chord('f2')] },
  { action: 'increaseOffset', category: 'inGame', slots: [chord('equal')] },
  { action: 'decreaseOffset', category: 'inGame', slots: [chord('minus')] },

  // replay（源 replayKeyBindings，全保留）
  { action: 'togglePauseReplay', category: 'replay', slots: [chord('space'), chord('mousemiddle')] },
  { action: 'fastForwardReplay', category: 'replay', slots: [chord('shift')] },
  { action: 'seekReplayBackward', category: 'replay', slots: [chord('arrowleft')] },
  { action: 'seekReplayForward', category: 'replay', slots: [chord('arrowright')] },
  { action: 'stepReplayBackward', category: 'replay', slots: [chord('comma')] },
  { action: 'stepReplayForward', category: 'replay', slots: [chord('period')] },
  { action: 'toggleReplaySettings', category: 'replay', slots: [chord('control', 'h')] },

  // songSelect（源 songSelectKeyBindings，全保留）
  { action: 'activatePreviousSet', category: 'songSelect', slots: [chord('arrowleft')] },
  { action: 'activateNextSet', category: 'songSelect', slots: [chord('arrowright')] },
  { action: 'expandPreviousGroup', category: 'songSelect', slots: [chord('shift', 'arrowleft')] },
  { action: 'expandNextGroup', category: 'songSelect', slots: [chord('shift', 'arrowright')] },
  { action: 'toggleCurrentGroup', category: 'songSelect', slots: [chord('shift', 'enter')] },
  { action: 'toggleModSelection', category: 'songSelect', slots: [chord('f1')] },
  { action: 'selectNextRandom', category: 'songSelect', slots: [chord('f2')] },
  { action: 'selectPreviousRandom', category: 'songSelect', slots: [chord('shift', 'f2')] },
  { action: 'toggleBeatmapOptions', category: 'songSelect', slots: [chord('f3')] },
  { action: 'deselectAllMods', category: 'songSelect', slots: [chord('backspace')] },
  { action: 'increaseModSpeed', category: 'songSelect', slots: [chord('control', 'arrowup')] },
  { action: 'decreaseModSpeed', category: 'songSelect', slots: [chord('control', 'arrowdown')] },
  { action: 'absoluteScrollSongList', category: 'songSelect', slots: [null] },

  // audioControl（源 audioControlKeyBindings，全保留）
  { action: 'increaseVolume', category: 'audioControl', slots: [chord('alt', 'arrowup')] },
  { action: 'decreaseVolume', category: 'audioControl', slots: [chord('alt', 'arrowdown')] },
  { action: 'previousVolumeMeter', category: 'audioControl', slots: [chord('alt', 'arrowleft')] },
  { action: 'nextVolumeMeter', category: 'audioControl', slots: [chord('alt', 'arrowright')] },
  { action: 'toggleMute', category: 'audioControl', slots: [chord('control', 'f4')] },
  { action: 'musicPrev', category: 'audioControl', slots: [chord('mediatrackprevious'), chord('f1')] },
  { action: 'musicNext', category: 'audioControl', slots: [chord('mediatracknext'), chord('f5')] },
  { action: 'musicPlay', category: 'audioControl', slots: [chord('mediaplaypause'), chord('f3')] },
]

export const GLOBAL_CATEGORIES: readonly GlobalCategory[] = ['general', 'overlays', 'inGame', 'replay', 'songSelect', 'audioControl']

export function globalDefaults(category: GlobalCategory): readonly GlobalDefaultAction[] {
  return GLOBAL_DEFAULTS.filter((d) => d.category === category)
}

export function allGlobalDefaults(): readonly GlobalDefaultAction[] {
  return GLOBAL_DEFAULTS
}

// ---------------------------------------------------------------------------------------------
// 差量存储（schema.ts 的 `rulesetKeyBindingOverrides` / `globalShortcutOverrides` 的值类型）
// ---------------------------------------------------------------------------------------------

/** 键是 `${rulesetScopeId(scope)}::${action}`；值是这个动作完整的槽位数组（一旦某个动作被改过
 *  任何一个槽位，就把它整条差量记下来，不做逐槽位稀疏存储——简单且足够，因为"恢复默认"本身就是
 *  删掉整条差量）。 */
export type RulesetKeyBindingOverrides = Record<string, readonly Slot[]>
export type GlobalShortcutOverrides = Record<string, readonly Slot[]>

export function rulesetOverrideKey(scope: RulesetScope, action: RulesetActionId): string {
  return `${rulesetScopeId(scope)}::${action}`
}

export function globalOverrideKey(category: GlobalCategory, action: GlobalActionId): string {
  return `${globalScopeId({ category })}::${action}`
}

/**
 * 官方 `insertDefaults` 的"多退少补"语义（`RealmKeyBindingStore.cs`）：存量槽位数与默认槽位数
 * 不一致时，少了从默认表补齐末尾、多了从末尾裁掉——两种情况都保留"最早写入的那部分"。
 * `undefined`（这个动作完全没有差量记录）直接返回默认值的拷贝。
 */
export function reconcileSlots(stored: readonly Slot[] | undefined, defaultSlots: readonly Slot[]): Slot[] {
  if (!stored) return [...defaultSlots]
  if (stored.length === defaultSlots.length) return [...stored]
  if (stored.length < defaultSlots.length) return [...stored, ...defaultSlots.slice(stored.length)]
  return stored.slice(0, defaultSlots.length)
}

/** 解出某个游玩作用域内，当前生效的 `action -> 槽位数组` 全表（默认表 + 差量，经 reconcile）。 */
export function resolveRulesetBindings(scope: RulesetScope, overrides: RulesetKeyBindingOverrides): Map<RulesetActionId, Slot[]> {
  const out = new Map<RulesetActionId, Slot[]>()
  for (const { action, slots } of rulesetDefaults(scope)) {
    const stored = overrides[rulesetOverrideKey(scope, action)]
    out.set(action, reconcileSlots(stored, slots))
  }
  return out
}

export function resolveGlobalBindings(category: GlobalCategory, overrides: GlobalShortcutOverrides): Map<GlobalActionId, Slot[]> {
  const out = new Map<GlobalActionId, Slot[]>()
  for (const { action, slots } of globalDefaults(category)) {
    const stored = overrides[globalOverrideKey(category, action)]
    out.set(action, reconcileSlots(stored, slots))
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// 校验：能不能把某个 chord 绑到某个作用域
// ---------------------------------------------------------------------------------------------

export interface BindValidation {
  readonly ok: boolean
  readonly reason?: 'wheel-banned' | 'main-mouse-banned'
}

/**
 * 出处：`RealmKeyBindingStore.CheckValidForGameplay`（滚轮四方向仅 ruleset 作用域禁用）+
 * `KeyBindingRow.AllowMainMouseButtons`（游玩动作允许主鼠标键；全局快捷键默认不允许，
 * 但侧键 `mouseback`/`mouseforward` 不算"主鼠标键"，不受此限）。
 */
export function validateBinding(scopeKind: 'ruleset' | 'global', c: KeyChord): BindValidation {
  if (scopeKind === 'ruleset' && c.keys.some((k) => WHEEL_KEYS.has(k))) return { ok: false, reason: 'wheel-banned' }
  if (scopeKind === 'global' && c.keys.some((k) => MAIN_MOUSE_BUTTONS.has(k))) return { ok: false, reason: 'main-mouse-banned' }
  return { ok: true }
}

// ---------------------------------------------------------------------------------------------
// 冲突检测 —— 仅限同一作用域内（draft §2.4：`GetAllSectionBindings` 的作用域边界）
// ---------------------------------------------------------------------------------------------

export interface Conflict {
  readonly action: RulesetActionId | GlobalActionId
  readonly slotIndex: number
}

/** 在 `bindings`（同一作用域内 `action -> 槽位数组`）里找出与 `newChord` 冲突的既有绑定，
 *  排除 `(excludeAction, excludeSlotIndex)` 自己这一格。没有冲突返回 `null`。 */
export function findConflict(
  bindings: ReadonlyMap<string, readonly Slot[]>,
  newChord: KeyChord,
  excludeAction: string,
  excludeSlotIndex: number,
): Conflict | null {
  for (const [action, slots] of bindings) {
    for (let i = 0; i < slots.length; i++) {
      if (action === excludeAction && i === excludeSlotIndex) continue
      const slot = slots[i]
      if (slot && chordEquals(slot, newChord)) return { action, slotIndex: i }
    }
  }
  return null
}

// ---------------------------------------------------------------------------------------------
// 物理输入 → 动作解析（判定/游玩输入管线实际消费的函数；回放规避回归测试见 keybinds.test.mts）
// ---------------------------------------------------------------------------------------------

/**
 * `triggerKey` 是这一帧新按下（或新释放）的物理键；`pressedKeys` 是当前所有仍按住的物理键集合
 * （含 `triggerKey` 自己）。一个槽位命中当且仅当：槽位的所有 chord 成员都在 `pressedKeys` 里，
 * 且 `triggerKey` 本身是这个 chord 的成员之一（否则"按住 Ctrl 不放，此时随便按别的键"不应该
 * 重复触发 `Ctrl+F4` 这个动作）。返回值是命中的动作 id 列表（可能因多个动作共享同一物理键而不止
 * 一个——不同作用域天然不冲突，见 `findConflict` 的作用域边界）。
 */
export function matchActions(bindings: ReadonlyMap<string, readonly Slot[]>, pressedKeys: ReadonlySet<PhysicalKey>, triggerKey: PhysicalKey): string[] {
  const hits: string[] = []
  for (const [action, slots] of bindings) {
    for (const slot of slots) {
      if (!slot) continue
      if (!slot.keys.includes(triggerKey)) continue
      if (slot.keys.every((k) => pressedKeys.has(k))) {
        hits.push(action)
        break // 同一个动作命中一次就够，不重复推入
      }
    }
  }
  return hits
}

// ---------------------------------------------------------------------------------------------
// 全局快捷键的槽位匹配：修饰键精确相等（`KeyCombinationMatchingMode.Modifiers`）
// ---------------------------------------------------------------------------------------------

/** 三个修饰键的物理键名（不分左右，同 `inputEvents.ts` 的 `CODE_TO_PHYSICAL`）。 */
export const MODIFIER_KEYS: readonly PhysicalKey[] = ['control', 'alt', 'shift']

/** 一组物理键里的修饰键，按固定顺序拼成串，用来比「完全一致」。 */
export function modifiersOf(keys: Iterable<PhysicalKey>): string {
  const present = new Set(keys)
  return MODIFIER_KEYS.filter((k) => present.has(k)).join('+')
}

/**
 * 全局快捷键（`GlobalActionContainer`）的槽位匹配，全仓只此一份：选歌页（`songSelectKeys.ts` 的 `slotMatches`）与游玩里的跳过前奏（`Gameplay.svelte`）共用。
 *
 * 官方 `GlobalActionContainer` 的匹配模式是 `KeyCombinationMatchingMode.Modifiers`（`osu.Game/Input/Bindings/GlobalActionContainer.cs:22`，`pinned-b11b274d`；
 * 框架 `KeyCombination.cs:144-152`）：修饰键必须**完全一致**——多按一个修饰键就不命中（Shift+Space 不命中绑在 Space 上的动作），
 * 少按一个也不命中；其余非修饰键按住不碍事。命中当且仅当：
 *   1. 槽位非空且含触发键（`matchActions` 同条规则：按住 Ctrl 不放时随便按别的键不应重复触发 Ctrl+F4）；
 *   2. 槽位的所有成员都按着；
 *   3. 槽位里的修饰键集合 = 按住的修饰键集合；
 *   4. 触发键本身是修饰键时，只认「全部成员都是修饰键」的槽位（官方 `KeyBindingContainer.cs:239-247`，`pinned-framework-2026.629.0`）。
 *
 * **不带文字键过滤**：选歌页要把「只含一个会产生文字的键」的槽位丢掉（搜索框常驻焦点，那样的键到不了轮播，`songSelectKeys.ts` 的 `isTextProducingSlot`），
 * 游玩里没有文字框，Space 就是跳过键。文字键过滤是选歌页自己的事，留在 `slotMatches` 里。
 */
export function slotMatchesExactModifiers(slot: Slot, pressedKeys: ReadonlySet<PhysicalKey>, triggerKey: PhysicalKey): boolean {
  if (slot === null) return false
  if (!slot.keys.includes(triggerKey)) return false
  if (!slot.keys.every((k) => pressedKeys.has(k))) return false
  if (modifiersOf(slot.keys) !== modifiersOf(pressedKeys)) return false
  if (MODIFIER_KEYS.includes(triggerKey) && !slot.keys.every((k) => MODIFIER_KEYS.includes(k))) return false
  return true
}

export { chordEquals, slotEquals }

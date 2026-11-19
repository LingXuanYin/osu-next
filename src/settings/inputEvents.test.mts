import test from 'node:test'
import assert from 'node:assert/strict'
import { physicalKeyFromKeyboardEvent, physicalKeyFromMouseButton, physicalKeyFromWheelEvent, buttonIndexToButtonsBit } from './inputEvents.ts'
import { rulesetDefaults, allGlobalDefaults, maniaDualStageVariant, type RulesetScope, type PhysicalKey, type Slot } from './keybinds.ts'

test('physicalKeyFromKeyboardEvent：字母/数字/功能键', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'KeyZ' }), 'z')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'KeyA' }), 'a')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Digit5' }), '5')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'F1' }), 'f1')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'F12' }), 'f12')
})

test('physicalKeyFromKeyboardEvent：特殊键与命名映射', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Semicolon' }), 'semicolon')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Backquote' }), 'backquote')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'NumpadEnter' }), 'numpadenter')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Space' }), 'space')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ArrowLeft' }), 'arrowleft')
  // Home 是 Alt+Home（回主菜单）要用的；End 是官方键位表可绑定的键（InputKey.End）。
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'Home' }), 'home')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'End' }), 'end')
})

test('physicalKeyFromKeyboardEvent：左右修饰键归一到同一个不分侧的物理键', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ControlLeft' }), 'control')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ControlRight' }), 'control')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'AltLeft' }), 'alt')
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'ShiftRight' }), 'shift')
})

test('physicalKeyFromKeyboardEvent：识别不了的 code 返回 null', () => {
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'NumpadDecimal' }), null)
  assert.equal(physicalKeyFromKeyboardEvent({ code: 'IntlBackslash' }), null)
})

test('physicalKeyFromMouseButton：0-4 五个按钮', () => {
  assert.equal(physicalKeyFromMouseButton(0), 'mouseleft')
  assert.equal(physicalKeyFromMouseButton(1), 'mousemiddle')
  assert.equal(physicalKeyFromMouseButton(2), 'mouseright')
  assert.equal(physicalKeyFromMouseButton(3), 'mouseback')
  assert.equal(physicalKeyFromMouseButton(4), 'mouseforward')
  assert.equal(physicalKeyFromMouseButton(5), null)
})

// ---------------------------------------------------------------------------------------------
// 25c 号票复核（advisor 2026-09-13）：`button` 索引（§3.1.1.2）→ `buttons` 位掩码（§3.1.1.3）的
// 逆映射刻意交叉（索引 1=中键对应位 4，索引 2=右键对应位 2），逐项列出完整对照表，不只测
// "能用"的那一个索引——这条兜底是 `onPointerDown` 唯一的历史合成事件兼容手段（见 `inputEvents.ts`
// 头注释），一次"看起来等价的清理"把 1/2 换位就会让四个不属于本票所有权的既有 e2e 文件静默失效。
// ---------------------------------------------------------------------------------------------
test('buttonIndexToButtonsBit：索引→位掩码的完整交叉对照表', () => {
  assert.equal(buttonIndexToButtonsBit(0), 1, 'primary(左键)索引 0 → 位 1')
  assert.equal(buttonIndexToButtonsBit(1), 4, 'auxiliary(中键)索引 1 → 位 4——不是位 2')
  assert.equal(buttonIndexToButtonsBit(2), 2, 'secondary(右键)索引 2 → 位 2——不是位 4')
  assert.equal(buttonIndexToButtonsBit(3), 8, 'X1(后退)索引 3 → 位 8')
  assert.equal(buttonIndexToButtonsBit(4), 16, 'X2(前进)索引 4 → 位 16')
  assert.equal(buttonIndexToButtonsBit(5), 0, '识别不了的索引兜底返回 0（无按键）')
})

// ---------------------------------------------------------------------------------------------
// 25c 号票验收条件 6：键位可达性结构测试——遍历**所有**默认键位表（四个模式、mania 单/双舞台全部
// 变体、全局快捷键）里出现的每一个物理键，断言它要么是鼠标/滚轮键，要么能从某个真实的
// `KeyboardEvent.code` 换算出来。`KEYBOARD_CODE_UNIVERSE` 是 W3C UI Events KeyboardEvent Code
// Values（`https://www.w3.org/TR/uievents-code/`，2026-09-13 用 WebFetch 抓取核对，按章节分组：
// §3.1.1 Writing System Keys / §3.1.2 Functional Keys / §3.2 Control Pad / §3.3 Arrow Pad /
// §3.5 Function Section（F1–F12/Escape 等，本仓 `letterDigitOrFunctionKey` 正则同样只认两位数
// 以内的功能键序号）/ §3.4 Numpad Section / §3.6 Media Keys）里列出的全部标准 code 字符串——
// 不是"猜哪些键会缺"，是把整个标准键盘的 code 空间都喂一遍，让测试自己发现哪个物理键换算不出来。
// ---------------------------------------------------------------------------------------------
const KEYBOARD_CODE_UNIVERSE: readonly string[] = [
  // §3.1.1 Writing System Keys
  'Backquote', 'Backslash', 'BracketLeft', 'BracketRight', 'Comma',
  'Digit0', 'Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9',
  'Equal', 'IntlBackslash', 'IntlRo', 'IntlYen',
  'KeyA', 'KeyB', 'KeyC', 'KeyD', 'KeyE', 'KeyF', 'KeyG', 'KeyH', 'KeyI', 'KeyJ', 'KeyK', 'KeyL', 'KeyM',
  'KeyN', 'KeyO', 'KeyP', 'KeyQ', 'KeyR', 'KeyS', 'KeyT', 'KeyU', 'KeyV', 'KeyW', 'KeyX', 'KeyY', 'KeyZ',
  'Minus', 'Period', 'Quote', 'Semicolon', 'Slash',
  // §3.1.2 Functional Keys
  'AltLeft', 'AltRight', 'Backspace', 'CapsLock', 'ContextMenu', 'ControlLeft', 'ControlRight',
  'Enter', 'MetaLeft', 'MetaRight', 'ShiftLeft', 'ShiftRight', 'Space', 'Tab',
  // §3.2 Control Pad Section
  'Delete', 'End', 'Help', 'Home', 'Insert', 'PageDown', 'PageUp',
  // §3.3 Arrow Pad Section
  'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp',
  // §3.5 Function Section
  'Escape', 'F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12',
  'PrintScreen', 'ScrollLock', 'Pause',
  // §3.4 Numpad Section
  'NumLock', 'Numpad0', 'Numpad1', 'Numpad2', 'Numpad3', 'Numpad4', 'Numpad5', 'Numpad6', 'Numpad7',
  'Numpad8', 'Numpad9', 'NumpadAdd', 'NumpadComma', 'NumpadDecimal', 'NumpadDivide', 'NumpadEnter',
  'NumpadEqual', 'NumpadMultiply', 'NumpadSubtract',
  // §3.6 Media Keys
  'BrowserBack', 'BrowserFavorites', 'BrowserForward', 'BrowserHome', 'BrowserRefresh', 'BrowserSearch',
  'BrowserStop', 'Eject', 'LaunchApp1', 'LaunchApp2', 'LaunchMail', 'MediaPlayPause', 'MediaSelect',
  'MediaStop', 'MediaTrackNext', 'MediaTrackPrevious', 'Power', 'Sleep', 'AudioVolumeDown',
  'AudioVolumeMute', 'AudioVolumeUp', 'WakeUp',
]

const MOUSE_OR_WHEEL_KEYS: ReadonlySet<PhysicalKey> = new Set([
  'mouseleft', 'mouseright', 'mousemiddle', 'mouseback', 'mouseforward',
  'wheelup', 'wheeldown', 'wheelleft', 'wheelright',
])

function reachableFromKeyboard(): ReadonlySet<PhysicalKey> {
  const out = new Set<PhysicalKey>()
  for (const code of KEYBOARD_CODE_UNIVERSE) {
    const key = physicalKeyFromKeyboardEvent({ code })
    if (key !== null) out.add(key)
  }
  return out
}

/** 收集一份默认键位表（`RulesetDefaultAction[]`/`GlobalDefaultAction[]`，两者形状里 `slots` 同构）
 *  里出现的全部物理键。 */
function collectKeysFromSlots(defaults: readonly { slots: readonly Slot[] }[]): PhysicalKey[] {
  const out: PhysicalKey[] = []
  for (const { slots } of defaults) {
    for (const slot of slots) {
      if (slot === null) continue
      out.push(...slot.keys)
    }
  }
  return out
}

/** 全部默认键位表：四个模式（osu!/taiko/catch 固定 variant=1）、mania 单舞台 1–10 列、
 *  mania 双舞台每舞台 1–10 列（`ManiaRuleset.AvailableVariants` 的完整范围，`git show
 *  pinned-b11b274d:osu.Game.Rulesets.Mania/ManiaRuleset.cs` 核对：`MAX_STAGE_KEYS=10`，
 *  双舞台变体数是 10 个不是 20 个——20 是 variant 编码的步进上界，见 `keybinds.ts` 头注释同一处
 *  纠正），加全局快捷键。 */
function collectAllDefaultKeys(): { label: string; keys: PhysicalKey[] }[] {
  const out: { label: string; keys: PhysicalKey[] }[] = []
  for (const ruleset of ['osu', 'taiko', 'catch'] as const) {
    const scope: RulesetScope = { ruleset, variant: 1 }
    out.push({ label: `ruleset:${ruleset}`, keys: collectKeysFromSlots(rulesetDefaults(scope)) })
  }
  for (let columns = 1; columns <= 10; columns++) {
    const scope: RulesetScope = { ruleset: 'mania', variant: columns }
    out.push({ label: `mania 单舞台 ${columns}K`, keys: collectKeysFromSlots(rulesetDefaults(scope)) })
  }
  for (let perStage = 1; perStage <= 10; perStage++) {
    const scope: RulesetScope = { ruleset: 'mania', variant: maniaDualStageVariant(perStage) }
    out.push({ label: `mania 双舞台每舞台 ${perStage}K`, keys: collectKeysFromSlots(rulesetDefaults(scope)) })
  }
  out.push({ label: '全局快捷键', keys: collectKeysFromSlots(allGlobalDefaults()) })
  return out
}

test('键位可达性：全部默认键位表里的每一个物理键，要么是鼠标/滚轮键，要么能从某个 KeyboardEvent.code 换算出来', () => {
  const reachable = reachableFromKeyboard()
  const missing = new Map<PhysicalKey, Set<string>>()
  for (const { label, keys } of collectAllDefaultKeys()) {
    for (const key of keys) {
      if (MOUSE_OR_WHEEL_KEYS.has(key)) continue
      if (reachable.has(key)) continue
      if (!missing.has(key)) missing.set(key, new Set())
      missing.get(key)!.add(label)
    }
  }
  assert.deepEqual(
    [...missing.entries()].map(([key, labels]) => ({ key, from: [...labels].sort() })),
    [],
    '有物理键在标准键盘 code 空间里换算不出来——在键盘上永远按不到',
  )
})

test('键位可达性：临时去掉 BracketLeft 的登记会让上面那条测试变红（25c 号票补齐前的真实缺口）', () => {
  // 不 import 内部的 `CODE_TO_PHYSICAL`（未导出）——直接核对"去掉 BracketLeft 这一个 code"之后，
  // mania 双舞台 16K/17K/18K（每舞台 8/8.5/9 列，右手第 4 个键是 BracketLeft）三处会重新出现缺口，
  // 与本票报告里"补齐前列出的缺失键"一致。
  const universeWithoutBracketLeft = KEYBOARD_CODE_UNIVERSE.filter((code) => code !== 'BracketLeft')
  const reachable = new Set<PhysicalKey>()
  for (const code of universeWithoutBracketLeft) {
    const key = physicalKeyFromKeyboardEvent({ code })
    if (key !== null) reachable.add(key)
  }
  const missing = new Map<PhysicalKey, Set<string>>()
  for (const { label, keys } of collectAllDefaultKeys()) {
    for (const key of keys) {
      if (MOUSE_OR_WHEEL_KEYS.has(key)) continue
      if (reachable.has(key)) continue
      if (!missing.has(key)) missing.set(key, new Set())
      missing.get(key)!.add(label)
    }
  }
  assert.deepEqual(
    [...missing.keys()],
    ['bracketleft'],
    'BracketLeft 是 25c 号票补齐前唯一登记缺失的物理键——本条测试反过来验证"补齐前它确实是红的"',
  )
})

test('physicalKeyFromWheelEvent：竖直优先，四方向', () => {
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: -10 }), 'wheelup')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: 10 }), 'wheeldown')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: -10, deltaY: 0 }), 'wheelleft')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 10, deltaY: 0 }), 'wheelright')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: -5, deltaY: 3 }), 'wheeldown', '对角滚动竖直分量优先')
  assert.equal(physicalKeyFromWheelEvent({ deltaX: 0, deltaY: 0 }), null)
})

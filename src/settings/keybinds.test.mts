// `keybinds.ts` 的机制正确性测试。该文件此前（32 号票上一轮中途中断时）已经写好但没有任何测试
// 覆盖——本文件补上纯函数层：默认表逐条核对官方源码（见文件头注释的出处清单，本文件里的期望值
// 摘自那份已核实的清单，不是重新去参照树跑一遍）、mania 1K–10K 算法、"多退少补"裁剪、
// 冲突检测的作用域边界、绑定校验（滚轮/主鼠标键限制）、`matchActions` 的 chord 语义
// （槽位内"必须同时按住" vs 槽位间"任一个都行"，证伪镜头点名的那个坑）。

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  chord,
  chordEquals,
  slotEquals,
  rulesetDefaults,
  maniaSingleStageDefaults,
  globalDefaults,
  allGlobalDefaults,
  reconcileSlots,
  resolveRulesetBindings,
  resolveGlobalBindings,
  rulesetOverrideKey,
  globalOverrideKey,
  validateBinding,
  findConflict,
  matchActions,
  GLOBAL_CATEGORIES,
  type RulesetScope,
  type Slot,
} from './keybinds.ts'

// ---------------------------------------------------------------------------------------------
// 默认绑定表：osu!/taiko/catch（逐条核对官方源码，出处见 keybinds.ts 文件头注释）
// ---------------------------------------------------------------------------------------------

test('osu! 默认绑定：LeftButton=Z/鼠标左键，RightButton=X/鼠标右键；没有 Smoke（spec Out of Scope，Q35）', () => {
  const defaults = rulesetDefaults({ ruleset: 'osu', variant: 1 })
  const byAction = new Map(defaults.map((d) => [d.action, d.slots]))
  assert.deepEqual(byAction.get('leftButton'), [chord('z'), chord('mouseleft')])
  assert.deepEqual(byAction.get('rightButton'), [chord('x'), chord('mouseright')])
  assert.deepEqual([...byAction.keys()], ['leftButton', 'rightButton'], '只有这两个动作，没有 Smoke')
})

test('taiko 默认绑定：边/中各两槽，第二槽只有部分动作有值', () => {
  const defaults = rulesetDefaults({ ruleset: 'taiko', variant: 1 })
  const byAction = new Map(defaults.map((d) => [d.action, d.slots]))
  assert.deepEqual(byAction.get('rimLeft'), [chord('d'), chord('mouseright')])
  assert.deepEqual(byAction.get('centreLeft'), [chord('f'), chord('mouseleft')])
  assert.deepEqual(byAction.get('centreRight'), [chord('j'), null])
  assert.deepEqual(byAction.get('rimRight'), [chord('k'), null])
})

test('catch 默认绑定：MoveLeft=Z/←，MoveRight=X/→，Dash=Shift/鼠标左键', () => {
  const defaults = rulesetDefaults({ ruleset: 'catch', variant: 1 })
  const byAction = new Map(defaults.map((d) => [d.action, d.slots]))
  assert.deepEqual(byAction.get('moveLeft'), [chord('z'), chord('arrowleft')])
  assert.deepEqual(byAction.get('moveRight'), [chord('x'), chord('arrowright')])
  assert.deepEqual(byAction.get('dash'), [chord('shift'), chord('mouseleft')])
})

// ---------------------------------------------------------------------------------------------
// mania：1K–10K 全表核对（值摘自 draft `10-settings-i18n.md` §2.3，逐档已用官方算法源码核实）
// ---------------------------------------------------------------------------------------------

const MANIA_EXPECTED: Record<number, string[]> = {
  1: ['space'],
  2: ['f', 'j'],
  3: ['f', 'space', 'j'],
  4: ['d', 'f', 'j', 'k'],
  5: ['d', 'f', 'space', 'j', 'k'],
  6: ['s', 'd', 'f', 'j', 'k', 'l'],
  7: ['s', 'd', 'f', 'space', 'j', 'k', 'l'],
  8: ['a', 's', 'd', 'f', 'j', 'k', 'l', 'semicolon'],
  9: ['a', 's', 'd', 'f', 'space', 'j', 'k', 'l', 'semicolon'],
  10: ['a', 's', 'd', 'f', 'v', 'n', 'j', 'k', 'l', 'semicolon'],
}

for (const [columnsStr, expectedKeys] of Object.entries(MANIA_EXPECTED)) {
  const columns = Number(columnsStr)
  test(`mania ${columns}K：主键序列与官方算法逐档核对一致`, () => {
    const defaults = maniaSingleStageDefaults(columns)
    assert.equal(defaults.length, columns, `${columns}K 应该有 ${columns} 个动作`)
    const primaryKeys = defaults.map((d) => (d.slots[0] as { keys: string[] }).keys[0])
    assert.deepEqual(primaryKeys, expectedKeys)
    // 每个动作固定两槽：主键 + 空槽（`InputKey.None` 等价物）。
    for (const d of defaults) {
      assert.equal(d.slots.length, 2)
      assert.equal(d.slots[1], null)
    }
    // 动作 id 按 key0..key(columns-1) 连续铸造。
    assert.deepEqual(
      defaults.map((d) => d.action),
      Array.from({ length: columns }, (_, i) => `key${i}`),
    )
  })
}

test('mania 4K 与 7K 各自独立存储：两者的 rulesetScopeId 不同', () => {
  const scope4k: RulesetScope = { ruleset: 'mania', variant: 4 }
  const scope7k: RulesetScope = { ruleset: 'mania', variant: 7 }
  const bindings4k = resolveRulesetBindings(scope4k, {})
  const bindings7k = resolveRulesetBindings(scope7k, {})
  assert.equal(bindings4k.size, 4)
  assert.equal(bindings7k.size, 7)
  assert.notEqual(rulesetOverrideKey(scope4k, 'key0'), rulesetOverrideKey(scope7k, 'key0'))
})

// ---------------------------------------------------------------------------------------------
// 全局快捷键：分类与代表性默认值（全部 6 类合计的条目数，逐条核对已在票据交付前对照参照树完成）
// ---------------------------------------------------------------------------------------------

test('全局快捷键分类齐全，且每个默认动作都能在其声明分类下查到', () => {
  assert.deepEqual([...GLOBAL_CATEGORIES], ['general', 'overlays', 'inGame', 'replay', 'songSelect', 'audioControl'])
  const all = allGlobalDefaults()
  assert.ok(all.length > 40, '全局快捷键条目数应该是几十条量级，不是个位数')
  for (const category of GLOBAL_CATEGORIES) {
    const inCategory = globalDefaults(category)
    assert.ok(inCategory.length > 0, `分类 ${category} 不应该是空的`)
    for (const d of inCategory) assert.equal(d.category, category)
  }
})

test('全局快捷键代表值：holdForHud 是纯 Control 单键（无 chord 伙伴）', () => {
  const general = globalDefaults('inGame')
  const holdForHud = general.find((d) => d.action === 'holdForHud')
  assert.deepEqual(holdForHud?.slots, [chord('control')])
})

test('全局快捷键代表值：toggleMute 是 Ctrl+F4 组合键', () => {
  const audio = globalDefaults('audioControl')
  const toggleMute = audio.find((d) => d.action === 'toggleMute')
  assert.deepEqual(toggleMute?.slots, [chord('control', 'f4')])
})

// ---------------------------------------------------------------------------------------------
// "多退少补"裁剪（`reconcileSlots`）
// ---------------------------------------------------------------------------------------------

test('reconcileSlots：未存储时返回默认值的拷贝', () => {
  const defaults: Slot[] = [chord('z'), chord('mouseleft')]
  const result = reconcileSlots(undefined, defaults)
  assert.deepEqual(result, defaults)
  assert.notEqual(result, defaults, '应该是拷贝，不是同一个数组引用')
})

test('reconcileSlots：存量槽位数与默认相同时原样返回', () => {
  const stored: Slot[] = [chord('a'), null]
  const defaults: Slot[] = [chord('z'), chord('mouseleft')]
  assert.deepEqual(reconcileSlots(stored, defaults), stored)
})

test('reconcileSlots：存量少于默认——从默认表补齐末尾', () => {
  const stored: Slot[] = [chord('a')]
  const defaults: Slot[] = [chord('z'), chord('mouseleft'), chord('c')]
  assert.deepEqual(reconcileSlots(stored, defaults), [chord('a'), chord('mouseleft'), chord('c')])
})

test('reconcileSlots：存量多于默认——从末尾裁掉，保留最早写入的部分', () => {
  const stored: Slot[] = [chord('a'), chord('b'), chord('c')]
  const defaults: Slot[] = [chord('z'), chord('mouseleft')]
  assert.deepEqual(reconcileSlots(stored, defaults), [chord('a'), chord('b')])
})

// ---------------------------------------------------------------------------------------------
// 差量解析（resolveRulesetBindings / resolveGlobalBindings）
// ---------------------------------------------------------------------------------------------

test('resolveRulesetBindings：无差量时等于默认表', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const resolved = resolveRulesetBindings(scope, {})
  assert.deepEqual(resolved.get('leftButton'), [chord('z'), chord('mouseleft')])
})

test('resolveRulesetBindings：差量覆盖单个动作，其余动作仍是默认值', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const overrides = { [rulesetOverrideKey(scope, 'leftButton')]: [chord('q'), null] }
  const resolved = resolveRulesetBindings(scope, overrides)
  assert.deepEqual(resolved.get('leftButton'), [chord('q'), null])
  assert.deepEqual(resolved.get('rightButton'), [chord('x'), chord('mouseright')])
})

test('resolveGlobalBindings：差量覆盖单个快捷键', () => {
  const overrides = { [globalOverrideKey('audioControl', 'toggleMute')]: [chord('m')] }
  const resolved = resolveGlobalBindings('audioControl', overrides)
  assert.deepEqual(resolved.get('toggleMute'), [chord('m')])
  assert.deepEqual(resolved.get('increaseVolume'), [chord('alt', 'arrowup')])
})

// ---------------------------------------------------------------------------------------------
// 绑定校验（validateBinding）
// ---------------------------------------------------------------------------------------------

test('validateBinding：滚轮四方向仅在 ruleset 作用域被禁', () => {
  assert.equal(validateBinding('ruleset', chord('wheelup')).ok, false)
  assert.equal(validateBinding('ruleset', chord('wheeldown')).ok, false)
  assert.equal(validateBinding('global', chord('wheelup')).ok, true, '全局快捷键不受滚轮限制')
})

test('validateBinding：主鼠标键仅在 global 作用域被禁；侧键不受此限', () => {
  assert.equal(validateBinding('global', chord('mouseleft')).ok, false)
  assert.equal(validateBinding('global', chord('mouseright')).ok, false)
  assert.equal(validateBinding('global', chord('mouseback')).ok, true, '侧键不算主鼠标键')
  assert.equal(validateBinding('ruleset', chord('mouseleft')).ok, true, '游玩动作允许绑主鼠标键')
})

// ---------------------------------------------------------------------------------------------
// 冲突检测：作用域边界（findConflict 只在同一份 bindings 表内查，调用方负责传入正确作用域的表）
// ---------------------------------------------------------------------------------------------

test('findConflict：同一作用域内，新 chord 撞上已有绑定时报告冲突', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const bindings = resolveRulesetBindings(scope, {})
  const conflict = findConflict(bindings, chord('x'), 'leftButton', 0)
  assert.deepEqual(conflict, { action: 'rightButton', slotIndex: 0 })
})

test('findConflict：排除自己这一格，不会跟自己冲突', () => {
  const scope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const bindings = resolveRulesetBindings(scope, {})
  const conflict = findConflict(bindings, chord('z'), 'leftButton', 0)
  assert.equal(conflict, null)
})

test('findConflict：跨作用域（不同 ruleset/variant，或 ruleset 与 global）天然不冲突', () => {
  const osuScope: RulesetScope = { ruleset: 'osu', variant: 1 }
  const mania4kScope: RulesetScope = { ruleset: 'mania', variant: 4 }
  const osuBindings = resolveRulesetBindings(osuScope, {})
  const mania4kBindings = resolveRulesetBindings(mania4kScope, {})

  // Z 键在 osu! 里已经是 leftButton；在 mania 4K 默认表里完全没出现，也不需要去查——
  // 关键断言是"findConflict 只看传入的这一份表"，跨作用域调用方本来就该传两份不同的表。
  assert.notEqual(osuBindings, mania4kBindings)
  const conflictInOwnScope = findConflict(mania4kBindings, chord('z'), 'nonexistent', 0)
  assert.equal(conflictInOwnScope, null, 'mania 4K 默认表里没有绑 Z 键，同一份表内查不出冲突')
})

test('findConflict：mania 4K 与 7K 是两份独立的表，4K 改的键不会在 7K 的表里报冲突', () => {
  const scope4k: RulesetScope = { ruleset: 'mania', variant: 4 }
  const scope7k: RulesetScope = { ruleset: 'mania', variant: 7 }
  const overrides = { [rulesetOverrideKey(scope4k, 'key0')]: [chord('z'), null] }
  const bindings4k = resolveRulesetBindings(scope4k, overrides)
  const bindings7k = resolveRulesetBindings(scope7k, {})

  assert.deepEqual(bindings4k.get('key0'), [chord('z'), null])
  // 7K 的表完全没有被 4K 的差量影响到——查 7K 自己的表不会因为 4K 绑了 Z 就报冲突。
  const conflict = findConflict(bindings7k, chord('z'), 'key0', 0)
  assert.equal(conflict, null)
})

// ---------------------------------------------------------------------------------------------
// matchActions：chord 语义（槽位内 AND、槽位间 OR）——证伪镜头点名的坑
// ---------------------------------------------------------------------------------------------

test('matchActions：单键槽位，按下即触发', () => {
  const bindings = new Map<string, readonly Slot[]>([['leftButton', [chord('z')]]])
  const hits = matchActions(bindings, new Set(['z']), 'z')
  assert.deepEqual(hits, ['leftButton'])
})

test('matchActions：槽位间 OR——两个不同物理键触发同一个动作', () => {
  const bindings = new Map<string, readonly Slot[]>([['leftButton', [chord('z'), chord('mouseleft')]]])
  assert.deepEqual(matchActions(bindings, new Set(['z']), 'z'), ['leftButton'])
  assert.deepEqual(matchActions(bindings, new Set(['mouseleft']), 'mouseleft'), ['leftButton'])
})

test('matchActions：槽位内 chord 是 AND——必须同时按住整个组合，且触发键必须是这次新按下的那个', () => {
  const bindings = new Map<string, readonly Slot[]>([['toggleMute', [chord('control', 'f4')]]])

  // 只按住 Control，没有 F4：不触发（这正是证伪镜头指出的坑——不能把 chord 拆成"任一个都行"）。
  assert.deepEqual(matchActions(bindings, new Set(['control']), 'control'), [])

  // Control 已经按住不放，这次新按下的是 F4：触发。
  assert.deepEqual(matchActions(bindings, new Set(['control', 'f4']), 'f4'), ['toggleMute'])
})

test('matchActions：Control 已按住不放时，随便按别的键不应该重复触发 Ctrl+F4', () => {
  const bindings = new Map<string, readonly Slot[]>([['toggleMute', [chord('control', 'f4')]]])
  // 触发键是 'g'，不是这个 chord 的成员之一——即使 pressedKeys 里恰好也有 control，也不该命中。
  const hits = matchActions(bindings, new Set(['control', 'g']), 'g')
  assert.deepEqual(hits, [])
})

test('matchActions：空槽位（null）永远不参与匹配', () => {
  const bindings = new Map<string, readonly Slot[]>([['centreRight', [chord('j'), null]]])
  assert.deepEqual(matchActions(bindings, new Set(['j']), 'j'), ['centreRight'])
})

// ---------------------------------------------------------------------------------------------
// chordEquals / slotEquals：顺序无关但内容必须完全一致
// ---------------------------------------------------------------------------------------------

test('chordEquals：忽略按键顺序', () => {
  assert.equal(chordEquals(chord('control', 'f4'), chord('f4', 'control')), true)
  assert.equal(chordEquals(chord('control', 'f4'), chord('control', 'f5')), false)
})

test('slotEquals：null 与非 null 不相等；两个 null 相等', () => {
  assert.equal(slotEquals(null, null), true)
  assert.equal(slotEquals(null, chord('z')), false)
  assert.equal(slotEquals(chord('z'), null), false)
  assert.equal(slotEquals(chord('z'), chord('z')), true)
})

// ---------------------------------------------------------------------------------------------
// slotMatchesExactModifiers（16c S4b，裁定 F）：全局快捷键的精确修饰键匹配，选歌页与游玩里的跳过前奏共用
// 出处：官方 `GlobalActionContainer.cs:22`（`KeyCombinationMatchingMode.Modifiers`）、框架 `KeyCombination.cs:144-152`、`KeyBindingContainer.cs:239-247`。
// ---------------------------------------------------------------------------------------------

import { slotMatchesExactModifiers, modifiersOf, MODIFIER_KEYS } from './keybinds.ts'

test('slotMatchesExactModifiers：单按 Space 命中绑在 Space 上的槽位（skipCutscene 的默认槽）', () => {
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['space']), 'space'), true)
})

test('slotMatchesExactModifiers：Shift+Space 不命中绑在 Space 上的槽位（多一个修饰键，官方 Modifiers 模式）', () => {
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['shift', 'space']), 'space'), false)
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['control', 'space']), 'space'), false)
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['alt', 'space']), 'space'), false)
})

test('slotMatchesExactModifiers：只含一个文字键的槽位不被过滤（文字键过滤是选歌页 slotMatches 自己的事）', () => {
  // 游玩里没有文字框：Space、字母键、标点键都照常命中。
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['space']), 'space'), true)
  assert.equal(slotMatchesExactModifiers(chord('a'), new Set(['a']), 'a'), true)
  assert.equal(slotMatchesExactModifiers(chord('semicolon'), new Set(['semicolon']), 'semicolon'), true)
})

test('slotMatchesExactModifiers：空槽位（null）不命中', () => {
  assert.equal(slotMatchesExactModifiers(null, new Set(['space']), 'space'), false)
  assert.equal(slotMatchesExactModifiers(null, new Set<string>(), 'space'), false)
})

test('slotMatchesExactModifiers：修饰键必须完全一致——带修饰键的槽位少按、多按都不命中，恰好一致才命中', () => {
  const ctrlSpace = chord('control', 'space')
  assert.equal(slotMatchesExactModifiers(ctrlSpace, new Set(['control', 'space']), 'space'), true, '完全一致')
  assert.equal(slotMatchesExactModifiers(ctrlSpace, new Set(['space']), 'space'), false, '少按 Ctrl（槽位成员没按全）')
  assert.equal(slotMatchesExactModifiers(ctrlSpace, new Set(['control', 'shift', 'space']), 'space'), false, '多按 Shift')
})

test('slotMatchesExactModifiers：触发键必须是槽位成员；其它非修饰键按着不碍事', () => {
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['space', 'g']), 'g'), false, '触发键 g 不在槽位里，即使 Space 也按着')
  assert.equal(slotMatchesExactModifiers(chord('space'), new Set(['space', 'z']), 'space'), true, '非修饰键 z 按着不影响（官方只比较修饰键）')
})

test('slotMatchesExactModifiers：触发键本身是修饰键时，只认全部成员都是修饰键的槽位', () => {
  // 纯修饰键槽位：按下 Shift 命中 [shift]。
  assert.equal(slotMatchesExactModifiers(chord('shift'), new Set(['shift']), 'shift'), true)
  // 槽位含非修饰键：按下 Control 这一下（Control+F4 的 F4 还没按）不命中；先按 F4 再按 Control 同理，不能靠修饰键的按下触发。
  assert.equal(slotMatchesExactModifiers(chord('control', 'f4'), new Set(['control', 'f4']), 'control'), false)
  assert.equal(slotMatchesExactModifiers(chord('control', 'f4'), new Set(['control', 'f4']), 'f4'), true, '对照：触发键是 F4 时同一个槽位命中')
})

test('modifiersOf / MODIFIER_KEYS：只认 control、alt、shift，按固定顺序拼接，与输入顺序无关', () => {
  assert.deepEqual([...MODIFIER_KEYS], ['control', 'alt', 'shift'])
  assert.equal(modifiersOf(['shift', 'space', 'control']), 'control+shift')
  assert.equal(modifiersOf(new Set(['space'])), '')
})

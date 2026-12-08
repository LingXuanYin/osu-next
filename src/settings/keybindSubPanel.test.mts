// 32d 2a：改键子面板的纯模块单测（动效常数、子面板行的搜索）。期望值全部写成字面量，不 import 被测模块的常数来算期望。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTENT_SLIDE_MS,
  PANEL_FADE_MS,
  PANEL_TRANSITION_MS,
  PANEL_WIDTH,
  SECTIONS_FADE_IN_MS,
  SECTIONS_FADE_OUT_MS,
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_DIM_MS,
  SIDEBAR_EXPANDED_WIDTH,
  SIDEBAR_TRANSITION_MS,
  SIDEBAR_UNDIM_MS,
  keyBindingRowMatches,
  keyBindingRowTerms,
} from './keybindSubPanel.ts'

test('动效常数（官方 file:line 见模块头注释）：侧栏 70 / 170，过渡 500', () => {
  assert.equal(SIDEBAR_COLLAPSED_WIDTH, 70) // SettingsSidebar.cs:22
  assert.equal(SIDEBAR_EXPANDED_WIDTH, 170) // SettingsSidebar.cs:23
  assert.equal(SIDEBAR_TRANSITION_MS, 500) // ExpandingContainer.cs:17
})

test('动效常数：侧栏变暗 300 / 还原 300（SettingsOverlay.cs:113、:124）；分区淡出 300、淡入 500（:115、:126）', () => {
  assert.equal(SIDEBAR_DIM_MS, 300)
  assert.equal(SIDEBAR_UNDIM_MS, 300)
  assert.equal(SECTIONS_FADE_OUT_MS, 300)
  assert.equal(SECTIONS_FADE_IN_MS, 500)
})

test('动效常数：主内容左移 400、500（SettingsPanel.cs:44；SettingsOverlay.cs:116、:127）', () => {
  assert.equal(PANEL_WIDTH, 400)
  assert.equal(CONTENT_SLIDE_MS, 500)
})

test('动效常数：面板进出场 600、整体淡入淡出 300（SettingsPanel.cs:37、:177、:188、:201、:204）', () => {
  assert.equal(PANEL_TRANSITION_MS, 600)
  assert.equal(PANEL_FADE_MS, 300)
})

// 子面板的行：动作描述 + 键位可读文字（官方 KeyBindingRow.cs:76）。
const leftRow = { description: '向左', keyTexts: ['A', 'Left'] }

test('子面板搜索：空查询全部匹配', () => {
  assert.equal(keyBindingRowMatches('', leftRow), true)
  assert.equal(keyBindingRowMatches('   ', leftRow), true)
})

test('子面板搜索：键位的可读文字参与匹配（大小写不敏感）', () => {
  assert.equal(keyBindingRowMatches('left', leftRow), true)
  assert.equal(keyBindingRowMatches('LEFT', leftRow), true)
  assert.equal(keyBindingRowMatches('a', leftRow), true, '子串匹配：A 含 a')
  assert.equal(keyBindingRowMatches('right', leftRow), false)
})

test('子面板搜索：动作描述参与匹配（子串）', () => {
  assert.equal(keyBindingRowMatches('向左', leftRow), true)
  assert.equal(keyBindingRowMatches('向', leftRow), true)
  assert.equal(keyBindingRowMatches('向右', leftRow), false)
})

test('子面板搜索：多词要全部命中，描述与键位可以分别命中一个词（与主面板同一规则）', () => {
  assert.equal(keyBindingRowMatches('向左 a', leftRow), true, '「向左」命中描述、「a」命中键位')
  assert.equal(keyBindingRowMatches('left 向', leftRow), true)
  assert.equal(keyBindingRowMatches('向左 z', leftRow), false, '「z」两处都不含，整体不匹配')
})

// 一行的搜索词由「动作描述 + 每个非空槽位的可读文字」组成（官方 KeyBindingRow.cs:76：caption 在前，随后是每个绑定的可读文字）。
test('行的搜索词：描述在前，随后是每个非空槽位的可读文字；空槽位不进（字面量）', () => {
  const row = keyBindingRowTerms('左键', [{ keys: ['z'] }, null, { keys: ['control', 'x'] }])
  assert.deepEqual(row, { description: '左键', keyTexts: ['Z', 'Ctrl-X'] })
})

test('行的搜索词接上搜索：按键位文字找得到、按空槽位的占位文字找不到', () => {
  const row = keyBindingRowTerms('左键', [{ keys: ['z'] }, null])
  assert.equal(keyBindingRowMatches('z', row), true)
  assert.equal(keyBindingRowMatches('空', row), false, '「(空)」是显示用的占位，不是键位，不参与搜索')
})

// #10 A19（官方 0723b2e，ppy/osu PR 39230）：改键行里「取消」「清除」两个按钮的文字不进 FilterTerms，否则搜「clear mods」这类词时每一行都因为带着这两个按钮而命中。
// 本仓的行搜索词只有动作描述与键位文字（`keyBindingRowTerms`），按钮文字从来没进过；这条钉住它别被改回去。
test('行的搜索词不含取消 / 清除按钮的文字：搜 cancel、clear、取消、清除 一行都不命中', () => {
  const row = keyBindingRowTerms('左键', [{ keys: ['z'] }, { keys: ['x'] }])
  for (const query of ['cancel', 'clear', '取消', '清除', 'clear mods']) assert.equal(keyBindingRowMatches(query, row), false, query)
})

// 21b-2 号票：失败层「保存成绩」钮的状态逻辑与 F1（saveReplay）的键位判断。
// 官方出处（pinned-b11b274d）：`osu.Game/Screens/Play/SaveFailedScoreButton.cs`、`osu.Game/Screens/Ranking/ReplayDownloadButton.cs`。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chord, globalOverrideKey, type Slot } from '../settings/keybinds.ts'
import {
  initialSaveButtonState,
  resultsReplayHotkeyFires,
  saveButtonClickAction,
  saveButtonHotkeyAction,
  saveButtonView,
  saveReplayKeyHit,
  type SaveButtonState,
} from './saveReplay.ts'

test('初始状态：已入库是「已保存」（有无保存回调都一样），否则有回调是「未保存」，没有回调是「回放不可用」（SaveFailedScoreButton.cs:75-80）', () => {
  assert.equal(initialSaveButtonState({ canSave: true, alreadySaved: false }), 'unsaved')
  assert.equal(initialSaveButtonState({ canSave: true, alreadySaved: true }), 'saved')
  assert.equal(initialSaveButtonState({ canSave: false, alreadySaved: true }), 'saved')
  assert.equal(initialSaveButtonState({ canSave: false, alreadySaved: false }), 'unavailable')
})

test('按钮四态的文案与可用性：保存成绩 / 导入中（禁用）/ 观看回放 / 回放不可用（禁用）（SaveFailedScoreButton.cs:83-107）', () => {
  assert.deepEqual(saveButtonView('unsaved'), { label: '保存成绩', disabled: false })
  assert.deepEqual(saveButtonView('importing'), { label: '导入中', disabled: true })
  assert.deepEqual(saveButtonView('saved'), { label: '观看回放', disabled: false })
  assert.deepEqual(saveButtonView('unavailable'), { label: '回放不可用', disabled: true })
})

test('点击：未保存是保存，已保存是观看，导入中与不可用什么也不做（SaveFailedScoreButton.cs:48-68；禁用的按钮点不动）', () => {
  const expected: Record<SaveButtonState, 'save' | 'watch' | null> = { unsaved: 'save', importing: null, saved: 'watch', unavailable: null }
  for (const state of Object.keys(expected) as SaveButtonState[]) assert.equal(saveButtonClickAction(state), expected[state], state)
})

test('热键与点击同效，按键重复一律忽略（SaveFailedScoreButton.cs:117-125：`if (e.Repeat) return false`）', () => {
  assert.equal(saveButtonHotkeyAction('unsaved', false), 'save')
  assert.equal(saveButtonHotkeyAction('saved', false), 'watch')
  assert.equal(saveButtonHotkeyAction('importing', false), null)
  assert.equal(saveButtonHotkeyAction('unavailable', false), null)
  for (const state of ['unsaved', 'importing', 'saved', 'unavailable'] as const) assert.equal(saveButtonHotkeyAction(state, true), null, `${state} 按键重复`)
})

test('结算页上的 F1 等于点底栏「回放」钮：按钮可用才响应，按键重复忽略（ReplayDownloadButton.cs:114-123、:155-160）', () => {
  assert.equal(resultsReplayHotkeyFires(true, false), true)
  assert.equal(resultsReplayHotkeyFires(false, false), false)
  assert.equal(resultsReplayHotkeyFires(true, true), false)
})

test('saveReplay 键位：缺省是 F1；修饰键精确相等；改键之后新键生效、F1 不再响应', () => {
  assert.equal(saveReplayKeyHit('f1', new Set(['f1']), {}), true)
  assert.equal(saveReplayKeyHit('f2', new Set(['f2']), {}), false, 'F2 是 exportReplay，不在本票')
  assert.equal(saveReplayKeyHit('f1', new Set(['f1', 'shift']), {}), false, 'Shift+F1 不命中绑在 F1 上的槽位')
  const rebound: Record<string, readonly Slot[]> = { [globalOverrideKey('inGame', 'saveReplay')]: [chord('f9')] }
  assert.equal(saveReplayKeyHit('f9', new Set(['f9']), rebound), true)
  assert.equal(saveReplayKeyHit('f1', new Set(['f1']), rebound), false)
})

// 43j 第三阶段：Options 弹层的纯数据（谱面集显示名、数字键序号）。期望值独立写死，官方出处见被测模块头注释。
import test from 'node:test'
import assert from 'node:assert/strict'
import { optionsActionIndexForKey, setDisplayTitle } from './optionsPanelModel.ts'

const meta = (artist: string, title: string, creator: string) => ({ sets: [{ artist, title, creator }] })

test('setDisplayTitle：「艺术家 - 标题 (谱师)」，用罗马化字段', () => {
  assert.equal(setDisplayTitle(meta('ppy', '43j mods panel', '43j')), 'ppy - 43j mods panel (43j)')
})

test('setDisplayTitle：谱师为空 ⇒ 不带括号也不留尾随空格', () => {
  assert.equal(setDisplayTitle(meta('ppy', 'song', '')), 'ppy - song')
})

test('setDisplayTitle：艺术家 / 标题为空 ⇒ unknown artist / unknown title（官方 GetDisplayTitle）', () => {
  assert.equal(setDisplayTitle(meta('', 'song', 'me')), 'unknown artist - song (me)')
  assert.equal(setDisplayTitle(meta('a', '', 'me')), 'a - unknown title (me)')
  assert.equal(setDisplayTitle(meta('', '', '')), 'unknown artist - unknown title')
})

test('setDisplayTitle：取第一个难度的元数据（官方 BeatmapSetInfo.Metadata = Beatmaps.First().Metadata）；没有难度 ⇒ 全空', () => {
  assert.equal(
    setDisplayTitle({ sets: [{ artist: 'A1', title: 'T1', creator: 'C1' }, { artist: 'A2', title: 'T2', creator: 'C2' }] }),
    'A1 - T1 (C1)',
  )
  assert.equal(setDisplayTitle({ sets: [] }), 'unknown artist - unknown title')
})

const press = (code: string, extra: Partial<{ ctrlKey: boolean; repeat: boolean }> = {}) => optionsActionIndexForKey({ code, ctrlKey: false, repeat: false, ...extra })

test('数字键：Digit1..Digit9 ⇒ 第 0..8 个按钮', () => {
  for (let n = 1; n <= 9; n++) assert.equal(press(`Digit${n}`), n - 1)
})

test('数字键：Digit0、字母、小键盘（Numpad1..9）、其他码都不处理', () => {
  for (const code of ['Digit0', 'KeyA', 'Numpad1', 'Numpad5', 'Enter', 'Escape', 'F2', '']) assert.equal(press(code), null, code)
})

test('数字键：按住 Ctrl 不处理（官方 Popover.cs:149）；按键重复不处理（:151）', () => {
  assert.equal(press('Digit5', { ctrlKey: true }), null)
  assert.equal(press('Digit5', { repeat: true }), null)
  assert.equal(press('Digit5', { ctrlKey: true, repeat: true }), null)
})

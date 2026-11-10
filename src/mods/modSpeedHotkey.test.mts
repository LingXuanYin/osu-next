// 22i（D128）：选歌页的速度热键（Ctrl+↑ / Ctrl+↓）。期望值照官方 `osu.Game/Screens/Select/ModSpeedHotkeyHandler.cs` 手写
// （`git show pinned-b11b274d:<path>`）：步长 ±0.05（`SongSelect.cs:1047-1051`）；目标速率离 1 不到 0.005 时去掉速率 mod（:52-57）；
// 上一次见到的是 DC / NC 就用 DC / NC，否则用 HT / DT（:61-72）；其它设置从上一次的速率 mod 照抄（:77-96）；
// 速率按目标 mod 的域钳位（`SpeedChange.Value = …` 走 BindableNumber，:98）；与已选的 mod 不相容时什么也不做（:102-103）。
// 域：DT / NC [1.01, 2]，HT / DC [0.5, 0.99]，精度 0.01（`ModDoubleTime.cs:24-29` 等）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EXCLUSION_GROUPS } from './catalogue.ts'
import { changeModSpeed, lastActiveRateAdjust, speedChangeToastText, type RateAdjustSnapshot } from './modSpeedHotkey.ts'
import type { SelectedModSettings } from './modSettings.ts'

const AVAILABLE = ['EZ', 'NF', 'HT', 'DC', 'HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'WU', 'WD', 'AS']

function press(acronyms: string[], settings: SelectedModSettings, delta: number, lastActive: RateAdjustSnapshot | null = null) {
  return changeModSpeed({ mode: 'osu', acronyms, settings, lastActive, delta, available: AVAILABLE, exclusionGroups: EXCLUSION_GROUPS })
}

test('没有速率 mod：Ctrl+↑ 选上 DT 1.05，Ctrl+↓ 选上 HT 0.95；其它 mod 保留', () => {
  assert.deepEqual(press(['HD'], {}, 0.05), { acronyms: ['HD', 'DT'], settings: { DT: { speed_change: 1.05, adjust_pitch: false } }, toastSpeed: 1.05 })
  assert.deepEqual(press([], {}, -0.05), { acronyms: ['HT'], settings: { HT: { speed_change: 0.95, adjust_pitch: false } }, toastSpeed: 0.95 })
})

test('步长 0.05：DT 1.5 → 1.55；回到 1 时去掉速率 mod（toast 显示 1）', () => {
  assert.deepEqual(press(['DT'], { DT: { speed_change: 1.5, adjust_pitch: false } }, 0.05)?.settings, { DT: { speed_change: 1.55, adjust_pitch: false } })
  assert.deepEqual(press(['HD', 'DT'], { DT: { speed_change: 1.05, adjust_pitch: false } }, -0.05), { acronyms: ['HD'], settings: {}, toastSpeed: 1 })
  assert.deepEqual(press(['HT'], { HT: { speed_change: 0.95, adjust_pitch: false } }, 0.05), { acronyms: [], settings: {}, toastSpeed: 1 })
})

test('没有设置过速率的 DT 按默认 1.5 起步', () => {
  assert.deepEqual(press(['DT'], {}, -0.05)?.settings, { DT: { speed_change: 1.45, adjust_pitch: false } })
})

test('越界：按目标 mod 的域钳住（DT 2 再加还是 2，HT 0.5 再减还是 0.5）', () => {
  assert.deepEqual(press(['DT'], { DT: { speed_change: 2, adjust_pitch: false } }, 0.05), { acronyms: ['DT'], settings: { DT: { speed_change: 2, adjust_pitch: false } }, toastSpeed: 2 })
  assert.deepEqual(press(['HT'], { HT: { speed_change: 0.5, adjust_pitch: false } }, -0.05)?.settings, { HT: { speed_change: 0.5, adjust_pitch: false } })
})

test('上一次见到的是 NC / DC：继续用 NC / DC，跨过 1 时换成另一个', () => {
  const nc: RateAdjustSnapshot = { acronym: 'NC', values: { speed_change: 1.05 } }
  assert.deepEqual(press(['NC'], { NC: { speed_change: 1.1 } }, -0.05, nc)?.acronyms, ['NC'])
  assert.deepEqual(press([], {}, -0.05, nc), { acronyms: ['DC'], settings: { DC: { speed_change: 0.95 } }, toastSpeed: 0.95 })
  assert.deepEqual(press([], {}, 0.05, { acronym: 'DC', values: { speed_change: 0.95 } })?.acronyms, ['NC'])
})

test('其它设置从上一次的速率 mod 照抄（DT 的 adjust_pitch 带到 HT）', () => {
  const dt: RateAdjustSnapshot = { acronym: 'DT', values: { speed_change: 1.05, adjust_pitch: true } }
  assert.deepEqual(press([], {}, -0.05, dt)?.settings, { HT: { speed_change: 0.95, adjust_pitch: true } })
})

test('与已选的 mod 不相容（WU 与 DT 同在速率互斥组）：什么也不做', () => {
  assert.equal(press(['WU'], {}, 0.05), null)
})

test('lastActiveRateAdjust：选中里有速率 mod 时记下它和它的设置值；没有时保留上一次的', () => {
  const settings: SelectedModSettings = { DT: { speed_change: 1.2, adjust_pitch: true } }
  const seen = lastActiveRateAdjust(null, 'osu', ['HD', 'DT'], settings)
  assert.deepEqual(seen, { acronym: 'DT', values: { speed_change: 1.2, adjust_pitch: true } })
  assert.equal(lastActiveRateAdjust(seen, 'osu', ['HD'], {}), seen)
  assert.deepEqual(lastActiveRateAdjust(seen, 'osu', ['NC'], {}), { acronym: 'NC', values: { speed_change: 1.5 } })
})

test('提示文案：速率两位小数（官方 `ToastStrings.SpeedChangedTo` 的 {0:N2}），附两个热键（官方 `SpeedChangeToast.ExtraText`）', () => {
  assert.equal(speedChangeToastText(1.05, 'Control+Arrowup', 'Control+Arrowdown'), 'Mod 定制：速度改为 1.05x（Control+Arrowup / Control+Arrowdown）')
  assert.equal(speedChangeToastText(1, 'Control+Arrowup', 'Control+Arrowdown'), 'Mod 定制：速度改为 1.00x（Control+Arrowup / Control+Arrowdown）')
})

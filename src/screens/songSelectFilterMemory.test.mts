// 34d 第二阶段（DEBTS D330）：选歌页的排序方式、分组方式与星级滑块两端照官方存进设置，下次进选歌页还在。
// 官方：`OsuConfigManager.cs:49-53`（四项的默认值与范围），`FilterControl.cs:227`（排序下拉绑 `SongSelectSortingMode`）、
// `FilterControl.cs:430`（分组下拉绑 `SongSelectGroupMode`）、`FilterControl.cs:224-225`（滑块两端绑 `DisplayStarsMinimum` / `DisplayStarsMaximum`）。
// 本文件钉三件事：设置键的默认值与官方一致；从设置里读回来的值（持久化是系统边界，可能是旧版本留下的）先过校验；星级两端读回来要满足滑块的联动。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { GROUP_MODES, SORT_OFFICIAL_DESCENDING, SORT_MODES, isGroupMode, isSortMode, type GroupMode, type SortMode } from './songSelectFilter.ts'
import { STAR_RANGE_DEFAULT, normaliseStarRange } from './songSelectStarRange.ts'

test('四个设置键的默认值照官方：排序 Title、分组 None、星级 0 与 10.1（OsuConfigManager.cs:49-53）', () => {
  assert.equal(SETTINGS_SCHEMA.songSelectSortMode.default, 'title')
  assert.equal(SETTINGS_SCHEMA.songSelectGroupMode.default, 'none')
  assert.equal(SETTINGS_SCHEMA.songSelectStarMin.default, 0)
  assert.equal(SETTINGS_SCHEMA.songSelectStarMax.default, 10.1)
})

test('四个键都是选歌页自己用的（screen-local），不进官方 CreateTrackedSettings 的 OSD 白名单，分组 song-select', () => {
  for (const entry of [SETTINGS_SCHEMA.songSelectSortMode, SETTINGS_SCHEMA.songSelectGroupMode, SETTINGS_SCHEMA.songSelectStarMin, SETTINGS_SCHEMA.songSelectStarMax]) {
    assert.equal(entry.bridge, 'screen-local')
    assert.equal(entry.tracked, false)
    assert.equal(entry.group, 'song-select')
  }
})

test('SORT_MODES / GROUP_MODES 列全了 SortMode / GroupMode：排序清单与官方方向表同一份，分组清单含 none', () => {
  assert.deepEqual([...SORT_MODES].sort(), Object.keys(SORT_OFFICIAL_DESCENDING).sort())
  assert.ok(SORT_MODES.includes('source'), '34d 第一阶段加的 source 在里面')
  assert.ok(GROUP_MODES.includes('none'))
  assert.equal(new Set(GROUP_MODES).size, GROUP_MODES.length)
})

test('isSortMode / isGroupMode：认全部合法值，其余（旧版本留下的、被改坏的、原型链上的名字）一律不认', () => {
  for (const mode of SORT_MODES) assert.equal(isSortMode(mode), true, mode)
  for (const mode of GROUP_MODES) assert.equal(isGroupMode(mode), true, mode)
  for (const junk of ['', 'Title', 'rank', 'none', 'toString', '__proto__', 'constructor', 0, null, undefined, {}, ['title']]) {
    assert.equal(isSortMode(junk), false, String(junk))
  }
  for (const junk of ['', 'None', 'collections', 'unknown-group', 'title ', 'toString', '__proto__', 0, null, undefined, {}]) {
    assert.equal(isGroupMode(junk), false, String(junk))
  }
  const sort: SortMode = 'source'
  const group: GroupMode = 'favourites'
  assert.equal(isSortMode(sort) && isGroupMode(group), true)
})

// 分组表照官方 `Filter/GroupMode.cs`。存下的值不在表里（例如 `'unknown-group'`）读回时不认，选歌页按默认值 `none` 分组，不需要迁移代码。
test('存下的未知分组值不认：GROUP_MODES 不含它，isGroupMode 为假，读回时回落默认 none', () => {
  assert.equal((GROUP_MODES as readonly string[]).includes('unknown-group'), false)
  assert.equal(isGroupMode('unknown-group'), false)
  const stored: unknown = 'unknown-group'
  assert.equal(isGroupMode(stored) ? stored : SETTINGS_SCHEMA.songSelectGroupMode.default, 'none')
})

test('normaliseStarRange：存的两端合法就原样用（下界 3、上界 4.5）', () => {
  assert.deepEqual(normaliseStarRange(3, 4.5), { lower: 3, upper: 4.5 })
  assert.deepEqual(normaliseStarRange(0, 10.1), STAR_RANGE_DEFAULT)
})

test('normaliseStarRange：存的值不是有限数（被改坏、旧版本留下的）按默认值算，不整体作废', () => {
  assert.deepEqual(normaliseStarRange(Number.NaN, 4), { lower: 0, upper: 4 })
  assert.deepEqual(normaliseStarRange(3, 'abc'), { lower: 3, upper: 10.1 })
  assert.deepEqual(normaliseStarRange(undefined, undefined), STAR_RANGE_DEFAULT)
  assert.deepEqual(normaliseStarRange(null, Number.POSITIVE_INFINITY), STAR_RANGE_DEFAULT)
})

test('normaliseStarRange：越界、不是 0.1 的倍数、两端差不到 0.1 的值，按滑块自己的规则收拢（先放上界、再放下界：存下来的下界优先，上界被顶开）', () => {
  assert.deepEqual(normaliseStarRange(-3, 4), { lower: 0, upper: 4 })
  assert.deepEqual(normaliseStarRange(0, 99), { lower: 0, upper: 10.1 })
  assert.deepEqual(normaliseStarRange(3.14, 5.55), { lower: 3.1, upper: 5.6 })
  assert.deepEqual(normaliseStarRange(5, 5), { lower: 5, upper: 5.1 }, '差不到 0.1：上界被顶到下界 + 0.1')
  assert.deepEqual(normaliseStarRange(6, 2), { lower: 6, upper: 6.1 }, '上界比下界还小：同样顶开')
})

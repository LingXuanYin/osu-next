// #17 PR-2：Argon 版式的分组入场（照官方 V2 `IAnimatableSkinnable` 的动画组与各面板的 `StartAnimating`），时刻对齐 PR-1 的揭晓时刻表。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Easing, applyEasing } from '../../storyboard/easing.ts'
import { statRollStart } from './resultsRolling.ts'
import {
  CELL_ENTRY_DURATION,
  CELL_ENTRY_LEAD,
  CELL_OFFSET_UNITS,
  ENTRY_GROUP_START,
  PANEL_ENTRY_DURATION,
  PANEL_OFFSET_UNITS,
  cellEntryAt,
  cellEntryStart,
  panelEntryAt,
} from './resultsEntry.ts'

const close = (a: number, b: number, what: string): void => assert.ok(Math.abs(a - b) < 1e-9, `${what}: ${a} vs ${b}`)

test('官方常数：面板 500 ms OutQuint、从左 50 滑入（`ArgonBeatmapInfoPanel.cs:277-287` 等）；格子 300 ms、从左 30（`ArgonScoreStatisticsGrid.cs:39`、`:436-442`）', () => {
  assert.equal(PANEL_ENTRY_DURATION, 500)
  assert.equal(PANEL_OFFSET_UNITS, 50)
  assert.equal(CELL_ENTRY_DURATION, 300)
  assert.equal(CELL_OFFSET_UNITS, 30)
})

test('组按 0 → 1 → 2 依次起步，组 2（总分、评级盘）在分数开始滚（450）之前已经到位大半', () => {
  assert.ok(ENTRY_GROUP_START[0] === 0)
  assert.ok(ENTRY_GROUP_START[0] < ENTRY_GROUP_START[1] && ENTRY_GROUP_START[1] < ENTRY_GROUP_START[2])
  assert.ok(panelEntryAt(2, 450).opacity > 0.8, '组 2 在 450 ms 时应当基本可见')
})

test('面板：起点之前透明、在左 50；之后按 OutQuint 走；Infinity 是终态', () => {
  assert.deepEqual(panelEntryAt(1, ENTRY_GROUP_START[1] - 1), { opacity: 0, offsetX: -PANEL_OFFSET_UNITS })
  const r = 120
  const q = applyEasing(Easing.OutQuint, r / 500)
  const s = panelEntryAt(1, ENTRY_GROUP_START[1] + r)
  close(s.opacity, q, '不透明度')
  close(s.offsetX, -50 * (1 - q), '位移')
  assert.deepEqual(panelEntryAt(2, Number.POSITIVE_INFINITY), { opacity: 1, offsetX: 0 })
  assert.deepEqual(panelEntryAt(0, Number.NaN), { opacity: 0, offsetX: -PANEL_OFFSET_UNITS })
})

test('统计格：第 i 格在它的数字开始滚之前 CELL_ENTRY_LEAD 进场（PR-1 的 450 + 200 i），所以数字滚起来时格子已经在了', () => {
  for (const slot of [0, 1, 3, 6]) {
    assert.equal(cellEntryStart(slot), statRollStart(slot) - CELL_ENTRY_LEAD)
    assert.ok(cellEntryAt(slot, statRollStart(slot)).opacity > 0.5)
  }
  assert.deepEqual(cellEntryAt(3, cellEntryStart(3) - 1), { opacity: 0, offsetX: -CELL_OFFSET_UNITS })
  const q = applyEasing(Easing.OutQuint, 90 / 300)
  close(cellEntryAt(3, cellEntryStart(3) + 90).offsetX, -30 * (1 - q), '格子位移')
  assert.deepEqual(cellEntryAt(9, Number.POSITIVE_INFINITY), { opacity: 1, offsetX: 0 })
})

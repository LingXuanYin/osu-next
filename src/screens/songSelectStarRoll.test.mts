import { test } from 'node:test'
import assert from 'node:assert/strict'
import { outQuint } from '../design/officialEasing.ts'
import { StarRollTable, starRollDurationMs } from './songSelectStarRoll.ts'

// 票 340 第 3 项：星级胶囊的滚动。官方 `StarRatingDisplay.cs:147-153`：目标变了就
// `TransformBindableTo(…, 100 + 80×|新 − 旧|, OutQuint)`；挂载时直接落值（`:156`）。
// 滚动的起点是此刻显示的值（中途换目标就从显示值接着走），时长只看新旧目标之差。

test('时长：100 + 80×|新 − 旧| ms，与方向无关', () => {
  assert.equal(starRollDurationMs(5, 5), 100)
  assert.equal(starRollDurationMs(4, 6), 100 + 80 * 2)
  assert.equal(starRollDurationMs(6, 4), 100 + 80 * 2)
})

test('时长封顶 1000 ms：差 11.25 恰好 1000，更大的差仍是 1000（官方 StarRatingDisplay.cs:158）', () => {
  assert.equal(starRollDurationMs(0, 11.25), 1000)
  assert.equal(starRollDurationMs(0, 20), 1000)
  assert.equal(starRollDurationMs(30, 0), 1000)
  assert.equal(starRollDurationMs(0, 11), 100 + 80 * 11)
})

test('滚动按 OutQuint 走：起步仍是旧值，中点取 OutQuint 的值，终点精确落在新目标', () => {
  const table = new StarRollTable()
  table.roll('wedge', 4, 6, 1000)
  const duration = starRollDurationMs(4, 6)
  assert.equal(table.valueAt('wedge', 1000, 6), 4)
  assert.ok(Math.abs(table.valueAt('wedge', 1000 + duration / 2, 6) - (4 + 2 * outQuint(0.5))) < 1e-9)
  assert.equal(table.valueAt('wedge', 1000 + duration, 6), 6)
  assert.equal(table.hasActive(1000 + duration), false)
})

test('中途换目标：起点是此刻显示的值，时长只看新旧目标之差', () => {
  const table = new StarRollTable()
  table.roll('wedge', 4, 6, 0)
  const shownAtSwitch = table.valueAt('wedge', 130, 6)
  table.roll('wedge', 6, 5, 130)
  assert.equal(table.valueAt('wedge', 130, 5), shownAtSwitch)
  // 新旧目标之差 = 1，时长 180 ms；中点按 OutQuint 从起点走到 5。
  assert.ok(Math.abs(table.valueAt('wedge', 130 + 90, 5) - (shownAtSwitch + (5 - shownAtSwitch) * outQuint(0.5))) < 1e-9)
  assert.equal(table.valueAt('wedge', 130 + 180, 5), 5)
  assert.equal(table.hasActive(130 + 180), false)
})

test('未知星级不滚：挂载（无旧值）与变成未知都直接落值', () => {
  const table = new StarRollTable()
  table.roll('row', null, 5, 1000)
  assert.equal(table.valueAt('row', 1000, 5), 5)
  assert.equal(table.hasActive(1000), false)
  table.roll('row', 5, null, 1000)
  assert.equal(table.hasActive(1000), false)
})

test('目标没变不滚，不同的 key 各自滚动', () => {
  const table = new StarRollTable()
  table.roll('row-a', 5, 5, 0)
  assert.equal(table.hasActive(0), false)
  assert.equal(table.valueAt('row-a', 0, 5), 5)
  table.roll('row-b', 3, 4, 0)
  assert.equal(table.valueAt('row-a', 50, 5), 5)
  assert.ok(table.valueAt('row-b', 50, 4) < 4)
})

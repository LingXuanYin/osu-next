// 48j：排行榜行内的动画按官方 transform 的语义逐帧取值，行内文字按右层「此刻」的宽度显隐。出处（pinned-b11b274d）：
//   osu.Game/Screens/Play/HUD/DrawableGameplayLeaderboardScore.cs:37-38   accuracy_combo_width_cutoff = 150、username_score_width_cutoff = 50
//                                                                 :326-338  展开 / 折叠：右层 `ResizeWidthTo(…, 500, OutQuint)`
//                                                                 :383-406  `Update()` 每帧：右层宽 ≥ 150 才显示准确率与连击，≥ 50 才显示名字与分数
//   osu-framework `TransformTo`：新的过渡从成员此刻的值起步、走完整的时长（不是 CSS 那种「反向时缩短时长」）。
// 宽度：行宽 277.6，展开时右层 = 277.6 − 77 − 19 = 181.6，折叠时 = 19（`gameplayLeaderboardLayout.ts` 的 `panelGeometry`）。
// 跨阈值的时刻按 OutQuint `1 − (1 − t)^5` 手算：折叠时 181.6 → 19，宽 = 150 在 t = 1 − (131 / 162.6)^(1/5) ≈ 0.04230（21.15 ms），
// 宽 = 50 在 t = 1 − (31 / 162.6)^(1/5) ≈ 0.28213（141.06 ms）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { motionRunning, motionValue, moveTo, rowTextVisibility, still } from './leaderboardMotion.ts'

const EXPANDED = 181.6
const COLLAPSED = 19

test('行内文字的阈值：右层宽 < 150 隐藏准确率与连击，< 50 隐藏名字与分数（等于阈值时显示）', () => {
  assert.deepEqual(rowTextVisibility(181.6), { accuracyAndCombo: true, usernameAndScore: true })
  assert.deepEqual(rowTextVisibility(150), { accuracyAndCombo: true, usernameAndScore: true })
  assert.deepEqual(rowTextVisibility(149.9), { accuracyAndCombo: false, usernameAndScore: true })
  assert.deepEqual(rowTextVisibility(50), { accuracyAndCombo: false, usernameAndScore: true })
  assert.deepEqual(rowTextVisibility(49.9), { accuracyAndCombo: false, usernameAndScore: false })
  assert.deepEqual(rowTextVisibility(19), { accuracyAndCombo: false, usernameAndScore: false })
})

test('折叠途中：21 ms 时准确率还在、22 ms 时已隐藏；141 ms 时名字还在、142 ms 时已隐藏', () => {
  const t0 = 1000
  const collapse = moveTo(still(EXPANDED), COLLAPSED, t0, 500, 'outQuint')
  const textAt = (ms: number) => rowTextVisibility(motionValue(collapse, t0 + ms))
  assert.equal(textAt(21).accuracyAndCombo, true)
  assert.equal(textAt(22).accuracyAndCombo, false)
  assert.equal(textAt(141).usernameAndScore, true)
  assert.equal(textAt(142).usernameAndScore, false)
  assert.equal(motionValue(collapse, t0 + 500), COLLAPSED)
  assert.equal(motionRunning(collapse, t0 + 499), true)
  assert.equal(motionRunning(collapse, t0 + 500), false)
})

test('展开途中：名字在 20 → 21 ms 之间出现，准确率在 139 → 140 ms 之间出现', () => {
  const expand = moveTo(still(COLLAPSED), EXPANDED, 0, 500, 'outQuint')
  const textAt = (ms: number) => rowTextVisibility(motionValue(expand, ms))
  assert.deepEqual([textAt(20).usernameAndScore, textAt(21).usernameAndScore], [false, true])
  assert.deepEqual([textAt(139).accuracyAndCombo, textAt(140).accuracyAndCombo], [false, true])
})

test('途中改目标：从此刻的值起步、走完整的 500 ms（折叠 100 ms 时宽 ≈ 72.281，再展开 250 ms 时宽 ≈ 178.184）', () => {
  const collapse = moveTo(still(EXPANDED), COLLAPSED, 0, 500, 'outQuint')
  assert.ok(Math.abs(motionValue(collapse, 100) - 72.2808) < 1e-3)
  const expand = moveTo(collapse, EXPANDED, 100, 500, 'outQuint')
  assert.ok(Math.abs(motionValue(expand, 100) - 72.2808) < 1e-3, '起点是改目标那一刻的值，不跳')
  assert.ok(Math.abs(motionValue(expand, 350) - 178.1838) < 1e-3)
  assert.equal(motionRunning(expand, 599), true, '完整的 500 ms，不按已走的比例缩短')
  assert.equal(motionValue(expand, 600), EXPANDED)
})

test('目标不变时不重新起步；时长 0 立即到位', () => {
  const collapse = moveTo(still(EXPANDED), COLLAPSED, 0, 500, 'outQuint')
  assert.equal(moveTo(collapse, COLLAPSED, 200, 500, 'outQuint'), collapse)
  const snapped = moveTo(collapse, 40, 200, 0, 'outQuint')
  assert.equal(motionValue(snapped, 200), 40)
  assert.equal(motionRunning(snapped, 200), false)
})

test('OutElastic 照官方公式过冲：500 ms 的 0 → 20 在 100 ms 附近超过 20，结束时正好 20', () => {
  const m = moveTo(still(0), 20, 0, 500, 'outElastic')
  assert.ok(motionValue(m, 100) > 20, `100 ms 时 ${motionValue(m, 100)}`)
  assert.equal(motionValue(m, 500), 20)
})

// #17 PR-B：偏差刻度条的 300 判定窗与各模式 ruleset 装载谱面时同一条路径。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { greatWindowMs } from './resultsTimingWindow.ts'

test('osu：OD 0 是 79.5、OD 10 是 19.5（官方 `OsuHitWindows` 的 floor − 0.5）', () => {
  assert.equal(greatWindowMs('osu', 0, []), 79.5)
  assert.equal(greatWindowMs('osu', 10, []), 19.5)
})

test('taiko：OD 5 是 34.5', () => {
  assert.equal(greatWindowMs('taiko', 5, []), 34.5)
})

test('mania：HR 收窄、DT 在谱面时间里放宽（真实时间不变）', () => {
  const nomod = greatWindowMs('mania', 5, [])!
  assert.equal(nomod, 49.5)
  assert.ok(greatWindowMs('mania', 5, ['HR'])! < nomod)
  assert.equal(greatWindowMs('mania', 5, ['DT']), Math.floor(49 * 1.5) + 0.5)
})

test('catch 没有时间判定窗；OD 不是有限数时也是 null', () => {
  assert.equal(greatWindowMs('catch', 5, []), null)
  assert.equal(greatWindowMs('osu', Number.NaN, []), null)
})

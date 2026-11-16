// 118：`overlayMotion.ts` 的纯函数部分——把「从当前值起、若干段（时长 + 缓动 + 终值）」写成一条 WAAPI 关键帧轨。
// 期望值按 osu-framework 的 `Then()` 语义手算：每段从上一段的终值起，时长依次相加（`TransformSequence`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTrack } from './overlayMotion.ts'
import { linearEase, outQuint } from '../design/officialEasing.ts'

test('一段：起点是当前值，终点是目标值，总时长就是这一段的时长；缓动写在起点关键帧上（WAAPI 关键帧的缓动作用于它之后的区间）', () => {
  const track = buildTrack('0.4', [{ to: '1', durationMs: 500, easing: outQuint }])
  assert.equal(track.durationMs, 500)
  assert.equal(track.keyframes.length, 2)
  assert.equal(track.keyframes[0]!.value, '0.4')
  assert.equal(track.keyframes[0]!.offset, 0)
  assert.match(track.keyframes[0]!.easing, /^linear\(0, /)
  assert.equal(track.keyframes[1]!.value, '1')
  assert.equal(track.keyframes[1]!.offset, 1)
})

test('两段（FadeIn(50).Then().FadeOutFromOne(800)，ToolbarButton.cs:176）：中间关键帧落在 50/850 处，总长 850', () => {
  const track = buildTrack('0', [
    { to: '1', durationMs: 50, easing: linearEase },
    { from: '1', to: '0', durationMs: 800, easing: outQuint },
  ])
  assert.equal(track.durationMs, 850)
  assert.deepEqual(
    track.keyframes.map((k) => [k.value, Number(k.offset.toFixed(6))]),
    [
      ['0', 0],
      ['1', Number((50 / 850).toFixed(6))],
      ['0', 1],
    ],
  )
})

test('段自带起点（FadeOutFromOne）：起点值不连续时插一个零时长的跳变（同一偏移两帧）', () => {
  const track = buildTrack('0.3', [{ from: '1', to: '0', durationMs: 800, easing: outQuint }])
  assert.deepEqual(
    track.keyframes.map((k) => [k.value, k.offset]),
    [
      ['0.3', 0],
      ['1', 0],
      ['0', 1],
    ],
  )
})

test('全部段时长为 0：总时长 0（调用方直接落值，不起动画）', () => {
  assert.equal(buildTrack('0', [{ to: '1', durationMs: 0, easing: linearEase }]).durationMs, 0)
})

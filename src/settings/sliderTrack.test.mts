// 32c 第二阶段 2b：滑块轨道的分界（`sliderTrack.ts`）。分界处两个停靠点必须相同（硬切，不是渐变），位置取 nub 中心的行程。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sliderTrackFill } from './sliderTrack.ts'

const STOP_AT_HALF = 'calc(var(--settings-nub-width) / 2 + (100% - var(--settings-nub-width)) * 0.5000)'

test('0.5：分界在 nub 中心的行程上（半个 nub 宽加上 (100% − nub 宽) 的一半），左段 accent、右段 surface-4', () => {
  assert.equal(sliderTrackFill(0.5), `linear-gradient(to right, var(--accent) ${STOP_AT_HALF}, var(--surface-4) ${STOP_AT_HALF})`)
})

test('两个停靠点相同：硬切，没有过渡带', () => {
  const css = sliderTrackFill(0.3)
  const head = 'linear-gradient(to right, var(--accent) '
  const mid = ', var(--surface-4) '
  assert.ok(css.startsWith(head) && css.endsWith(')'), css)
  const [first, second] = css.slice(head.length, -1).split(mid)
  assert.equal(first, second)
})

test('0 与 1 落在行程两端；越界夹到 0–1，非有限数当 0', () => {
  assert.match(sliderTrackFill(0), /\* 0\.0000\)/)
  assert.match(sliderTrackFill(1), /\* 1\.0000\)/)
  assert.match(sliderTrackFill(-0.4), /\* 0\.0000\)/)
  assert.match(sliderTrackFill(7), /\* 1\.0000\)/)
  assert.match(sliderTrackFill(Number.NaN), /\* 0\.0000\)/)
})

test('只引用已声明的令牌（用量扫描的同类约束）：accent、surface-4、nub 宽', () => {
  const css = sliderTrackFill(0.25)
  assert.deepEqual([...new Set(css.match(/var\(--[a-z0-9-]+\)/g))].sort(), ['var(--accent)', 'var(--settings-nub-width)', 'var(--surface-4)'])
})

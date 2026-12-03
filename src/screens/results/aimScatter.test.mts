// #17 PR-B：小命中散点：正中、抽样上限、远点钉在外圈、半径非正。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aimScatter } from './aimScatter.ts'

const at = (hx: number, hy: number) => ({ lastPosition: { x: 0, y: 0 }, position: { x: 100, y: 0 }, hitPosition: { x: hx, y: hy } })

test('命中在物件中心：点在原点', () => {
  const [dot] = aimScatter([at(100, 0)], 32)
  assert.ok(Math.abs(dot!.x) < 1e-9 && Math.abs(dot!.y) < 1e-9)
  assert.equal(dot!.clamped, false)
})

test('点多时最多取 limit 个；离中心太远的钉在外圈并标出来', () => {
  assert.equal(aimScatter(Array.from({ length: 1000 }, () => at(100, 0)), 32, 50).length, 50)
  const [far] = aimScatter([at(100, 500)], 32)
  assert.equal(far!.clamped, true)
  assert.ok(Math.abs(Math.hypot(far!.x, far!.y) - 1.25) < 1e-9)
})

test('半径非正、没有点：空', () => {
  assert.deepEqual(aimScatter([at(100, 0)], 0), [])
  assert.deepEqual(aimScatter([], 32), [])
})

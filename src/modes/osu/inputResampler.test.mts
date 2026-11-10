// 17c 段 A：InputResampler 的单测（inputResampler.ts）。
//
// 期望值照 pinned-framework-2026.629.0 的 osu.Framework/Input/InputResampler.cs:41-90 逐分支手算，
// 手算过程写在用例注释里，不从实现反推。每个分支至少一条用例：第一次、移动不足 1、直线上不足 10、拐角、
// 不足 2、带小数后原样返回，另加 ResampleRawInput 为真与「复用返回数组」两条。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InputResampler } from './inputResampler.ts'

/** 把返回值拷成普通数组：返回的数组在下一次调用时会被复用（官方同款），不能直接保存引用。 */
function take(points: readonly { readonly x: number; readonly y: number }[]): Array<[number, number]> {
  return points.map((p) => [p.x, p.y])
}

test('第一次调用：原样返回这一点（InputResampler.cs:61-68）', () => {
  const rs = new InputResampler()
  assert.deepEqual(take(rs.addPosition(0, 0)), [[0, 0]])
})

test('移动不足 1 px：不返回（InputResampler.cs:74-77）', () => {
  const rs = new InputResampler()
  rs.addPosition(0, 0)
  // 真实位移 |(0,0) − (0,0)| = 0 < 1
  assert.deepEqual(take(rs.addPosition(0, 0)), [])
})

test('直线上不足 10 px：不返回；恰好 10 px 时返回（InputResampler.cs:83 的 distance < 10）', () => {
  const rs = new InputResampler()
  rs.addPosition(0, 0)
  // (5,0)：真实位移 5 ≥ 1；距上一个相关点 (0,0) 的距离 5 < 10，方向 (1,0) 与真实位移单位向量 (1,0) 的点积 1 > 0.7 → 不返回
  assert.deepEqual(take(rs.addPosition(5, 0)), [])
  // (10,0)：距离 10，不满足 distance < 10 → 返回
  assert.deepEqual(take(rs.addPosition(10, 0)), [[10, 0]])
})

test('拐角：直线段之后转向，不足 10 px 也返回（InputResampler.cs:83 的点积条件）', () => {
  const rs = new InputResampler()
  rs.addPosition(0, 0)
  // (8,0)：直线，距离 8 < 10，点积 1 > 0.7 → 不返回；真实位置记为 (8,0)
  assert.deepEqual(take(rs.addPosition(8, 0)), [])
  // (8,1)：真实位移 (0,1)；距相关点 (0,0) 的方向 (8,1)/√65，与 (0,1) 的点积 1/√65 ≈ 0.124 ≤ 0.7 → 返回
  assert.deepEqual(take(rs.addPosition(8, 1)), [[8, 1]])
})

test('不足 2 px：即使方向不沿直线也不返回（InputResampler.cs:83 的 distance < 2）', () => {
  const rs = new InputResampler()
  rs.addPosition(0, 0)
  // (1,1)：距 (0,0) 为 √2 < 2，点积 1 > 0.7 → 不返回；真实位置记为 (1,1)
  assert.deepEqual(take(rs.addPosition(1, 1)), [])
  // (1,0)：真实位移 (0,−1)；距 (0,0) 的距离 1，方向 (1,0) 与 (0,−1) 的点积 0 ≤ 0.7，
  // 所以第一条件不成立，只能靠 distance < 2 挡住
  assert.deepEqual(take(rs.addPosition(1, 0)), [])
})

test('带小数的坐标：第一次出现小数的那一次仍走常规分支，之后原样返回（InputResampler.cs:47-59）', () => {
  const rs = new InputResampler()
  rs.addPosition(0, 0)
  // (1.5,0)：X 有小数 → 置位 isRawInput，然后走常规分支：真实位移 1.5 ≥ 1；距 (0,0) 为 1.5 < 10 且直线 → 不返回
  assert.deepEqual(take(rs.addPosition(1.5, 0)), [])
  // (2.25,0)：isRawInput 已置位 → 原样返回（距相关点只有 2.25 px、在直线上，常规分支会丢掉它）
  assert.deepEqual(take(rs.addPosition(2.25, 0)), [[2.25, 0]])
  // (2.5,0)：0.25 px 的步长也原样返回
  assert.deepEqual(take(rs.addPosition(2.5, 0)), [[2.5, 0]])
})

test('ResampleRawInput 为真时，带小数的坐标也走常规重采样（InputResampler.cs:45）', () => {
  const rs = new InputResampler()
  rs.resampleRawInput = true
  rs.addPosition(0, 0)
  // (1.5,0)：常规分支，真实位移 1.5，直线上距离 1.5 < 10 → 不返回；真实位置记为 (1.5,0)
  assert.deepEqual(take(rs.addPosition(1.5, 0)), [])
  // (2.25,0)：真实位移 0.75 < 1 → 不返回（若走原样返回的分支，这里会返回 [[2.25, 0]]）
  assert.deepEqual(take(rs.addPosition(2.25, 0)), [])
})

test('返回的数组在每次调用时复用同一个对象，只在下一次调用前有效（InputResampler.cs:30、:39）', () => {
  const rs = new InputResampler()
  const first = rs.addPosition(0, 0)
  const second = rs.addPosition(5, 0)
  assert.equal(second, first, '两次调用返回的是同一个数组')
  assert.equal(second.length, 0, '第二次调用清空并覆盖了第一次的结果')
})

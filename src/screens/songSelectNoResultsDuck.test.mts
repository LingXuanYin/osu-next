/**
 * D344：「有结果 → 没结果」的边沿（`songSelectNoResultsDuck.ts`）。
 *
 * 调用方的做法：每次看到结果数之后把「这一次有没有结果」记下来（初值 false），再用它判断这一次要不要压。
 * `edgesOver` 照这个做法把一串结果喂进去，逐次返回是否该压。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isNoResultsEdge } from './songSelectNoResultsDuck.ts'

function edgesOver(samples: readonly boolean[]): boolean[] {
  let had = false
  return samples.map((has) => {
    const edge = isNoResultsEdge(had, has)
    had = has
    return edge
  })
}

test('进场时列表还没有结果（还在加载、或库是空的）：不压。官方在这种时候会压一次（占位初始隐藏），本仓有意不压', () => {
  assert.equal(isNoResultsEdge(false, false), false)
  assert.deepEqual(edgesOver([false, false]), [false, false])
})

test('从有结果变成没结果：这一刻压一次', () => {
  assert.equal(isNoResultsEdge(true, false), true)
  assert.deepEqual(edgesOver([true, false]), [false, true])
})

test('一直没结果：之后每一次都不压（占位已经显示着，官方也不再压）', () => {
  assert.deepEqual(edgesOver([true, false, false, false]), [false, true, false, false])
})

test('从没结果变成有结果：不压；有结果期间也不压', () => {
  assert.equal(isNoResultsEdge(false, true), false)
  assert.deepEqual(edgesOver([false, true, true]), [false, false, false])
})

test('有 → 无 → 有 → 无：每一次从有到无的那一刻各压一次', () => {
  assert.deepEqual(edgesOver([true, false, true, false, false, true, false]), [false, true, false, true, false, false, true])
})

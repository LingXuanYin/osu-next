import assert from 'node:assert/strict'
import { test } from 'node:test'
import { toolbarFollowTop } from './toolbarFollow.ts'

test('toolbarFollowTop：全显是工具栏高，收起是 0，中间按比例', () => {
  assert.equal(toolbarFollowTop(1), 'var(--toolbar-height)')
  assert.equal(toolbarFollowTop(0), '0px')
  assert.equal(toolbarFollowTop(0.25), 'calc(var(--toolbar-height) * 0.25)')
})

test('toolbarFollowTop：带间距时间距始终在（点唱机浮层离顶边 / 工具栏底边 10 个单位）', () => {
  const gap = 'calc(var(--s1) * 10)'
  assert.equal(toolbarFollowTop(1, gap), `calc(var(--toolbar-height) + ${gap})`)
  assert.equal(toolbarFollowTop(0, gap), gap)
  assert.equal(toolbarFollowTop(0.5, gap), `calc(var(--toolbar-height) * 0.5 + ${gap})`)
})

test('toolbarFollowTop：比例夹在 [0, 1]', () => {
  assert.equal(toolbarFollowTop(1.2), 'var(--toolbar-height)')
  assert.equal(toolbarFollowTop(-0.1), '0px')
})

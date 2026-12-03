// #87 结算页 Next 按钮的文案：四种状态与 mods 提示。
import test from 'node:test'
import assert from 'node:assert/strict'
import { nextRoamLabel, nextRoamModsHint } from './nextRoam.ts'

const view = (o: Partial<Parameters<typeof nextRoamLabel>[0]> = {}) => ({ phase: 'ready' as const, progress: null, mods: [] as string[], ...o })

test('四种状态各有自己的字；准备中带进度，进度未知时不写百分比', () => {
  assert.equal(nextRoamLabel(view()), '下一张漫游谱面')
  assert.equal(nextRoamLabel(view({ phase: 'preparing', progress: 0.424 })), '准备中 42%')
  assert.equal(nextRoamLabel(view({ phase: 'preparing', progress: null })), '准备中')
  assert.equal(nextRoamLabel(view({ phase: 'waiting' })), '好了就开')
  assert.equal(nextRoamLabel(view({ phase: 'failed' })), '不可用，跳过它')
})

test('mods 非空时列出缩写（开局会带上的那一组），空时不显示', () => {
  assert.equal(nextRoamModsHint(view({ mods: ['HD', 'HR'] })), 'HD HR')
  assert.equal(nextRoamModsHint(view()), null)
})

// 73a：下完跳选歌页的决策（注入假依赖）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { autoPresentAllowedFor, createPresenter } from './presentAfterDownload.ts'

function setup(opts: { allowed?: () => boolean; lib?: Record<number, string> } = {}) {
  const presented: string[] = []
  const lookups: number[] = []
  const presenter = createPresenter({
    canAutoPresent: opts.allowed ?? (() => true),
    findLibrarySetId: async (id) => {
      lookups.push(id)
      return opts.lib?.[id] ?? null
    },
    present: (id) => void presented.push(id),
  })
  return { presenter, presented, lookups }
}

test('自动跳转只允许主菜单、选歌页、结算页；游玩（载入、游玩中、暂停都是 play 屏）与开场不行', () => {
  for (const name of ['menu', 'select', 'results']) assert.equal(autoPresentAllowedFor(name, true), true, name)
  for (const name of ['play', 'intro', 'anything-else']) assert.equal(autoPresentAllowedFor(name, true), false, name)
})

test('列表已关闭就不跳：任何屏幕都是 false（只留「导入完成，点击查看」通知，不把看结算页的人拽走）', () => {
  for (const name of ['menu', 'select', 'results', 'play', 'intro']) assert.equal(autoPresentAllowedFor(name, false), false, name)
})

test('队列空且不在游玩：下完后写信箱请求（库里的集合 id，不是在线号）', async () => {
  const { presenter, presented } = setup({ lib: { 900001: 'lib-1' } })
  await presenter.onImported(900001, { queueEmpty: true })
  assert.deepEqual(presented, ['lib-1'])
})

test('队列没空：不跳，也不查库', async () => {
  const { presenter, presented, lookups } = setup({ lib: { 1: 'lib-1' } })
  await presenter.onImported(1, { queueEmpty: false })
  assert.deepEqual(presented, [])
  assert.deepEqual(lookups, [])
})

test('在游玩屏上：什么都不写（信箱不能留着请求）', async () => {
  const { presenter, presented, lookups } = setup({ allowed: () => false, lib: { 1: 'lib-1' } })
  await presenter.onImported(1, { queueEmpty: true })
  assert.deepEqual(presented, [])
  assert.deepEqual(lookups, [])
})

test('查库期间用户开了局：最后一刻再看一次，不写', async () => {
  let allowed = true
  const presented: string[] = []
  const presenter = createPresenter({
    canAutoPresent: () => allowed,
    findLibrarySetId: async () => {
      allowed = false
      return 'lib-1'
    },
    present: (id) => void presented.push(id),
  })
  await presenter.onImported(1, { queueEmpty: true })
  assert.deepEqual(presented, [])
})

test('导入其实没成（库里找不到）：不跳', async () => {
  const { presenter, presented } = setup()
  await presenter.onImported(1, { queueEmpty: true })
  assert.deepEqual(presented, [])
})

test('点库里已有的卡片：找到就写请求并返回 true；游玩屏上也照做（用户的明确动作）；找不到返回 false', async () => {
  const { presenter, presented } = setup({ allowed: () => false, lib: { 5: 'lib-5' } })
  assert.equal(await presenter.presentLocal(5), true)
  assert.equal(await presenter.presentLocal(6), false)
  assert.deepEqual(presented, ['lib-5'])
})

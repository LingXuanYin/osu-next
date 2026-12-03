// 73a：下完跳选歌页的决策（注入假依赖）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { autoPresentAllowedFor, createPresenter } from './presentAfterDownload.ts'

type Presented = { id: string; keepOverlays: boolean }

function setup(opts: { allowed?: () => boolean; lib?: Record<number, string> } = {}) {
  const presented: Presented[] = []
  const settled: number[] = []
  const lookups: number[] = []
  const presenter = createPresenter({
    canAutoPresent: opts.allowed ?? (() => true),
    findLibrarySetId: async (id) => {
      lookups.push(id)
      return opts.lib?.[id] ?? null
    },
    settleBeforePresent: (id) => void settled.push(id),
    present: (id, options) => void presented.push({ id, keepOverlays: options.keepOverlays }),
  })
  return { presenter, presented, settled, lookups }
}

test('自动跳转只允许主菜单、选歌页、结算页；游玩（载入、游玩中、暂停都是 play 屏）与开场不行', () => {
  for (const name of ['menu', 'select', 'results']) assert.equal(autoPresentAllowedFor(name, true), true, name)
  for (const name of ['play', 'intro', 'anything-else']) assert.equal(autoPresentAllowedFor(name, true), false, name)
})

test('列表已关闭就不跳：任何屏幕都是 false（只留「导入完成，点击查看」通知，不把看结算页的人拽走）', () => {
  for (const name of ['menu', 'select', 'results', 'play', 'intro']) assert.equal(autoPresentAllowedFor(name, false), false, name)
})

test('一批下完、列表开着、不在游玩：写信箱请求（库里的集合 id，不是在线号）', async () => {
  const { presenter, presented } = setup({ lib: { 900001: 'lib-1' } })
  await presenter.onBatchImported(900001)
  assert.deepEqual(presented, [{ id: 'lib-1', keepOverlays: true }])
})

test('自动跳转保留浮层（列表继续开着，用户接着翻、接着下）；点库里已有的卡片收起浮层（官方 PresentBeatmap 先关浮层）', async () => {
  const { presenter, presented } = setup({ lib: { 1: 'lib-1', 2: 'lib-2' } })
  await presenter.onBatchImported(1)
  await presenter.presentLocal(2)
  assert.deepEqual(
    presented.map((p) => [p.id, p.keepOverlays]),
    [['lib-1', true], ['lib-2', false]],
  )
})

test('自动跳转之前先结算这一集的试听（在线号）；点卡片不经这一步（卡片点击随浮层关闭由浮层自己停试听）；没跳成不结算', async () => {
  const { presenter, settled } = setup({ lib: { 7: 'lib-7' } })
  await presenter.presentLocal(7)
  assert.deepEqual(settled, [])
  await presenter.onBatchImported(99) // 库里找不到：不跳，也不碰试听
  assert.deepEqual(settled, [])
  await presenter.onBatchImported(7)
  assert.deepEqual(settled, [7])
})

test('不允许自动跳转（在游玩屏上，或列表已关）：什么都不写（信箱不能留着请求）', async () => {
  const { presenter, presented, lookups } = setup({ allowed: () => false, lib: { 1: 'lib-1' } })
  await presenter.onBatchImported(1)
  assert.deepEqual(presented, [])
  assert.deepEqual(lookups, [])
})

test('查库期间用户开了局：最后一刻再看一次，不写', async () => {
  let allowed = true
  const presented: Presented[] = []
  const presenter = createPresenter({
    canAutoPresent: () => allowed,
    findLibrarySetId: async () => {
      allowed = false
      return 'lib-1'
    },
    settleBeforePresent: () => assert.fail('不跳就不结算试听'),
    present: (id, options) => void presented.push({ id, keepOverlays: options.keepOverlays }),
  })
  await presenter.onBatchImported(1)
  assert.deepEqual(presented, [])
})

test('导入其实没成（库里找不到）：不跳', async () => {
  const { presenter, presented } = setup()
  await presenter.onBatchImported(1)
  assert.deepEqual(presented, [])
})

test('点库里已有的卡片：找到就写请求并返回 true；游玩屏上也照做（用户的明确动作）；找不到返回 false', async () => {
  const { presenter, presented } = setup({ allowed: () => false, lib: { 5: 'lib-5' } })
  assert.equal(await presenter.presentLocal(5), true)
  assert.equal(await presenter.presentLocal(6), false)
  assert.deepEqual(presented, [{ id: 'lib-5', keepOverlays: false }])
})

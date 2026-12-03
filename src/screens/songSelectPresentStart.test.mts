// #87 选歌页「选中即开局」的闩：漫游的 ▶ / Next 经信箱带 `{ beatmapId, start: true }` 过来，选歌页选中那张难度，就绪后开局。
import test from 'node:test'
import assert from 'node:assert/strict'
import { armPresentStart, exactPresentRow, PRESENT_START_LAND_TIMEOUT_MS, stepPresentStart, type PresentStartLatch } from './songSelectPresentStart.ts'

const obs = (o: Partial<{ selectedKey: string | null; canStart: boolean; active: boolean; now: number }> = {}) => ({
  selectedKey: 'a',
  canStart: true,
  active: true,
  now: 0,
  ...o,
})

test('有精确匹配：选中且可以开局时开局一次，闩随即解除', () => {
  const latch = armPresentStart('a', 0)
  const first = stepPresentStart(latch, obs())
  assert.equal(first.start, true)
  assert.equal(first.latch, null)
  assert.deepEqual(stepPresentStart(first.latch, obs()), { latch: null, start: false }, '解除之后不再开局')
})

test('就绪之前（谱面还在读、对话框开着）一直等，就绪那一刻开局', () => {
  let latch: PresentStartLatch | null = armPresentStart('a', 0)
  let step = stepPresentStart(latch, obs({ canStart: false, now: 100 }))
  assert.equal(step.start, false)
  assert.notEqual(step.latch, null)
  latch = step.latch
  step = stepPresentStart(latch, obs({ canStart: false, now: 60_000 }))
  assert.equal(step.start, false, '已经选中的就一直等就绪，不按落地超时撤')
  step = stepPresentStart(step.latch, obs({ canStart: true, now: 60_001 }))
  assert.equal(step.start, true)
})

test('选中还没落到这一行（切模式中）时等着；落地之后用户换了选中就撤销', () => {
  let step = stepPresentStart(armPresentStart('a', 0), obs({ selectedKey: 'other', canStart: true }))
  assert.equal(step.start, false)
  assert.notEqual(step.latch, null, '还没看见过目标被选中：不撤')
  step = stepPresentStart(step.latch, obs({ selectedKey: 'a', canStart: false }))
  assert.equal(step.start, false)
  step = stepPresentStart(step.latch, obs({ selectedKey: 'b', canStart: true }))
  assert.deepEqual(step, { latch: null, start: false }, '用户换了选中：撤销，不开局')
})

test('目标一直没被选中（被筛掉、被删）：超过落地时限就撤销，不留一个挂着的闩过后突然开局', () => {
  const step = stepPresentStart(armPresentStart('a', 0), obs({ selectedKey: 'other', now: PRESENT_START_LAND_TIMEOUT_MS + 1 }))
  assert.deepEqual(step, { latch: null, start: false })
})

test('离开（挂起、退场）就撤销', () => {
  assert.deepEqual(stepPresentStart(armPresentStart('a', 0), obs({ active: false })), { latch: null, start: false })
})

test('没有闩：什么也不做', () => {
  assert.deepEqual(stepPresentStart(null, obs()), { latch: null, start: false })
})

test('exactPresentRow：按在线难度号找；没有号、或号不在这一集里都是 undefined（选歌页退回现有规则，且不开局）', () => {
  const rows = [
    { diff: { beatmapId: 10, mode: 'osu' as const } },
    { diff: { beatmapId: 11, mode: 'mania' as const } },
  ]
  assert.equal(exactPresentRow(rows, 11), rows[1])
  assert.equal(exactPresentRow(rows, 12), undefined)
  assert.equal(exactPresentRow(rows, null), undefined)
  assert.equal(exactPresentRow([{ diff: { beatmapId: 0, mode: 'osu' as const } }], 0), undefined, '0 是「没有在线号」，不当成匹配')
})

test('#87 exactPresentRow：在线难度号找不到（库里那张的 BeatmapID 是 0）时按 md5 认（镜像 checksum = 本地 .osu 原始字节的 md5，已实测）', () => {
  const rows = [
    { diff: { beatmapId: 0, beatmapMd5: 'aaa' } },
    { diff: { beatmapId: 0, beatmapMd5: 'bbb' } },
  ]
  assert.equal(exactPresentRow(rows, 77, 'bbb'), rows[1])
  assert.equal(exactPresentRow(rows, 77, 'ccc'), undefined)
  assert.equal(exactPresentRow(rows, 77, null), undefined)
  assert.equal(exactPresentRow([{ diff: { beatmapId: 0, beatmapMd5: '' } }], null, ''), undefined, '空 md5 不当成匹配')
})

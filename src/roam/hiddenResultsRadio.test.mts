// #87 Q12：隐藏的标签页里打完一局，结算页的音轨放完之后电台接着放下一首；回到前台就作废。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handOffHiddenResultsToRadio, type HiddenResultsRadioDeps } from './hiddenResultsRadio.ts'

function harness(init: { hidden: boolean; track: 'idle' | 'playing' | 'ended' }) {
  let hidden = init.hidden
  let track = init.track
  let onResults = true
  const visible = new Set<() => void>()
  const ended = new Set<() => void>()
  let played = 0
  const deps: HiddenResultsRadioDeps = {
    hidden: () => hidden,
    onVisible(listener) {
      visible.add(listener)
      return () => visible.delete(listener)
    },
    resultsTrack: {
      state: () => track,
      onEnded(listener) {
        ended.add(listener)
        return () => ended.delete(listener)
      },
    },
    stillOnResults: () => onResults,
    playNext: () => played++,
  }
  return {
    deps,
    get played() {
      return played
    },
    get listeners() {
      return visible.size + ended.size
    },
    trackEnds() {
      track = 'ended'
      for (const l of [...ended]) l()
    },
    show() {
      hidden = false
      for (const l of [...visible]) l()
    },
    leaveResults() {
      onResults = false
    },
  }
}

const tick = () => new Promise<void>((resolve) => setImmediate(resolve))

test('标签页不隐藏：什么也不做', async () => {
  const h = harness({ hidden: false, track: 'playing' })
  handOffHiddenResultsToRadio(Promise.resolve(), h.deps)
  await tick()
  h.trackEnds()
  assert.equal(h.played, 0)
  assert.equal(h.listeners, 0)
})

test('隐藏：等会话记完、结算页的音轨放完，电台放下一首（只放一次），监听全部撤掉', async () => {
  const h = harness({ hidden: true, track: 'playing' })
  let record!: () => void
  handOffHiddenResultsToRadio(new Promise<void>((r) => (record = r)), h.deps)
  h.trackEnds() // 会话还没记完：不算
  assert.equal(h.played, 0)
  record()
  await tick()
  assert.equal(h.played, 1, '音轨在记完之前就放完了：记完当场放')
  assert.equal(h.listeners, 0)
})

test('隐藏：音轨还在放时等它放完', async () => {
  const h = harness({ hidden: true, track: 'playing' })
  handOffHiddenResultsToRadio(Promise.resolve(), h.deps)
  await tick()
  assert.equal(h.played, 0)
  h.trackEnds()
  assert.equal(h.played, 1)
  h.trackEnds()
  assert.equal(h.played, 1)
})

test('放完之前回到前台：作废（之后的动作等前台）', async () => {
  const h = harness({ hidden: true, track: 'playing' })
  handOffHiddenResultsToRadio(Promise.resolve(), h.deps)
  await tick()
  h.show()
  h.trackEnds()
  assert.equal(h.played, 0)
  assert.equal(h.listeners, 0)
})

test('已经离开结算页：不放', async () => {
  const h = harness({ hidden: true, track: 'idle' })
  h.leaveResults()
  handOffHiddenResultsToRadio(Promise.resolve(), h.deps)
  await tick()
  assert.equal(h.played, 0)
})

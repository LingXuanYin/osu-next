// `ReplayPlayer` 的接缝测试：用一个记录调用顺序的假 ruleset（不依赖任何具体模式），验证
// "先把 ruleset 推进到帧自己的时刻、再施加输入"这条顺序不变量，以及帧粒度精确推进（不因为外部
// 调用者一次性跳到很远的 `trackTimeMs` 就把中间的帧坍缩掉）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ReplayPlayer } from './player.ts'

interface Call {
  kind: 'advance' | 'input'
  atMs: number
  payload?: unknown
}

function fakeRuleset() {
  const calls: Call[] = []
  let lastAdvanceMs = -Infinity
  return {
    calls,
    ruleset: {
      advance(trackTimeMs: number): void {
        assert.ok(trackTimeMs >= lastAdvanceMs, 'advance() 必须单调不减——回放不支持倒放')
        lastAdvanceMs = trackTimeMs
        calls.push({ kind: 'advance', atMs: trackTimeMs })
      },
    },
    applyInput(action: unknown): void {
      calls.push({ kind: 'input', atMs: (action as { timeMs: number }).timeMs, payload: action })
    },
  }
}

test('单次 advanceTo(now) 内部按帧精确展开：advance(frame1) → input(frame1) → advance(frame2) → input(frame2) → advance(now)', () => {
  const { calls, ruleset, applyInput } = fakeRuleset()
  const frames = [
    { timeMs: 100, action: { timeMs: 100, tag: 'a' } },
    { timeMs: 250, action: { timeMs: 250, tag: 'b' } },
  ]
  const player = new ReplayPlayer(frames, applyInput)

  player.advanceTo(ruleset, 1000) // 一次性跳到很远——不应该把两帧坍缩成一次 advance

  assert.deepEqual(
    calls.map((c) => [c.kind, c.atMs]),
    [
      ['advance', 100],
      ['input', 100],
      ['advance', 250],
      ['input', 250],
      ['advance', 1000],
    ],
  )
  assert.equal((calls[1]!.payload as { tag: string }).tag, 'a')
  assert.equal((calls[3]!.payload as { tag: string }).tag, 'b')
})

test('分批调用 advanceTo 与一次性调用结果等价（同样的顺序 + 同样的到期帧集合）', () => {
  const frames = [
    { timeMs: 100, action: { timeMs: 100 } },
    { timeMs: 250, action: { timeMs: 250 } },
    { timeMs: 400, action: { timeMs: 400 } },
  ]

  const batched = fakeRuleset()
  const player1 = new ReplayPlayer(frames, batched.applyInput)
  player1.advanceTo(batched.ruleset, 1000)

  const incremental = fakeRuleset()
  const player2 = new ReplayPlayer(frames, incremental.applyInput)
  for (let t = 0; t <= 1000; t += 50) player2.advanceTo(incremental.ruleset, t)

  const normalize = (calls: Call[]) => calls.filter((c) => c.kind === 'input').map((c) => c.atMs)
  assert.deepEqual(normalize(incremental.calls), normalize(batched.calls))
})

test('没有帧的空回放：只调用一次 advance(now)，不抛错', () => {
  const { calls, ruleset, applyInput } = fakeRuleset()
  const player = new ReplayPlayer([], applyInput)
  player.advanceTo(ruleset, 500)
  assert.deepEqual(calls, [{ kind: 'advance', atMs: 500 }])
})

/** 与 `fakeRuleset()` 不同：不断言 `advance()` 单调不减——本票的 `seekTo()` 场景就是要驱动
 *  `advanceTo()` 在倒放之后再次以非递增的 `trackTimeMs` 被调用（真实场景里 `ruleset.seekTo()`
 *  已经把倒放这件事单独处理过，`ReplayPlayer` 自己的 `advanceTo()` 契约不变——仍然只在游标
 *  重置后按新游标向前单调推进，这里只是同一个测试进程里复用同一个记录数组）。 */
function rewindableFakeRuleset() {
  const calls: Call[] = []
  return {
    calls,
    ruleset: {
      advance(trackTimeMs: number): void {
        calls.push({ kind: 'advance', atMs: trackTimeMs })
      },
    },
    applyInput(action: unknown): void {
      calls.push({ kind: 'input', atMs: (action as { timeMs: number }).timeMs, payload: action })
    },
  }
}

test('26 号票 seek()：倒放后重置游标，再前进会重新喂 (targetMs, 原游标位置] 区间的帧', () => {
  const { calls, ruleset, applyInput } = rewindableFakeRuleset()
  const frames = [
    { timeMs: 100, action: { timeMs: 100, tag: 'a' } },
    { timeMs: 250, action: { timeMs: 250, tag: 'b' } },
    { timeMs: 400, action: { timeMs: 400, tag: 'c' } },
  ]
  const player = new ReplayPlayer(frames, applyInput)

  player.advanceTo(ruleset, 1000)
  assert.equal(player.isExhausted(), true)
  const inputTagsBeforeSeek = calls.filter((c) => c.kind === 'input').map((c) => (c.payload as { tag: string }).tag)
  assert.deepEqual(inputTagsBeforeSeek, ['a', 'b', 'c'])

  // 倒放到 200（介于 frame a 与 frame b 之间）：调用方此时也会调用 `ruleset.seekTo(200)`——
  // 这里只测 `ReplayPlayer` 自己的游标语义，不需要真的接一个 `ModeRuleset`。
  player.seekTo(200)
  assert.equal(player.isExhausted(), false, '倒放后应该不再"已耗尽"——b/c 需要被重新喂')

  calls.length = 0
  player.advanceTo(ruleset, 1000)
  const inputTagsAfterSeek = calls.filter((c) => c.kind === 'input').map((c) => (c.payload as { tag: string }).tag)
  assert.deepEqual(inputTagsAfterSeek, ['b', 'c'], 'frame a 的时刻 (100) <= targetMs (200)，不应该被重新喂；b/c 应该')
})

test('26 号票 seek()：倒放到早于第一帧的时刻，游标归零，前进时重新喂全部帧', () => {
  const { calls, ruleset, applyInput } = rewindableFakeRuleset()
  const frames = [
    { timeMs: 100, action: { timeMs: 100, tag: 'a' } },
    { timeMs: 250, action: { timeMs: 250, tag: 'b' } },
  ]
  const player = new ReplayPlayer(frames, applyInput)
  player.advanceTo(ruleset, 1000)

  player.seekTo(0)
  calls.length = 0
  player.advanceTo(ruleset, 1000)
  const inputTags = calls.filter((c) => c.kind === 'input').map((c) => (c.payload as { tag: string }).tag)
  assert.deepEqual(inputTags, ['a', 'b'])
})

test('isExhausted() 在最后一帧被喂完之后变真', () => {
  const { ruleset, applyInput } = fakeRuleset()
  const frames = [{ timeMs: 10, action: { timeMs: 10 } }]
  const player = new ReplayPlayer(frames, applyInput)
  assert.equal(player.isExhausted(), false)
  player.advanceTo(ruleset, 5)
  assert.equal(player.isExhausted(), false)
  player.advanceTo(ruleset, 10)
  assert.equal(player.isExhausted(), true)
})

test('frames 对外只读：暴露同一批帧（27-3b 算逐帧时刻表用），类型上是 readonly 数组', () => {
  const frames = [
    { timeMs: 10, action: { timeMs: 10 } },
    { timeMs: 20, action: { timeMs: 20 } },
  ]
  const player = new ReplayPlayer(frames, () => {})
  assert.deepEqual(
    player.frames.map((f) => f.timeMs),
    [10, 20],
  )
  // 类型层检查（tsc -p tsconfig.unit.json 会查这一行）：readonly 数组不能赋给可变数组
  // @ts-expect-error frames 的类型是 readonly 数组，不允许当作可变数组使用
  const mutable: { timeMs: number; action: unknown }[] = player.frames
  assert.equal(mutable.length, 2)
})


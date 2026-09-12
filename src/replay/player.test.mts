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

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeReplay, decodeReplay } from './codec.ts'
import type { Replay } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'

function sampleReplay(): Replay {
  return {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: ['HR', 'DT'],
    frames: [
      { timeMs: 100, action: { kind: 'down', x: 256, y: 192, timeMs: 100 } },
      { timeMs: 100.5, action: { kind: 'up', x: 256, y: 192, timeMs: 100.5 } },
      { timeMs: 1500, action: { kind: 'down', x: 10, y: 20, timeMs: 1500 } },
    ],
  }
}

test('编解码往返无损：字段值与结构逐一相等', () => {
  const original = sampleReplay()
  const decoded = decodeReplay(encodeReplay(original))
  assert.deepEqual(decoded, original)
})

test('往返之后仍然是一份可以直接喂给 ReplayPlayer 的形状（frames 按 timeMs 升序）', () => {
  const decoded = decodeReplay(encodeReplay(sampleReplay()))
  for (let i = 1; i < decoded.frames.length; i++) {
    assert.ok(decoded.frames[i]!.timeMs >= decoded.frames[i - 1]!.timeMs)
  }
})

test('encodeReplay 拒绝非有限数字段（NaN）——JSON.stringify 会把它静默改写成 null，必须在编码前拦截', () => {
  const bad: Replay = {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: [],
    frames: [{ timeMs: Number.NaN, action: { x: 1, y: 1, timeMs: Number.NaN } }],
  }
  assert.throws(() => encodeReplay(bad), /有限数/)
})

test('encodeReplay 拒绝非有限数字段（Infinity）', () => {
  const bad: Replay = {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: [],
    frames: [{ timeMs: 1, action: { x: Number.POSITIVE_INFINITY, timeMs: 1 } }],
  }
  assert.throws(() => encodeReplay(bad), /有限数/)
})

test('decodeReplay 拒绝损坏的 JSON', () => {
  assert.throws(() => decodeReplay('{not json'), /不是合法 JSON/)
})

test('decodeReplay 拒绝不认识的 formatVersion（前向兼容防线，不是静默接受再出错）', () => {
  const text = JSON.stringify({ formatVersion: 999, mode: 'osu', mods: [], frames: [] })
  assert.throws(() => decodeReplay(text), /formatVersion/)
})

test('decodeReplay 拒绝非法 mode', () => {
  const text = JSON.stringify({ formatVersion: REPLAY_FORMAT_VERSION, mode: 'nope', mods: [], frames: [] })
  assert.throws(() => decodeReplay(text), /mode/)
})

test('decodeReplay 拒绝 timeMs 不是升序的 frames', () => {
  const text = JSON.stringify({
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: [],
    frames: [
      { timeMs: 500, action: {} },
      { timeMs: 100, action: {} },
    ],
  })
  assert.throws(() => decodeReplay(text), /升序/)
})

test('decodeReplay 拒绝缺少 action 的帧', () => {
  const text = JSON.stringify({ formatVersion: REPLAY_FORMAT_VERSION, mode: 'osu', mods: [], frames: [{ timeMs: 1 }] })
  assert.throws(() => decodeReplay(text), /frames/)
})

test('序列化文本里不出现任何键位/物理键标识符——"改键后旧回放仍能正确播放"是结构性的，不是行为断言得出的', () => {
  const text = encodeReplay(sampleReplay())
  for (const forbiddenKey of ['keyCode', 'code', 'physicalKey', 'binding']) {
    assert.ok(!text.includes(forbiddenKey), `序列化文本不应包含 "${forbiddenKey}"`)
  }
})

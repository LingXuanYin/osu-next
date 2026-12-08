import { test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeReplay, decodeReplay } from './codec.ts'
import type { Replay } from './types.ts'
import { REPLAY_FORMAT_VERSION } from './types.ts'
import {
  defaultModSettings,
  deserializeSelectedModSettings,
  serializeSelectedModSettings,
  settingsOfSelected,
  withSelectedModSetting,
} from '../mods/modSettings.ts'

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
  assert.throws(() => encodeReplay(bad), /finite number/)
})

test('encodeReplay 拒绝非有限数字段（Infinity）', () => {
  const bad: Replay = {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: [],
    frames: [{ timeMs: 1, action: { x: Number.POSITIVE_INFINITY, timeMs: 1 } }],
  }
  assert.throws(() => encodeReplay(bad), /finite number/)
})

test('decodeReplay 拒绝损坏的 JSON', () => {
  assert.throws(() => decodeReplay('{not json'), /not valid JSON/)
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
  assert.throws(() => decodeReplay(text), /ascending-order/)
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

function sampleWithSettings(): Replay {
  return {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: ['DT', 'AC'],
    modSettings: { DT: { speed_change: 1.25 }, AC: { accuracy_judge_mode: 1 } },
    frames: [{ timeMs: 100, action: { kind: 'down', x: 1, y: 2, timeMs: 100 } }],
  }
}

test('格式 2 带设置值：往返逐字段相等', () => {
  const original = sampleWithSettings()
  assert.deepEqual(decodeReplay(encodeReplay(original)), original)
})

test('格式 2 不带设置值：往返后不出现 modSettings 键（缺省 = 全部取默认）', () => {
  const decoded = decodeReplay(encodeReplay(sampleReplay()))
  assert.ok(!('modSettings' in decoded))
  assert.deepEqual(decoded, sampleReplay())
})

test('重放携带：原局设置值 → 线上形状 → 编码 → 解码 → 还原，逐 mod 等于原局的值', () => {
  const selected = withSelectedModSetting('osu', withSelectedModSetting('osu', {}, 'DT', 'speed_change', 1.25), 'AC', 'accuracy_judge_mode', 'standard')
  const replay: Replay = {
    formatVersion: REPLAY_FORMAT_VERSION,
    mode: 'osu',
    mods: ['DT', 'AC'],
    modSettings: serializeSelectedModSettings('osu', ['DT', 'AC'], selected),
    frames: [],
  }
  const restored = deserializeSelectedModSettings('osu', decodeReplay(encodeReplay(replay)).modSettings)
  for (const acronym of ['DT', 'AC']) {
    assert.deepEqual(settingsOfSelected('osu', restored, acronym), settingsOfSelected('osu', selected, acronym), acronym)
  }
  assert.equal(settingsOfSelected('osu', restored, 'DT').speed_change, 1.25)
})

test('格式 1（只有字符串数组的旧回放）照旧能解码，设置取默认', () => {
  const decoded = decodeReplay(JSON.stringify({ formatVersion: 1, mode: 'osu', mods: ['DT', 'AC'], frames: [] }))
  assert.equal(decoded.formatVersion, 1)
  assert.deepEqual(decoded.mods, ['DT', 'AC'])
  const restored = deserializeSelectedModSettings('osu', decoded.modSettings)
  assert.deepEqual(settingsOfSelected('osu', restored, 'DT'), defaultModSettings('osu', 'DT'))
  assert.deepEqual(settingsOfSelected('osu', restored, 'AC'), defaultModSettings('osu', 'AC'))
})

test('格式 1 带 modSettings 的文件被拒绝（格式 1 没有这个字段，出现说明文件被改过）', () => {
  const text = JSON.stringify({ formatVersion: 1, mode: 'osu', mods: [], modSettings: { DT: { speed_change: 1.25 } }, frames: [] })
  assert.throws(() => decodeReplay(text), /modSettings/)
})

test('格式 2 的 modSettings 形状不对（值是字符串）被拒绝', () => {
  const text = JSON.stringify({ formatVersion: REPLAY_FORMAT_VERSION, mode: 'osu', mods: ['DT'], modSettings: { DT: { speed_change: 'fast' } }, frames: [] })
  assert.throws(() => decodeReplay(text), /modSettings/)
})

test('encodeReplay 拒绝格式 1 带 modSettings（写出去解码会被拒绝，所以不让它产生）', () => {
  const bad: Replay = { ...sampleWithSettings(), formatVersion: 1 }
  assert.throws(() => encodeReplay(bad), /modSettings/)
})

test('encodeReplay 拒绝 modSettings 里的非有限数（与 frames 同一道防线）', () => {
  const bad: Replay = { ...sampleWithSettings(), modSettings: { DT: { speed_change: Number.NaN } } }
  assert.throws(() => encodeReplay(bad), /finite number/)
})

// #160：街机模式的回放。

test('#160 街机 id 与 converterVersion 往返不变', () => {
  for (const mode of ['trace', 'dash', 'scanline', 'bounce'] as const) {
    const replay: Replay = {
      formatVersion: REPLAY_FORMAT_VERSION,
      mode,
      mods: ['EZ'],
      converterVersion: 3,
      frames: [
        { timeMs: 1000, action: { kind: 'press', action: 'tap', timeMs: 1000, source: 0 } },
        { timeMs: 1040, action: { kind: 'release', action: 'tap', timeMs: 1040, source: 0 } },
      ],
    }
    assert.deepEqual(decodeReplay(encodeReplay(replay)), replay, mode)
  }
})

test('#160 官方模式的回放解码后没有 converterVersion 键（往返 deepEqual 照旧成立）', () => {
  const decoded = decodeReplay(encodeReplay(sampleReplay()))
  assert.equal('converterVersion' in decoded, false)
})

test('#160 非法模式 id 与非整数 converterVersion 被拒绝', () => {
  for (const mode of ['arcade', 'Trace', 'toString', 4, null]) {
    const text = JSON.stringify({ formatVersion: REPLAY_FORMAT_VERSION, mode, mods: [], frames: [] })
    assert.throws(() => decodeReplay(text), /invalid mode/, String(mode))
  }
  for (const converterVersion of ['1', 1.5, null]) {
    const text = JSON.stringify({ formatVersion: REPLAY_FORMAT_VERSION, mode: 'trace', mods: [], converterVersion, frames: [] })
    assert.throws(() => decodeReplay(text), /converterVersion/, String(converterVersion))
  }
})

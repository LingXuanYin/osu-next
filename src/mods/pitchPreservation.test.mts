import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CONSIDERED_APPROACHES, PITCH_PRESERVATION_STATUS } from './pitchPreservation.ts'

// 23c：状态从「本轮没做」改成「DT / HT 默认走时间伸缩」，仍是退化实现的地方逐条列出。

test('PITCH_PRESERVATION_STATUS：DT / HT 走时间伸缩，仍是退化实现的地方逐条列出（含 WU / WD / AS 的开关）', () => {
  assert.equal(PITCH_PRESERVATION_STATUS.status, 'time-stretch')
  assert.ok(PITCH_PRESERVATION_STATUS.reason.length > 40, '结论必须是实质性的技术说明，不是占位符')
  assert.ok(PITCH_PRESERVATION_STATUS.remainingGaps.length >= 1)
  assert.ok(
    PITCH_PRESERVATION_STATUS.remainingGaps.some((g) => g.includes('WU') && g.includes('WD') && g.includes('AS')),
    'WU / WD / AS 关掉 Adjust pitch 没有做，必须写出来',
  )
})

test('CONSIDERED_APPROACHES：detune + playbackRate 判为不可行（只能一起变），采用的预渲染路线判为可行', () => {
  const detune = CONSIDERED_APPROACHES.find((a) => a.name.includes('detune'))
  assert.ok(detune && !detune.viableWithCurrentClockArchitecture)
  const chosen = CONSIDERED_APPROACHES.filter((a) => a.name.includes('(adopted)'))
  assert.equal(chosen.length, 1)
  assert.ok(chosen[0]!.viableWithCurrentClockArchitecture)
})

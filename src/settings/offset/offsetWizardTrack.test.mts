// 09b 乙段：向导的合成节拍轨。轨是一段 16-bit PCM WAV，每拍一声自合成的点击（`SamplePlayer.ts` 导出的 `metronomeClickSpec`，
// 与 Muted mod 的节拍器同一个音色，不引用官方音效）。期望值是写死的字面量：120 BPM 一拍 500 ms，首拍 2000 ms（留给玩家听清节奏的前导），
// 4 拍预热 + 16 次采样 + 4 拍余量 = 24 拍；点击起点就是拍的时刻，拍与拍之间是纯静音。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildWizardBeatTrack } from './offsetWizardTrack.ts'
import { zeroCrossingHz } from '../../skin/audio/wavSynth.ts'

function parseWav(bytes: ArrayBuffer): { sampleRate: number; bits: number; channels: number; samples: Int16Array } {
  const view = new DataView(bytes)
  const tag = (offset: number): string => String.fromCharCode(...new Uint8Array(bytes, offset, 4))
  assert.equal(tag(0), 'RIFF')
  assert.equal(tag(8), 'WAVE')
  assert.equal(tag(36), 'data')
  const dataSize = view.getUint32(40, true)
  assert.equal(bytes.byteLength, 44 + dataSize, 'RIFF 容器长度与 data 块一致')
  const samples = new Int16Array(dataSize / 2)
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(44 + i * 2, true)
  return { sampleRate: view.getUint32(24, true), bits: view.getUint16(34, true), channels: view.getUint16(22, true), samples }
}

const track = buildWizardBeatTrack()
const wav = parseWav(track.wavBytes)
const msToSample = (ms: number): number => Math.round((ms / 1000) * wav.sampleRate)
const peakIn = (fromMs: number, toMs: number): number => {
  let peak = 0
  for (let i = msToSample(fromMs); i < msToSample(toMs); i++) peak = Math.max(peak, Math.abs(wav.samples[i] ?? 0))
  return peak
}

test('拍的时刻：24 拍，首拍 2000 ms，间隔 500 ms（120 BPM）', () => {
  assert.equal(track.beatTimesMs.length, 24)
  assert.equal(track.beatTimesMs[0], 2000)
  assert.equal(track.beatTimesMs[23], 2000 + 23 * 500)
  track.beatTimesMs.forEach((t, i) => assert.equal(t, 2000 + i * 500, `第 ${i} 拍`))
})

test('容器：16-bit 单声道 PCM，总长盖住最后一拍的点击再留 500 ms 以上', () => {
  assert.equal(wav.bits, 16)
  assert.equal(wav.channels, 1)
  const lastBeat = 2000 + 23 * 500
  assert.ok(track.durationMs >= lastBeat + 60 + 500, `durationMs=${track.durationMs}`)
  assert.ok(Math.abs((wav.samples.length / wav.sampleRate) * 1000 - track.durationMs) < 1, 'durationMs 与 PCM 长度一致')
})

test('每拍的点击从拍的时刻起（起点之后 5 ms 内就有明显的声音），拍前的静音里没有声音', () => {
  for (const [i, beat] of track.beatTimesMs.entries()) {
    assert.ok(peakIn(beat, beat + 5) > 3000, `第 ${i} 拍起点后 5 ms 内应有声音，峰值 ${peakIn(beat, beat + 5)}`)
    assert.equal(peakIn(beat - 50, beat - 1), 0, `第 ${i} 拍之前 50 ms 应是静音`)
  }
  assert.equal(peakIn(0, 1999), 0, '首拍之前整段前导是静音')
})

test('点击 60 ms 就结束：拍与拍之间 70 ms 之后到下一拍之前是纯静音', () => {
  for (let i = 0; i < track.beatTimesMs.length - 1; i++) {
    const beat = track.beatTimesMs[i]!
    assert.equal(peakIn(beat + 70, beat + 499), 0, `第 ${i} 拍之后的静音段`)
  }
})

test('每 4 拍一个重拍：重拍的音高是其余拍的 2 倍（过零频率约 1200 Hz 对 600 Hz）', () => {
  const hz = (beat: number): number => zeroCrossingHz(wav.samples, wav.sampleRate, beat + 2, beat + 50)
  for (const [i, beat] of track.beatTimesMs.entries()) {
    const expected = i % 4 === 0 ? 1200 : 600
    assert.ok(Math.abs(hz(beat) - expected) < 60, `第 ${i} 拍应约 ${expected} Hz，实际 ${hz(beat)}`)
  }
})

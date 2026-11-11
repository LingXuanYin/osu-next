// 向导的合成节拍轨（09b 乙段）。一段 16-bit 单声道 PCM WAV，每拍一声自合成的点击，经 `AudioClock` 播放——
// 向导测的就是判定读的那条时钟（票面裁定 3：合成节拍轨经 `AudioClock` 播放，按键时刻与判定同一个函数读）。
//
// 音色：`SamplePlayer.ts` 导出的 `metronomeClickSpec`（Muted mod 节拍器的方波「嗒」，60 ms、1200 Hz，自合成，不引用官方音效名）。
// 重拍用它原样，其余拍把频率降到一半（官方 `MetronomeBeat.cs:42`：重拍 Frequency 1、其余 0.5；这里直接合成两个音高，轨里没有重采样）。
// 点击起点就是拍的时刻，拍与拍之间是纯静音，所以「拍的时刻」就是点击的起点（起音 3 ms，起点即可听）。

import { metronomeClickSpec } from '../../audio/SamplePlayer.ts'
import { pcmToWavBytes, SYNTH_SAMPLE_RATE, synthSoundSamples } from '../../skin/audio/wavSynth.ts'
import { WIZARD_BEAT_PERIOD_MS, WIZARD_TARGET_TAPS, WIZARD_WARMUP_BEATS } from './offsetWizard.ts'

/** 首拍的时刻（毫秒）：前导让玩家有时间点「开始」之后进入状态，不计入任何统计。 */
export const WIZARD_FIRST_BEAT_MS = 2000
/** 采样之外多留的拍数：玩家漏拍、晚进入时，仍有机会凑满 16 次有效敲击。 */
export const WIZARD_SPARE_BEATS = 4
/** 每 4 拍一个重拍（4/4）。 */
const BEATS_PER_BAR = 4
/** 最后一拍之后留的静音（毫秒），让末拍的敲击也有读数窗口。 */
const TAIL_MS = 1000

export const WIZARD_TOTAL_BEATS = WIZARD_WARMUP_BEATS + WIZARD_TARGET_TAPS + WIZARD_SPARE_BEATS

export interface WizardBeatTrack {
  /** 完整的 WAV 字节，直接交 `AudioClock.loadTrack`。 */
  readonly wavBytes: ArrayBuffer
  /** 每拍的时刻（轨道毫秒，升序）。 */
  readonly beatTimesMs: readonly number[]
  /** 轨道总长（毫秒）。 */
  readonly durationMs: number
}

export function buildWizardBeatTrack(): WizardBeatTrack {
  const beatTimesMs = Array.from({ length: WIZARD_TOTAL_BEATS }, (_, i) => WIZARD_FIRST_BEAT_MS + i * WIZARD_BEAT_PERIOD_MS)
  const accent = metronomeClickSpec()
  const accentClick = synthSoundSamples(accent)
  const plainClick = synthSoundSamples({ ...accent, layers: accent.layers.map((layer) => ({ ...layer, freqHz: layer.freqHz / 2 })) })

  const durationMs = beatTimesMs[beatTimesMs.length - 1]! + TAIL_MS
  const samples = new Int16Array(Math.round((durationMs / 1000) * SYNTH_SAMPLE_RATE))
  for (const [i, beatMs] of beatTimesMs.entries()) {
    const click = i % BEATS_PER_BAR === 0 ? accentClick : plainClick
    samples.set(click, Math.round((beatMs / 1000) * SYNTH_SAMPLE_RATE))
  }

  const bytes = pcmToWavBytes(samples, SYNTH_SAMPLE_RATE)
  return { wavBytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, beatTimesMs, durationMs }
}

// 失败相关用例共用的谱面夹具（21b-1 第二阶段 a 段）。
// 从 `tests/46a-a11y.spec.ts`（血量归零的 failer）与 `tests/gameplay-rate-wiring.spec.ts`（AC 用的 rate 夹具）搬来，内容照搬不改；
// 两处原 spec 与 `tests/21b-1-fail-overlay.spec.ts` 都从这里引用。

import { zipSync } from 'fflate'
import { synthSoundDataUri } from '../../src/skin/audio/wavSynth.ts'

/** 谱面音轨用的 WAV：`seconds` 秒。名字沿用 46a 的 `silentWav`，实际是音量 0.05 的 440 Hz 正弦。 */
export function silentWav(seconds: number): Uint8Array {
  const dataUri = synthSoundDataUri({ durationMs: seconds * 1000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  return Uint8Array.from(Buffer.from(dataUri.slice('data:audio/wav;base64,'.length), 'base64'))
}

/** 一个会因血量耗尽而失败的谱面：HP 10、12 个圆间隔 400 ms，一个都不点。 */
export function failerOsz(): { name: string; mimeType: string; buffer: Buffer } {
  const objects = Array.from({ length: 12 }, (_, i) => `256,192,${1000 + i * 400},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  const osu = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:46a Failer
TitleUnicode:46a Failer
Artist:46a-agent
ArtistUnicode:46a-agent
Creator:46a-agent
Version:Failer
Tags:
BeatmapID:0
BeatmapSetID:-2

[Difficulty]
HPDrainRate:10
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
  const zipped = zipSync({ '46a-failer.osu': new TextEncoder().encode(osu), 'audio.wav': silentWav(8) })
  return { name: '46a-failer.osz', mimeType: 'application/octet-stream', buffer: Buffer.from(zipped) }
}

export interface CircleFixture {
  x: number
  y: number
  timeMs: number
}

/** OD=0（最宽 Great 半窗 79.5ms）：留出足够容差去主动打偏几毫秒而不掉出 Great 档，
 *  这是 `gameplay-rate-wiring.spec.ts` 里"逐事件 gameplayRate 不同"用例需要的（偏差为 0 时 UR 恒为 0，测不出速率换算）。 */
export function buildRateFixtureOsu(circles: readonly CircleFixture[]): string {
  const objects = circles.map((c, i) => `${c.x},${c.y},${c.timeMs},${i === 0 ? 5 : 1},0,0:0:0:0:`).join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 0
StackLeniency: 0.7

[Metadata]
Title:Rate Wiring Fixture
TitleUnicode:Rate Wiring Fixture
Artist:23b 号票
ArtistUnicode:23b 号票
Creator:23b 号票
Version:RateWiring
Tags:
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:5
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${objects}
`
}

export function buildRateFixtureOsz(circles: readonly CircleFixture[], name: string): Buffer {
  const osuText = buildRateFixtureOsu(circles)
  const wavDataUri = synthSoundDataUri({ durationMs: 6000, layers: [{ waveform: 'sine', freqHz: 440, weight: 1 }], volume: 0.05 })
  const wavBytes = Uint8Array.from(Buffer.from(wavDataUri.slice('data:audio/wav;base64,'.length), 'base64'))
  const zipped = zipSync({ [`${name}.osu`]: new TextEncoder().encode(osuText), 'audio.wav': wavBytes })
  return Buffer.from(zipped)
}

// 测试用的演示谱面：在运行时合成，仓库里不放任何 .osz / 音频二进制。
//
// 四份 .osu 是手写的 16 个物件、120 BPM 的小谱面（mode 0/1/2/3 各一份，
// [Events] 里没有背景行）；`audio.wav` 是同一速度下的确定性拍点音。产品从不加载它们
// （首次启动没有预置谱面），只有单测和 e2e 用来喂导入流程。
//
// 纯函数、不碰 `node:` 模块：单测（node --test）与 Playwright 的 spec 都能直接 import。
// 同一模式连续调用得到逐字节相同的产物：click 由 Math.sin 逐样本算出，zip 的 mtime 固定为本地时间 2026-01-01 00:00，
// 且 zip 里的条目顺序固定。

import { zipSync } from 'fflate'
import { pcmToWavBytes } from '../skin/audio/wavSynth.ts'

export type DemoMode = 'osu' | 'taiko' | 'catch' | 'mania'

export interface DemoOsz {
  /** `suwebo-demo-<mode>.osz` */
  readonly name: string
  readonly mimeType: string
  readonly buffer: Uint8Array
}

const DEMO_OSZ_MIME_TYPE = 'application/x-osu-beatmap-archive'

/** 采样率与总帧数：22 050 Hz × 48 s。 */
const DEMO_SAMPLE_RATE = 22_050
const DEMO_TOTAL_FRAMES = 1_058_400

/** 120 BPM：每 500 ms 一拍，对应谱面里 `0,500,4,...` 的时间线。 */
const BEAT_PERIOD_FRAMES = DEMO_SAMPLE_RATE / 2
const BEATS_PER_BAR = 4
/** 点击声：60 ms 的正弦，指数衰减，3 ms 起音。重拍 1200 Hz，其余 600 Hz。 */
const CLICK_FRAMES = Math.round(DEMO_SAMPLE_RATE * 0.06)
const CLICK_ATTACK_FRAMES = Math.round(DEMO_SAMPLE_RATE * 0.003)
const CLICK_DECAY_RATE = 5 / CLICK_FRAMES
const CLICK_PEAK = 0.5 * 32767

/** 固定的 zip 条目时间（本地时间字段，所以字节不随时区变）。 */
const FIXED_MTIME = new Date(2026, 0, 1, 0, 0, 0)

const TEXT_ENCODER = new TextEncoder()

const OSU_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 0
PreviewTime: -1
Countdown: 0
SampleSet: Normal
StackLeniency: 0.7
Mode: 0
LetterboxInBreaks: 0
WidescreenStoryboard: 0

[Editor]
DistanceSpacing: 1
BeatDivisor: 4
GridSize: 4
TimelineZoom: 1

[Metadata]
Title:su!webo Demo Track — osu!standard
TitleUnicode:su!webo Demo Track — osu!standard
Artist:su!webo project
ArtistUnicode:su!webo project
Creator:su!webo
Version:Easy
Source:
Tags:demo cc0 su!webo placeholder original
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:4
CircleSize:3
OverallDifficulty:4
ApproachRate:4
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
251,232,2000,5,0
189,150,2500,1,0
138,87,3000,1,0
105,74,3500,1,0
96,116,4000,6,0,L|181:227,1,140
113,194,4500,1,0
151,271,5000,1,0
207,311,5500,1,0
270,295,6000,5,0
331,230,6500,1,0
380,148,7000,1,0
410,86,7500,1,0
415,74,8000,6,0,L|379:209,1,140
395,118,8500,1,0
353,196,9000,1,0
296,272,9500,1,0
233,311,10000,5,0
173,293,10500,1,0
126,228,11000,1,0
100,146,11500,1,0
98,85,12000,6,0,L|16:138,1,140
122,75,12500,1,0
166,119,13000,1,0
225,198,13500,1,0
288,274,14000,5,0
347,311,14500,1,0
391,292,15000,1,0
414,226,15500,1,0
412,144,16000,6,0,L|291:74,1,140
385,85,16500,1,0
338,75,17000,1,0
278,121,17500,1,0
214,200,18000,5,0
158,275,18500,1,0
116,311,19000,1,0
97,291,19500,1,0
103,225,20000,6,0,L|85:86,1,140
133,142,20500,1,0
182,84,21000,1,0
243,76,21500,1,0
307,123,22000,5,0
362,202,22500,1,0
400,277,23000,1,0
416,312,23500,1,0
406,290,24000,6,0,L|496:191,1,140
373,223,24500,1,0
321,141,25000,1,0
259,83,25500,1,0
197,76,26000,5,0
144,124,26500,1,0
108,204,27000,1,0
96,278,27500,1,0
109,312,28000,6,0,L|248:331,1,140
146,289,28500,1,0
199,221,29000,1,0
262,139,29500,1,0
324,82,30000,5,0
375,77,30500,1,0
407,126,31000,1,0
416,206,31500,1,0
399,280,32000,6,0,L|468:368,1,140
360,312,32500,1,0
304,288,33000,1,0
241,219,33500,1,0
180,137,34000,5,0
131,81,34500,1,0
102,78,35000,1,0
97,128,35500,1,0
118,208,36000,6,0,L|64:337,1,140
160,281,36500,1,0
217,312,37000,1,0
281,287,37500,1,0
340,217,38000,5,0
387,135,38500,1,0
412,80,39000,1,0
413,78,39500,1,0
389,129,40000,6,0,L|254:165,1,140
345,210,40500,1,0
286,282,41000,1,0
222,312,41500,1,0
164,285,42000,5,0
120,215,42500,1,0
98,133,43000,1,0
101,80,43500,1,0
`

const TAIKO_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 0
PreviewTime: -1
Countdown: 0
SampleSet: Normal
StackLeniency: 0.7
Mode: 1
LetterboxInBreaks: 0
WidescreenStoryboard: 0

[Editor]
DistanceSpacing: 1
BeatDivisor: 4
GridSize: 4
TimelineZoom: 1

[Metadata]
Title:su!webo Demo Track — Taiko
TitleUnicode:su!webo Demo Track — Taiko
Artist:su!webo project
ArtistUnicode:su!webo project
Creator:su!webo
Version:Easy
Source:
Tags:demo cc0 su!webo placeholder original
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:4
CircleSize:4
OverallDifficulty:4
ApproachRate:4
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
256,192,2000,5,0
256,192,2500,1,0
256,192,3000,1,2
256,192,3500,1,0
256,192,4000,1,0
256,192,4500,1,2
256,192,5000,1,2
256,192,5500,1,0
256,192,6000,2,0,L|300:192,1,280
256,192,6500,1,0
256,192,7000,1,2
256,192,7500,1,0
256,192,8000,1,0
256,192,8500,1,2
256,192,9000,1,2
256,192,9500,1,0
256,192,10000,5,0
256,192,10500,1,0
256,192,11000,1,2
256,192,11500,1,0
256,192,12000,1,0
256,192,12500,1,2
256,192,13000,1,2
256,192,13500,1,0
256,192,14000,2,0,L|300:192,1,280
256,192,14500,1,0
256,192,15000,1,2
256,192,15500,1,0
256,192,16000,1,0
256,192,16500,1,2
256,192,17000,1,2
256,192,17500,1,0
256,192,18000,5,0
256,192,18500,1,0
256,192,19000,1,2
256,192,19500,1,0
256,192,20000,1,0
256,192,20500,1,2
256,192,21000,1,2
256,192,21500,1,0
256,192,22000,2,0,L|300:192,1,280
256,192,22500,1,0
256,192,23000,1,2
256,192,23500,1,0
256,192,24000,1,0
256,192,24500,1,2
256,192,25000,1,2
256,192,25500,1,0
256,192,26000,5,0
256,192,26500,1,0
256,192,27000,1,2
256,192,27500,1,0
256,192,28000,1,0
256,192,28500,1,2
256,192,29000,1,2
256,192,29500,1,0
256,192,30000,2,0,L|300:192,1,280
256,192,30500,1,0
256,192,31000,1,2
256,192,31500,1,0
256,192,32000,1,0
256,192,32500,1,2
256,192,33000,1,2
256,192,33500,1,0
256,192,34000,5,0
256,192,34500,1,0
256,192,35000,1,2
256,192,35500,1,0
256,192,36000,1,0
256,192,36500,1,2
256,192,37000,1,2
256,192,37500,1,0
256,192,38000,2,0,L|300:192,1,280
256,192,38500,1,0
256,192,39000,1,2
256,192,39500,1,0
256,192,40000,1,0
256,192,40500,1,2
256,192,41000,1,2
256,192,41500,1,0
256,192,42000,5,0
256,192,42500,1,0
256,192,43000,1,2
256,192,43500,1,0
256,192,44000,1,0
256,192,44500,1,2
256,192,45000,1,2
256,192,45500,1,0
`

const CATCH_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 0
PreviewTime: -1
Countdown: 0
SampleSet: Normal
StackLeniency: 0.7
Mode: 2
LetterboxInBreaks: 0
WidescreenStoryboard: 0

[Editor]
DistanceSpacing: 1
BeatDivisor: 4
GridSize: 4
TimelineZoom: 1

[Metadata]
Title:su!webo Demo Track — Catch
TitleUnicode:su!webo Demo Track — Catch
Artist:su!webo project
ArtistUnicode:su!webo project
Creator:su!webo
Version:Easy
Source:
Tags:demo cc0 su!webo placeholder original
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:4
CircleSize:4
OverallDifficulty:4
ApproachRate:4
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
442,192,2000,5,0
455,192,2500,1,0
451,192,3000,1,0
429,192,3500,1,0
391,192,4000,6,0,L|480:192,1,89
341,192,4500,1,0
284,192,5000,1,0
224,192,5500,1,0
167,192,6000,5,0
118,192,6500,1,0
82,192,7000,1,0
60,192,7500,1,0
57,192,8000,6,0,L|177:192,1,120
71,192,8500,1,0
101,192,9000,1,0
146,192,9500,1,0
200,192,10000,5,0
259,192,10500,1,0
318,192,11000,1,0
372,192,11500,1,0
415,192,12000,6,0,L|480:192,1,65
444,192,12500,1,0
456,192,13000,1,0
450,192,13500,1,0
427,192,14000,5,0
389,192,14500,1,0
338,192,15000,1,0
281,192,15500,1,0
221,192,16000,6,0,L|341:192,1,120
164,192,16500,1,0
116,192,17000,1,0
80,192,17500,1,0
60,192,18000,5,0
57,192,18500,1,0
72,192,19000,1,0
104,192,19500,1,0
149,192,20000,6,0,L|269:192,1,120
203,192,20500,1,0
263,192,21000,1,0
321,192,21500,1,0
374,192,22000,5,0
417,192,22500,1,0
445,192,23000,1,0
456,192,23500,1,0
449,192,24000,6,0,L|480:192,1,31
425,192,24500,1,0
386,192,25000,1,0
335,192,25500,1,0
278,192,26000,5,0
218,192,26500,1,0
162,192,27000,1,0
114,192,27500,1,0
78,192,28000,6,0,L|198:192,1,120
59,192,28500,1,0
57,192,29000,1,0
73,192,29500,1,0
106,192,30000,5,0
152,192,30500,1,0
207,192,31000,1,0
266,192,31500,1,0
325,192,32000,6,0,L|445:192,1,120
377,192,32500,1,0
419,192,33000,1,0
446,192,33500,1,0
456,192,34000,5,0
448,192,34500,1,0
423,192,35000,1,0
383,192,35500,1,0
332,192,36000,6,0,L|452:192,1,120
274,192,36500,1,0
215,192,37000,1,0
159,192,37500,1,0
111,192,38000,5,0
77,192,38500,1,0
59,192,39000,1,0
58,192,39500,1,0
75,192,40000,6,0,L|195:192,1,120
108,192,40500,1,0
154,192,41000,1,0
210,192,41500,1,0
269,192,42000,5,0
328,192,42500,1,0
380,192,43000,1,0
421,192,43500,1,0
`

const MANIA_TEXT = `osu file format v14

[General]
AudioFilename: audio.wav
AudioLeadIn: 0
PreviewTime: -1
Countdown: 0
SampleSet: Normal
StackLeniency: 0.7
Mode: 3
LetterboxInBreaks: 0
WidescreenStoryboard: 0

[Editor]
DistanceSpacing: 1
BeatDivisor: 4
GridSize: 4
TimelineZoom: 1

[Metadata]
Title:su!webo Demo Track — Mania
TitleUnicode:su!webo Demo Track — Mania
Artist:su!webo project
ArtistUnicode:su!webo project
Creator:su!webo
Version:Easy
Source:
Tags:demo cc0 su!webo placeholder original
BeatmapID:0
BeatmapSetID:-1

[Difficulty]
HPDrainRate:4
CircleSize:4
OverallDifficulty:4
ApproachRate:4
SliderMultiplier:1.4
SliderTickRate:1

[Events]

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
64,192,2000,5,0
192,192,2500,1,0
320,192,3000,1,0
448,192,3500,1,0
320,192,4000,1,0
192,192,4500,1,0
64,192,5000,1,0
192,192,5500,1,0
320,192,6000,132,0,6500:0:0:0:0:
448,192,6500,1,0
320,192,7000,1,0
192,192,7500,1,0
64,192,8000,1,0
192,192,8500,1,0
320,192,9000,1,0
448,192,9500,1,0
320,192,10000,5,0
192,192,10500,1,0
64,192,11000,1,0
192,192,11500,1,0
320,192,12000,1,0
448,192,12500,1,0
320,192,13000,1,0
192,192,13500,1,0
64,192,14000,132,0,14500:0:0:0:0:
192,192,14500,1,0
320,192,15000,1,0
448,192,15500,1,0
320,192,16000,1,0
192,192,16500,1,0
64,192,17000,1,0
192,192,17500,1,0
320,192,18000,5,0
448,192,18500,1,0
320,192,19000,1,0
192,192,19500,1,0
64,192,20000,1,0
192,192,20500,1,0
320,192,21000,1,0
448,192,21500,1,0
320,192,22000,132,0,22500:0:0:0:0:
192,192,22500,1,0
64,192,23000,1,0
192,192,23500,1,0
320,192,24000,1,0
448,192,24500,1,0
320,192,25000,1,0
192,192,25500,1,0
64,192,26000,5,0
192,192,26500,1,0
320,192,27000,1,0
448,192,27500,1,0
320,192,28000,1,0
192,192,28500,1,0
64,192,29000,1,0
192,192,29500,1,0
320,192,30000,132,0,30500:0:0:0:0:
448,192,30500,1,0
320,192,31000,1,0
192,192,31500,1,0
64,192,32000,1,0
192,192,32500,1,0
320,192,33000,1,0
448,192,33500,1,0
320,192,34000,5,0
192,192,34500,1,0
64,192,35000,1,0
192,192,35500,1,0
320,192,36000,1,0
448,192,36500,1,0
320,192,37000,1,0
192,192,37500,1,0
64,192,38000,132,0,38500:0:0:0:0:
192,192,38500,1,0
320,192,39000,1,0
448,192,39500,1,0
320,192,40000,1,0
192,192,40500,1,0
64,192,41000,1,0
192,192,41500,1,0
320,192,42000,5,0
448,192,42500,1,0
320,192,43000,1,0
192,192,43500,1,0
64,192,44000,1,0
192,192,44500,1,0
320,192,45000,1,0
448,192,45500,1,0
`

const OSU_TEXTS: Readonly<Record<DemoMode, string>> = {
  osu: OSU_TEXT,
  taiko: TAIKO_TEXT,
  catch: CATCH_TEXT,
  mania: MANIA_TEXT,
}

/** 对应模式的 .osu 原文。 */
export function demoOsuText(mode: DemoMode): string {
  return OSU_TEXTS[mode]
}

/** 48 s 的 120 BPM 拍点音（16-bit 单声道 PCM WAV 字节）。 */
export function demoWavBytes(): Uint8Array {
  const samples = new Int16Array(DEMO_TOTAL_FRAMES)
  for (let beat = 0; beat * BEAT_PERIOD_FRAMES < DEMO_TOTAL_FRAMES; beat++) {
    const start = beat * BEAT_PERIOD_FRAMES
    const freqHz = beat % BEATS_PER_BAR === 0 ? 1200 : 600
    const frames = Math.min(CLICK_FRAMES, DEMO_TOTAL_FRAMES - start)
    for (let i = 0; i < frames; i++) {
      const envelope = Math.exp(-CLICK_DECAY_RATE * i) * Math.min(1, i / CLICK_ATTACK_FRAMES)
      samples[start + i] = Math.round(CLICK_PEAK * envelope * Math.sin((2 * Math.PI * freqHz * i) / DEMO_SAMPLE_RATE))
    }
  }
  return pcmToWavBytes(samples, DEMO_SAMPLE_RATE)
}

/** 一个模式的演示 .osz：`<mode>.osu` + `audio.wav`。 */
export function demoOsz(mode: DemoMode): DemoOsz {
  const buffer = zipSync(
    {
      [`${mode}.osu`]: TEXT_ENCODER.encode(demoOsuText(mode)),
      'audio.wav': demoWavBytes(),
    },
    { level: 6, mtime: FIXED_MTIME },
  )
  return { name: `suwebo-demo-${mode}.osz`, mimeType: DEMO_OSZ_MIME_TYPE, buffer }
}

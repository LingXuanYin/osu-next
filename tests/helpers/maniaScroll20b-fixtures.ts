// 20b 的夹具（纯 node：只依赖 `visibility22h4-fixtures.ts`，不依赖 Playwright）。
// 单独成文件的原因同 `visibility22h4-fixtures.ts`：视觉循环脚本（`.tmp/20b-shots/*.tmp.mjs`，由 `tools/local/shot.mjs` 跑）与端到端 spec 引用同一份夹具。

import { buildOsz22h4 } from './visibility22h4-fixtures.ts'

/** 谱面音频长度：比最晚的读数 / seek 时刻（15000）长。 */
export const AUDIO_MS = 26000

/** 4K，一条 timing point（500 ms 一拍）。HP 0：整局漏接也不会失败。 */
export const NOTE = {
  /** 列 0 的单点，1/4 拍（除数 4）。 */
  tapBlue: 1125,
  /** 列 1 的单点，1/2 拍（除数 2）。 */
  tapRed: 1250,
  /** 列 0 的长条（高光采样用）：头 3250（1/2 拍），尾 6250。 */
  longHeadMs: 3250,
  longTailMs: 6250,
  /** 列 2 的短长条（位置与符号用）：头 8250（1/2 拍 → 红），尾 8625（距 8500 是 1/4 拍 → 蓝）。 */
  shortHeadMs: 8250,
  shortTailMs: 8625,
  /** 末尾的远端音符，让谱面不在用例中途结束。 */
  end: 40000,
} as const

function osuText(): string {
  const lines = [
    `64,192,${NOTE.tapBlue},1,0,0:0:0:0:`,
    `192,192,${NOTE.tapRed},1,0,0:0:0:0:`,
    `64,192,${NOTE.longHeadMs},128,0,${NOTE.longTailMs}:0:0:0:0:`,
    `320,192,${NOTE.shortHeadMs},128,0,${NOTE.shortTailMs}:0:0:0:0:`,
    `448,192,${NOTE.end},1,0,0:0:0:0:`,
  ].join('\n')
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3
StackLeniency: 0

[Metadata]
Title:20b scroll
TitleUnicode:20b scroll
Artist:20b
ArtistUnicode:20b
Creator:20b
Version:Fixture
Tags:
BeatmapID:0
BeatmapSetID:-20201

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0

[HitObjects]
${lines}
`
}

export function buildOsz20b(name: string): Buffer {
  return buildOsz22h4(name, osuText(), AUDIO_MS)
}

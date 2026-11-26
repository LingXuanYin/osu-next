import { zipSync } from 'fflate'
import { encodeWavPcm16Mono } from './wavPcm16.ts'

// 19c 号票：「本局第一次判定发出打击音时的帧停顿」端到端夹具。
//
// C1 形态（`.scratch/rebuild/lane-reports-2026-10-01/diag/timing-report.md`「19c」一节）：音轨是低采样率的静音 WAV，
// 谱面里第一个会发声的判定落在起播后约 3 秒。本文件让「采样率」与「内容」各自可调（A/B 矩阵一次只改一个量），
// 四个模式用同一份几何：第一个物件 `FIRST_OBJECT_MS`，第二个物件放得更晚，这样第一次判定前后的观测窗口
// 内本局仍在进行（单物件谱面判完即结算，卸载会混进窗口里）。

export type HitchMode = 'osu' | 'taiko' | 'catch' | 'mania'
export type HitchTrackContent = 'silence' | 'sine'

/** 第一个物件的名义时刻（谱面时间，ms）。起播从 0 开始（AR9 的 preempt=600，首物件 > 600），所以首次判定在起播后约 3 秒。 */
export const HITCH_FIRST_OBJECT_MS = 3000
/** 第二个物件：窗口（首次判定后 700ms）之外，保证观测窗口内本局仍在进行。 */
export const HITCH_SECOND_OBJECT_MS = 6500
export const HITCH_TRACK_DURATION_MS = 12000

export interface HitchOszOptions {
  mode: HitchMode
  /** 音轨 WAV 头里的采样率。C1 = 8000，C2 = 44100。 */
  trackRateHz: number
  content: HitchTrackContent
  /** 谱面集编号，避免同一浏览器上下文里多次导入撞库。 */
  beatmapSetId: number
  title?: string
  /** 替换默认的两个物件行（`[HitObjects]` 段原样），给自定义采样用例用。 */
  hitObjectLines?: string[]
  /** 额外塞进 `.osz` 的文件（谱面自带采样等）。 */
  extraFiles?: Record<string, Uint8Array>
  /** `[TimingPoints]` 段原样，缺省 `0,500,4,1,0,100,1,0`（normal 库，默认采样是 `normal-hitnormal`）。 */
  timingLine?: string
}

/** 单声道 16bit WAV。`silence` 全 0；`sine` 440Hz、振幅 0.05（与其他夹具的音轨同一档响度）。 */
export function buildHitchTrackWav(rateHz: number, content: HitchTrackContent, durationMs: number): Uint8Array {
  const n = Math.round((rateHz * durationMs) / 1000)
  const pcm = new Float32Array(n)
  if (content === 'sine') for (let i = 0; i < n; i++) pcm[i] = 0.05 * Math.sin((2 * Math.PI * 440 * i) / rateHz)
  return encodeWavPcm16Mono(pcm, rateHz)
}

/** 各模式在 `time` 处放一个最简单的物件：osu/catch 在屏幕中央，taiko 是 don（centre），mania 是 4K 第 0 列。 */
export function hitchObjectLine(mode: HitchMode, timeMs: number, first: boolean): string {
  switch (mode) {
    case 'osu':
      return `256,192,${timeMs},${first ? 5 : 1},0,0:0:0:0:`
    case 'catch':
      return `256,192,${timeMs},${first ? 5 : 1},0,0:0:0:0:`
    case 'taiko':
      return `256,192,${timeMs},${first ? 5 : 1},0,0:0:0:0:`
    case 'mania':
      return `64,192,${timeMs},1,0,0:0:0:0:`
  }
}

const MODE_NUMBER: Record<HitchMode, number> = { osu: 0, taiko: 1, catch: 2, mania: 3 }

export function buildHitchOsz(opts: HitchOszOptions): Buffer {
  const lines =
    opts.hitObjectLines ??
    [hitchObjectLine(opts.mode, HITCH_FIRST_OBJECT_MS, true), hitchObjectLine(opts.mode, HITCH_SECOND_OBJECT_MS, false)]
  const title = opts.title ?? `19c hitch ${opts.mode}`
  const osuText = `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${MODE_NUMBER[opts.mode]}
StackLeniency: 0.7

[TimingPoints]
${opts.timingLine ?? '0,500,4,1,0,100,1,0'}

[Metadata]
Title:${title}
TitleUnicode:${title}
Artist:19c-agent
ArtistUnicode:19c-agent
Creator:19c-agent
Version:hitch
Tags:
BeatmapID:0
BeatmapSetID:${opts.beatmapSetId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[HitObjects]
${lines.join('\n')}
`
  const files: Record<string, Uint8Array> = {
    'hitch19c.osu': new TextEncoder().encode(osuText),
    'audio.wav': buildHitchTrackWav(opts.trackRateHz, opts.content, HITCH_TRACK_DURATION_MS),
    ...(opts.extraFiles ?? {}),
  }
  return Buffer.from(zipSync(files))
}

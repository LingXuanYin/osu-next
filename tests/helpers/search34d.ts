// 34d 第一阶段的 .osz 夹具：难度可以是 osu 或 mania（songSelect43m 的 oszOf 只会造 osu 难度，mania 的 keys 用例要 Mode: 3）。
// 只给 tests/34d-search-syntax.spec.ts 用；别的 spec 不改它。音频静音 WAV 的写法与 song-select-lastplayed-search.spec.ts 一致。
import { zipSync } from 'fflate'
import { parseBeatmap } from '../../src/beatmap/parser.ts'
import { getDifficultyCalculator } from '../../src/difficulty/registry.ts'
import type { OszFile } from './songSelect43m'

export interface Diff34d {
  readonly version: string
  readonly mode: 'osu' | 'mania'
  /** mania 的键数（写进 CircleSize，无模组时即列数）；osu 忽略。缺省 4。 */
  readonly keys?: number
  /** 物件数，缺省 4。 */
  readonly objects?: number
  /** osu 难度的物件间隔（毫秒），缺省 250。间隔越小星级越高（第二阶段的星级滑块用例要拉开星级）。 */
  readonly spacing?: number
  /** osu 难度的物件在 64 与 448 两列之间来回跳（星级高得多），缺省不跳。 */
  readonly jump?: boolean
}

export interface Set34d {
  readonly key: string
  readonly setId: number
  readonly title: string
  readonly artist: string
  readonly creator: string
  readonly diffs: readonly Diff34d[]
}

function silentWav(): Uint8Array {
  const bytes = new Uint8Array(44 + 100)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, 0x46464952, true)
  view.setUint32(4, bytes.byteLength - 8, true)
  view.setUint32(8, 0x45564157, true)
  view.setUint32(12, 0x20746d66, true)
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 44100, true)
  view.setUint32(28, 44100 * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  view.setUint32(36, 0x61746164, true)
  view.setUint32(40, 100, true)
  return bytes
}

function osuText(set: Set34d, diff: Diff34d): string {
  const mania = diff.mode === 'mania'
  const keys = diff.keys ?? 4
  const count = diff.objects ?? 4
  const spacing = diff.spacing ?? 250
  const lines: string[] = []
  for (let i = 0; i < count; i++) {
    const time = 1000 + i * spacing
    if (mania) {
      // 第 i 个物件落在第 i % keys 列的中心（mania 的列由 x 按 512 宽等分得到）。
      const column = i % keys
      lines.push(`${Math.floor(((column + 0.5) * 512) / keys)},192,${time},1,0,0:0:0:0:`)
    } else if (diff.jump) {
      lines.push(`${i % 2 === 0 ? 64 : 448},${100 + (i % 3) * 80},${time},1,0,0:0:0:0:`)
    } else {
      lines.push(`${100 + (i % 5) * 40},192,${time},1,0,0:0:0:0:`)
    }
  }
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: ${mania ? 3 : 0}

[Metadata]
Title:${set.title}
TitleUnicode:${set.title}
Artist:${set.artist}
ArtistUnicode:${set.artist}
Creator:${set.creator}
Version:${diff.version}
Tags:
BeatmapID:0
BeatmapSetID:${set.setId}

[Difficulty]
HPDrainRate:5
CircleSize:${mania ? keys : 4}
OverallDifficulty:5
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
${lines.join('\n')}
`
}

/** 一个谱面集的 .osz：难度按 `diffs` 的顺序存为 `01-<版本>.osu`、`02-…`。 */
export function buildOsz34d(set: Set34d): OszFile {
  const files: Record<string, Uint8Array> = { 'audio.wav': silentWav() }
  set.diffs.forEach((diff, i) => {
    files[`${String(i + 1).padStart(2, '0')}-${diff.version}.osu`] = new TextEncoder().encode(osuText(set, diff))
  })
  return { name: `${set.key}.osz`, mimeType: 'application/octet-stream', buffer: Buffer.from(zipSync(files)) }
}

/** 夹具里每个 osu 难度的星级（版本名 → 星级）：本文件自己用 `src/difficulty` 的计算器重算，不读页面，作为星级滑块用例的期望来源。 */
export async function starsOf34d(set: Set34d): Promise<Map<string, number>> {
  const calc = getDifficultyCalculator('osu')
  if (!calc) throw new Error('没有 osu 的难度计算器')
  const out = new Map<string, number>()
  for (const diff of set.diffs) {
    if (diff.mode !== 'osu') throw new Error('starsOf34d 只算 osu 难度')
    out.set(diff.version, (await calc.calculate(parseBeatmap(osuText(set, diff)))).starRating)
  }
  return out
}

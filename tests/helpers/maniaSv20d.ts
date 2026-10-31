// 20d 第一段：mania 绿线 SV 端到端 spec 的夹具与读数。
//
// 谱面（4K，HP 0、OD 0 与其它 mania spec 同一写法）：
//   - 红线 500 ms @ 0（SV 1）；绿线 SV 2 @ 10000（beatLength -50）。前半段（< 10000）SV 1，后半段 SV 2。
//   - 音符 A：列 0 @ 8700（前半段，读数时刻 8000、8500，二者都在 10000 之前）。
//   - 音符 B：列 1 @ 11700（后半段，读数时刻 11000、11500，二者都在 10000 之后）。
//   - 其余音符只为让每段都有几个音符（不影响读数）。
//
// 读数：`__owVisibility()` 的 `objects[].y`（`ManiaPlayfieldRenderer.ts:649`，精灵的真实 position.y），
// 其 y 由 `createScrollPositioner(beatmap).positionAt(o.time, trackTimeMs)` 算出（`ManiaPlayfieldRenderer.ts:282, 412`）。
// 同一音符在 [t0, t1] 内的屏上位移 = 该区间倍率的积分 / timeRange；Δt 相同时，|Δy| / Δt 之比 = 两段倍率之比 = 两段 SV 之比。

import { buildOsz22h4 } from './visibility22h4-fixtures.ts'
import type { VisibilitySnapshot } from '../../src/modes/shared/visibilityHook.ts'

/** 绿线 SV 2 从这一刻起（前半段 SV 1、后半段 SV 2）。 */
export const SV_SWITCH_MS = 10000

export const NOTE_A = { column: 0, time: 8700 } as const
export const NOTE_B = { column: 1, time: 11700 } as const

/** 两段各读两次：段 1 的 [8000, 8500]，段 2 的 [11000, 11500]。Δt 都是 500 ms。 */
export const READ_A = [8000, 8500] as const
export const READ_B = [11000, 11500] as const

const tap = (column: number, t: number): string => `${column * 128 + 64},192,${t},1,0,0:0:0:0:` // 4K：x = 128·列 + 64

function maniaSvMapText(setId: number): string {
  const objects = [
    tap(0, 2000),
    tap(1, 3000),
    tap(2, 4000),
    tap(3, 5000),
    tap(NOTE_A.column, NOTE_A.time),
    tap(2, 9200),
    tap(NOTE_B.column, NOTE_B.time),
    tap(3, 12000),
    tap(0, 13000),
    tap(2, 18000),
  ]
  return `osu file format v14

[General]
AudioFilename: audio.wav
Mode: 3
StackLeniency: 0

[Metadata]
Title:20d mania green line SV
TitleUnicode:20d mania green line SV
Artist:20d
ArtistUnicode:20d
Creator:20d
Version:Green line SV
Tags:
BeatmapID:0
BeatmapSetID:${setId}

[Difficulty]
HPDrainRate:0
CircleSize:4
OverallDifficulty:0
ApproachRate:9
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,500,4,1,0,100,1,0
${SV_SWITCH_MS},-50,4,1,0,100,0,0

[HitObjects]
${objects.join('\n')}
`
}

/** 夹具：.osz 与文件名（与 `buildOsz22h4` 同一写法）。 */
export function maniaSvMap(setId: number): { osz: Buffer; name: string } {
  const name = 'fixture-20d-mania-green-line-sv'
  return { osz: buildOsz22h4(name, maniaSvMapText(setId), 22000), name }
}

/**
 * 读某个音符的屏上 y。钩子里找不到它时抛错（前提不成立，不能静默当作 0）。
 * 注意：只读 `kind === 'tap'`，与 `ManiaPlayfieldRenderer.visibilitySnapshot` 的写法一致。
 */
export function noteY(snap: VisibilitySnapshot, column: number, time: number): number {
  const o = snap.objects.find((x) => x.kind === 'tap' && x.column === column && x.time === time)
  if (!o) throw new Error(`前提不成立：钩子里没有 列 ${column}、时刻 ${time} 的 tap（trackTimeMs=${snap.trackTimeMs}）`)
  return o.y
}

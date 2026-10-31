// 18i：鼓棒（滑条）时长用原始长度，照官方 TaikoBeatmapConverter.cs:186（`ExpectedDistance.Value ?? 0`）。
//
// 被测（导出接口）：`convertTaikoBeatmap`（src/modes/taiko/convert.ts）。鼓卷的 `endTime - time` 即鼓棒时长。
// 官方值由 oracle 读出：`src/difficulty/fixtures/oracle/playable-taiko.json` 中原生夹具 `ow-drumroll-raw-length.osu`
// 的 nomod 作业，每个 `DrumRoll` 的 `endTime - startTime`。数字在测试运行时从 JSON 读，测试里不抄任何一个值。
//
// 夹具（src/difficulty/taiko/fixtures/ow-drumroll-raw-length.osu）每根滑条测的情形见其文件头：
//   0 长度缺省；1 末两点重合且长度比路径长；2 长度为 0；3 长度为负数；4 普通滑条（对照）。
// 其中 0、2、3 的官方时长都是 0（距离取 0），1 是 1428，4 是 357。改之前用路径长度（100 px）算，四根都是 357。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { convertTaikoBeatmap } from './convert.ts'

const FIXTURE = fileURLToPath(new URL('../../difficulty/taiko/fixtures/ow-drumroll-raw-length.osu', import.meta.url))
const ORACLE_PLAYABLE = fileURLToPath(new URL('../../difficulty/fixtures/oracle/playable-taiko.json', import.meta.url))

interface OracleDrumRoll {
  readonly type: string
  readonly startTime: number
  readonly endTime: number
}

interface OraclePlayableJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string }[]
  readonly objects: readonly OracleDrumRoll[]
}

/** 官方 nomod 作业里本夹具的鼓卷（按 startTime 排序）。 */
function officialDrumRolls(): readonly OracleDrumRoll[] {
  const doc = JSON.parse(readFileSync(ORACLE_PLAYABLE, 'utf8')) as { jobs: readonly OraclePlayableJob[] }
  const job = doc.jobs.find((j) => j.fixture === 'src/difficulty/taiko/fixtures/ow-drumroll-raw-length.osu' && j.mods.length === 0)
  assert.ok(job, 'oracle 缺少 ow-drumroll-raw-length.osu 的 nomod 作业')
  return job.objects.filter((o) => o.type === 'DrumRoll')
}

test('转谱入口 convertTaikoBeatmap：新夹具每根鼓棒的时长（endTime − time）等于官方 oracle（nomod）', () => {
  const beatmap = parseBeatmap(readFileSync(FIXTURE, 'utf8'), { onWarning: () => {} })
  const converted = convertTaikoBeatmap(beatmap)
  const ours = converted.objects.filter((o) => o.kind === 'drumroll')
  const official = officialDrumRolls()

  assert.equal(ours.length, official.length, '鼓卷个数')
  for (let i = 0; i < official.length; i++) {
    const o = ours[i]
    const f = official[i]
    assert.equal(o.time, f.startTime, `#${i} 鼓卷起点`)
    assert.equal(o.endTime - o.time, f.endTime - f.startTime, `#${i} 鼓棒时长（官方 endTime − startTime）`)
  }
})

// `src/modes/mania/columnTransforms.ts` 的单测。seam 是导出的四个函数：`maniaRandomColumnMap`、`applyManiaRandom`、
// `maniaMirrorColumn`、`applyManiaMirror`。
//
// 置换的期望值来自微软 ExpectedValues 第 0 行（dotnet/runtime v8.0.0，见 dotnetRandom.test.mts），按官方
// `Enumerable.Range(0, n).OrderBy(_ => rng.Next()).ToList()`（ManiaModRandom.cs:26）的语义手工排序得到：
// 键按源序各抽一次，再按键升序、并列按源下标稳定排序（OrderedEnumerable.cs:364-372、:389-399）。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { applyModsToBeatmap } from '../../mods/applyModsToBeatmap.ts'
import { DotNetRandom } from '../../mods/dotnetRandom.ts'
import { applyManiaMirror, applyManiaRandom, maniaMirrorColumn, maniaRandomColumnMap } from './columnTransforms.ts'
import { ManiaRuleset } from './ManiaRuleset.ts'

interface Note {
  readonly kind: 'tap' | 'hold'
  readonly column: number
  readonly time: number
  readonly tag: string
}

/** 只有 `next()` 的桩：按给定序列依次返回，并记录调用次数。 */
function sequenceRng(values: readonly number[]): { next(): number; calls: number } {
  let calls = 0
  return {
    get calls() {
      return calls
    },
    next(): number {
      const v = values[calls]
      calls++
      if (v === undefined) throw new Error('桩 rng 的序列用完了')
      return v
    },
  }
}

test('种子 0、10 列：置换为 [4, 9, 7, 3, 5, 0, 2, 1, 6, 8]（微软 ExpectedValues 第 0 行的前 10 个值排序）', () => {
  assert.deepEqual(maniaRandomColumnMap(10, new DotNetRandom(0)), [4, 9, 7, 3, 5, 0, 2, 1, 6, 8])
})

test('种子 0、4 列：置换为 [3, 0, 2, 1]（前 4 个值 1559595546、1755192844、1649316166、1198642031 的排序）', () => {
  assert.deepEqual(maniaRandomColumnMap(4, new DotNetRandom(0)), [3, 0, 2, 1])
})

test('键按源序各抽一次：n 列抽 n 次，第 i 列用第 i 次的值（OrderedEnumerable.cs:364-372）', () => {
  const rng = sequenceRng([3, 2, 1, 0])
  assert.deepEqual(maniaRandomColumnMap(4, rng), [3, 2, 1, 0])
  assert.equal(rng.calls, 4)
})

test('并列按源下标稳定：键 [2, 1, 2, 1] 得到 [1, 3, 0, 2]（OrderedEnumerable.cs:395-399，index1 - index2）', () => {
  assert.deepEqual(maniaRandomColumnMap(4, sequenceRng([2, 1, 2, 1])), [1, 3, 0, 2])
})

test('全部并列时映射是恒等（稳定排序）', () => {
  assert.deepEqual(maniaRandomColumnMap(6, sequenceRng([5, 5, 5, 5, 5, 5])), [0, 1, 2, 3, 4, 5])
})

test('任意列数与种子下，映射都是 0..n-1 的一个排列（边界：1 列、18 列）', () => {
  for (let n = 1; n <= 18; n++) {
    for (let seed = 0; seed < 20; seed++) {
      const map = maniaRandomColumnMap(n, new DotNetRandom(seed))
      assert.equal(map.length, n)
      assert.deepEqual([...map].sort((a, b) => a - b), Array.from({ length: n }, (_, i) => i), `n=${n} seed=${seed}`)
    }
  }
})

test('同种子映射一致，不同种子不同', () => {
  assert.deepEqual(maniaRandomColumnMap(10, new DotNetRandom(3)), maniaRandomColumnMap(10, new DotNetRandom(3)))
  assert.notDeepEqual(maniaRandomColumnMap(10, new DotNetRandom(0)), maniaRandomColumnMap(10, new DotNetRandom(1)))
})

test('Mirror：新列 = 总列数 - 1 - 旧列（ManiaModMirror.cs:23）；双镜像恒等；1 列时自身镜像', () => {
  assert.deepEqual([0, 1, 2, 3].map((c) => maniaMirrorColumn(c, 4)), [3, 2, 1, 0])
  assert.equal(maniaMirrorColumn(0, 1), 0)
  for (let c = 0; c < 7; c++) assert.equal(maniaMirrorColumn(maniaMirrorColumn(c, 7), 7), c)
})

test('越界列号抛 RangeError（官方 Random 的数组下标会抛异常；这里 Mirror 也不产出越界列）', () => {
  assert.throws(() => maniaMirrorColumn(4, 4), RangeError)
  assert.throws(() => maniaMirrorColumn(-1, 4), RangeError)
  const notes: Note[] = [{ kind: 'tap', column: 4, time: 0, tag: 'x' }]
  assert.throws(() => applyManiaRandom(notes, 4, new DotNetRandom(0)), RangeError)
  assert.throws(() => applyManiaMirror(notes, 4), RangeError)
})

test('applyManiaRandom：每个物件的列换成 map[旧列]，其余字段与顺序不变，入参不被修改', () => {
  const notes: Note[] = Array.from({ length: 10 }, (_, c) => ({ kind: c % 3 === 0 ? 'hold' : 'tap', column: c, time: 1000 + c, tag: `n${c}` }))
  const before = JSON.stringify(notes)
  const out = applyManiaRandom(notes, 10, new DotNetRandom(0))
  assert.deepEqual(out.map((n) => n.column), [4, 9, 7, 3, 5, 0, 2, 1, 6, 8])
  assert.deepEqual(out.map((n) => [n.kind, n.time, n.tag]), notes.map((n) => [n.kind, n.time, n.tag]))
  assert.equal(JSON.stringify(notes), before)
})

test('applyManiaMirror：每个物件的列换成 总列数-1-旧列；长条的一个列号整体移动（HoldNote.Column 传播，HoldNote.cs:56-69）', () => {
  const notes: Note[] = [
    { kind: 'tap', column: 0, time: 100, tag: 'a' },
    { kind: 'hold', column: 1, time: 200, tag: 'b' },
    { kind: 'tap', column: 3, time: 300, tag: 'c' },
  ]
  const out = applyManiaMirror(notes, 4)
  assert.deepEqual(out, [
    { kind: 'tap', column: 3, time: 100, tag: 'a' },
    { kind: 'hold', column: 2, time: 200, tag: 'b' },
    { kind: 'tap', column: 0, time: 300, tag: 'c' },
  ])
})

test('applyManiaRandom 同一种子的结果逐字节相同', () => {
  const notes: Note[] = Array.from({ length: 8 }, (_, c) => ({ kind: 'tap', column: c % 4, time: c, tag: 't' }))
  assert.equal(JSON.stringify(applyManiaRandom(notes, 4, new DotNetRandom(9))), JSON.stringify(applyManiaRandom(notes, 4, new DotNetRandom(9))))
})

// ---------------------------------------------------------------------------------------------------------------- 对照官方 oracle（22f 段 A2）
//
// 期望值来自 `src/mods/fixtures/oracle-22f/playable-mania.json`：pinned-b11b274d 的官方 `ManiaModRandom`（种子经官方 `APIMod` 写进 mod）与
// `ManiaModMirror` 对 ppy 的合成夹具实跑（`node tools/ref/diffcalc-oracle/run.mjs --profile 22f`）。输入是本仓转谱之后的物件（`ManiaRuleset.columnObjects`），
// 列数取 `stageSplit.effectiveTotalColumns`。比对每个物件的列：纯整数，精确相等，没有容差。

interface OracleManiaObject {
  readonly type: 'Note' | 'HoldNote'
  readonly startTime: number
  readonly column: number
}

interface OracleManiaJob {
  readonly fixture: string
  readonly mods: readonly { readonly acronym: string; readonly settings: Record<string, number | boolean | string | null> }[]
  readonly columns: number
  readonly objects: readonly OracleManiaObject[]
}

const maniaOracle = JSON.parse(readFileSync(fileURLToPath(new URL('../../mods/fixtures/oracle-22f/playable-mania.json', import.meta.url)), 'utf8')) as { readonly jobs: readonly OracleManiaJob[] }

function loadManiaColumns(job: OracleManiaJob): { objects: ManiaRuleset['columnObjects']; total: number } {
  const raw = parseBeatmap(readFileSync(fileURLToPath(new URL(job.fixture, new URL('../../../', import.meta.url))), 'utf8'), { onWarning: () => {} })
  const played = applyModsToBeatmap(raw, [])
  const ruleset = new ManiaRuleset()
  ruleset.loadBeatmap(played, { mods: [], rawDifficulty: raw.difficulty })
  return { objects: ruleset.columnObjects, total: ruleset.stageSplit.effectiveTotalColumns }
}

const maniaRandomJobs = maniaOracle.jobs.filter((j) => j.mods.some((m) => m.acronym === 'RD'))
const maniaMirrorJobs = maniaOracle.jobs.filter((j) => j.mods.some((m) => m.acronym === 'MR'))

test('oracle 里有 mania 的 RD 与 MR 作业：四个种子', () => {
  assert.equal(new Set(maniaRandomJobs.map((j) => j.mods[0]!.settings['seed'])).size, 4)
  assert.ok(maniaMirrorJobs.length >= 1)
})

for (const job of maniaRandomJobs) {
  const seed = job.mods.find((m) => m.acronym === 'RD')!.settings['seed'] as number
  test(`mania [RD seed=${seed}]：每个物件的列等于官方（列的置换由 ${job.columns} 次 next() 键排序得到）`, () => {
    const { objects, total } = loadManiaColumns(job)
    assert.equal(total, job.columns, '列数')
    const out = applyManiaRandom(objects, total, new DotNetRandom(seed))
    assert.equal(out.length, job.objects.length, '物件数')
    job.objects.forEach((o, i) => {
      assert.equal(out[i]!.column, o.column, `#${i} 列`)
      assert.equal(out[i]!.kind, o.type === 'Note' ? 'tap' : 'hold', `#${i} 类型`)
    })
    // 前提：置换不是恒等，且确实有物件换了列。
    assert.ok(out.some((u, i) => u.column !== objects[i]!.column), '前提：RD 改了一部分列')
  })
}

for (const job of maniaMirrorJobs) {
  test('mania [MR]：每个物件的列等于官方（总列数 - 1 - 旧列）', () => {
    const { objects, total } = loadManiaColumns(job)
    const out = applyManiaMirror(objects, total)
    assert.equal(out.length, job.objects.length, '物件数')
    job.objects.forEach((o, i) => assert.equal(out[i]!.column, o.column, `#${i} 列`))
    assert.ok(out.some((u, i) => u.column !== objects[i]!.column), '前提：MR 改了一部分列')
  })
}

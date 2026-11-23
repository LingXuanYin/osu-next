// 328：mania 被动判定的游标扫描与整表扫逐位相同。
//
// 同一串谱面与输入下，改前的整表扫由参考实现给出：同一个 ruleset，`passivePass` 换成对全部物件逐个调用 `passiveObject`，
// 不跳前缀、不设上界。循环体是生产代码里的同一份，所以这里检验的是迭代范围本身：游标、上界，以及 seek、装载、释放时的归零。
// 每个检查点比较完整状态（计分与 hitEvents、每列的物件、判定栈里的每一条）。夹具见 `src/modes/passiveScanFixture.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { drive, maniaInputs, maniaScene, snapshotMania, type DrivePlan } from '../passiveScanFixture.mts'
import { ManiaRuleset, type ManiaColumnObject } from './ManiaRuleset.ts'

function load(text: string, mods: string[]): ManiaRuleset {
  const r = new ManiaRuleset()
  r.loadBeatmap(parseBeatmap(text, { onWarning: () => {} }), { mods })
  return r
}

/** 抛错在夹具里记成一行 `THROW@步数: 消息` 并提前结束驱动；两边在同一步抛同样的错也算等价，所以等价比较只覆盖到抛出为止，必须另外断言不抛。 */
const thrown = (snaps: string[]): boolean => snaps.some((s) => s.startsWith('THROW'))

/** 参考：整表扫（见文件头）。 */
function fullScanOf(text: string, mods: string[]): ManiaRuleset {
  const r = load(text, mods)
  const hooks = r as unknown as {
    objects: ManiaColumnObject[]
    passiveObject(o: ManiaColumnObject, trackTimeMs: number): void
    passivePass: (trackTimeMs: number) => void
  }
  hooks.passivePass = (trackTimeMs) => {
    for (const o of hooks.objects) hooks.passiveObject(o, trackTimeMs)
  }
  return r
}

const PLANS: Array<{ name: string; plan: DrivePlan; durationMs: number }> = [
  { name: '顺播 60 fps', plan: { step: 1000 / 60 }, durationMs: 40_000 },
  { name: '顺播 7 ms 步长', plan: { step: 7 }, durationMs: 30_000 },
  { name: '顺播 1 ms 步长', plan: { step: 1 }, durationMs: 10_000 },
  { name: '大跨度前跳', plan: { step: 1000 / 60, jumpEvery: 10, jumpMs: 1500 }, durationMs: 40_000 },
  { name: '回跳后再前进', plan: { step: 1000 / 60, seekAt: 20_000, seekTo: 8_000 }, durationMs: 40_000 },
]

const MODS: string[][] = [[], ['NR'], ['HO'], ['IN'], ['RD'], ['MR'], ['HO', 'NR']]

test('328：mania 游标扫描与整表扫的完整状态逐个检查点相同（五种推进方式，四列与七列，七组 mods，两个谱面种子）', () => {
  let cursorMoved = false
  for (const seed of [1, 2]) {
    for (const cols of [4, 7]) {
      for (const mods of MODS) {
        for (const { name, plan, durationMs } of PLANS) {
          const scene = maniaScene(seed, durationMs, cols)
          const inputs = maniaInputs(scene, seed, durationMs)
          const fast = load(scene.text, mods)
          const fastSnaps = drive(fast, inputs, plan, durationMs, snapshotMania)
          const refSnaps = drive(fullScanOf(scene.text, mods), inputs, plan, durationMs, snapshotMania)
          const label = `${name}（种子 ${seed}，${cols} 列，mods ${mods.join('+') || '无'}）`
          assert.ok(!thrown(fastSnaps), `${label}：驱动中途抛错，比较被截断（331：输入扫除的入栈不得倒序）`)
          assert.equal(fastSnaps.length, refSnaps.length, `${label}：检查点数量不同`)
          const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
          assert.ok(at < 0, `${label}：检查点 ${at} 与整表扫不同`)
          if ((fast as unknown as { passiveScanFrom: number }).passiveScanFrom > 0) cursorMoved = true
        }
      }
    }
  }
  assert.ok(cursorMoved, '游标确实前进过（否则这些用例没有测到游标）')
})

test('328：NR 下短长条（短于 meh 窗）的尾判定与整表扫相同（三个谱面种子，四列与七列，NR 与 HO+NR，五种推进方式）', () => {
  for (const seed of [1, 2, 3]) {
    for (const cols of [4, 7]) {
      for (const mods of [['NR'], ['HO', 'NR']]) {
        for (const { name, plan, durationMs } of PLANS) {
          const scene = maniaScene(seed, durationMs, cols, true)
          const inputs = maniaInputs(scene, seed, durationMs)
          const fastSnaps = drive(load(scene.text, mods), inputs, plan, durationMs, snapshotMania)
          const refSnaps = drive(fullScanOf(scene.text, mods), inputs, plan, durationMs, snapshotMania)
          const label = `${name}（短长条，种子 ${seed}，${cols} 列，mods ${mods.join('+')}）`
          assert.ok(!thrown(fastSnaps), `${label}：驱动中途抛错，比较被截断`)
          assert.equal(fastSnaps.length, refSnaps.length, `${label}：检查点数量不同`)
          const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
          assert.ok(at < 0, `${label}：检查点 ${at} 与整表扫不同`)
        }
      }
    }
  }
})

test('328：同一个实例装第二张谱时游标归零，判定与整表扫参考相同（NR，四列）', () => {
  const durationMs = 40_000
  const plan: DrivePlan = { step: 1000 / 60 }
  const first = maniaScene(3, durationMs, 4)
  const second = maniaScene(4, durationMs, 4)
  const r = load(first.text, ['NR'])
  drive(r, maniaInputs(first, 3, durationMs), plan, durationMs, snapshotMania)
  const cursor = r as unknown as { passiveScanFrom: number }
  assert.ok(cursor.passiveScanFrom > 0, '第一张谱的游标确实前进过（否则这个用例测不到归零）')
  r.loadBeatmap(parseBeatmap(second.text, { onWarning: () => {} }), { mods: ['NR'] })
  assert.equal(cursor.passiveScanFrom, 0, '装载后游标归零')
  const inputs = maniaInputs(second, 4, durationMs)
  const reused = drive(r, inputs, plan, durationMs, snapshotMania)
  assert.ok(!thrown(reused), '装第二张谱后驱动中途抛错，比较被截断')
  const refSnaps = drive(fullScanOf(second.text, ['NR']), inputs, plan, durationMs, snapshotMania)
  assert.equal(reused.length, refSnaps.length, '检查点数量不同')
  const at = reused.findIndex((s, i) => s !== refSnaps[i])
  assert.ok(at < 0, `检查点 ${at} 与整表扫不同`)
})

// 331：NR 下的随机谱（长条、同一时刻的多列）。输入晚于上次推进的实况路径（大跨度前跳）不抛错；往回 seek 再前进后，终态与不回跳的播放逐位相同。
// 步长取 10 ms、回跳点 11990 在网格上，回跳之后的推进与不回跳的播放对齐，比较才有意义。
test('331：随机合成谱（NR、长条、和弦）：实况路径不抛错；往回 seek 再前进后的终态与不回跳的播放相同', () => {
  const durationMs = 20_000
  const jumpPlan: DrivePlan = { step: 1000 / 60, jumpEvery: 10, jumpMs: 1500 }
  for (const seed of [1, 2, 3]) {
    for (const cols of [4, 7]) {
      for (const shortHolds of [false, true]) {
        for (const mods of [['NR'], ['HO', 'NR']]) {
          const scene = maniaScene(seed, durationMs, cols, shortHolds)
          const inputs = maniaInputs(scene, seed, durationMs)
          const label = `种子 ${seed}，${cols} 列，${shortHolds ? '短长条' : '常规长条'}，mods ${mods.join('+')}`
          assert.ok(!thrown(drive(load(scene.text, mods), inputs, jumpPlan, durationMs, snapshotMania)), `${label}：大跨度前跳时抛错`)
          const straight = drive(load(scene.text, mods), inputs, { step: 10 }, durationMs, snapshotMania)
          const seeked = drive(load(scene.text, mods), inputs, { step: 10, seekAt: 12_000, seekTo: 11_990 }, durationMs, snapshotMania)
          assert.ok(!thrown(straight) && !thrown(seeked), `${label}：抛错`)
          assert.equal(seeked[seeked.length - 1], straight[straight.length - 1], `${label}：回跳再前进之后的终态与不回跳的播放不同`)
        }
      }
    }
  }
})

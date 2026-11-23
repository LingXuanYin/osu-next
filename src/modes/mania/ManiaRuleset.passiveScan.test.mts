// 328：mania 被动判定的游标扫描与整表扫逐位相同。
//
// 同一串谱面与输入下，改前的整表扫由参考实现给出：同一个 ruleset，`passivePass` 换成对全部物件逐个调用 `passiveObject`，
// 不跳前缀、不设上界。循环体是生产代码里的同一份，所以这里检验的是迭代范围本身：游标、上界，以及 seek、装载、释放时的归零。
// 每个检查点比较完整状态（计分与 hitEvents、每列的物件、判定栈里的每一条）。夹具见 `src/modes/passiveScanFixture.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { drive, maniaInputs, maniaScene, snapshotMania, type DrivePlan } from '../passiveScanFixture.mts'
import { ManiaRuleset, passiveScanNeedsFullScan, type ManiaColumnObject } from './ManiaRuleset.ts'

type Beatmap = ReturnType<typeof parseBeatmap>

function load(text: string, mods: string[], patch?: (beatmap: Beatmap) => void): ManiaRuleset {
  const r = new ManiaRuleset()
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  patch?.(beatmap)
  r.loadBeatmap(beatmap, { mods })
  return r
}

/** 参考：整表扫（见文件头）。 */
function fullScanOf(text: string, mods: string[], patch?: (beatmap: Beatmap) => void): ManiaRuleset {
  const r = load(text, mods, patch)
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

test('328：按上界比较的量不升序，或长条尾早于头时，判据要求整表扫', () => {
  const tap = (time: number) => ({ kind: 'tap', time }) as unknown as ManiaColumnObject
  const hold = (headTime: number, tailTime: number) => ({ kind: 'hold', headTime, tailTime }) as unknown as ManiaColumnObject
  assert.equal(passiveScanNeedsFullScan([tap(1), hold(1, 50), tap(60)]), false)
  assert.equal(passiveScanNeedsFullScan([tap(10), hold(5, 20)]), true)
  assert.equal(passiveScanNeedsFullScan([hold(1, 0)]), true)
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
          assert.equal(fastSnaps.length, refSnaps.length, `${label}：检查点数量不同`)
          const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
          assert.ok(at < 0, `${label}：检查点 ${at} 与整表扫不同`)
        }
      }
    }
  }
})

test('328：长条尾早于头时走整表扫回退（解析器不会给出这样的谱，这里手工改写解析结果后装载），结果不变', () => {
  const durationMs = 40_000
  const scene = maniaScene(1, durationMs, 4)
  const inputs = maniaInputs(scene, 1, durationMs)
  const plan: DrivePlan = { step: 1000 / 60 }
  const breakHold = (beatmap: Beatmap): void => {
    const hold = beatmap.hitObjects.find((o) => o.kind === 'maniaHold') as { time: number; endTime: number } | undefined
    assert.ok(hold, '谱里有长条')
    hold.endTime = hold.time - 100
  }
  const fast = load(scene.text, [], breakHold)
  const fastSnaps = drive(fast, inputs, plan, durationMs, snapshotMania)
  const refSnaps = drive(fullScanOf(scene.text, [], breakHold), inputs, plan, durationMs, snapshotMania)
  assert.equal((fast as unknown as { passiveFullScan: boolean }).passiveFullScan, true, '改写后应当走回退')
  const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
  assert.ok(fastSnaps.length === refSnaps.length && at < 0, `检查点 ${at} 与整表扫不同`)
})

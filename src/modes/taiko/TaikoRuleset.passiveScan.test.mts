// 328：taiko 被动判定的游标扫描与整表扫逐位相同。
//
// 同一串谱面与输入下，改前的整表扫由参考实现给出：同一个 ruleset，`passivePass` 换成对全部物件逐个调用 `passiveObject`，
// 不跳前缀、不设上界，鼓卷 tick 从第 0 个扫。循环体是生产代码里的同一份，所以这里检验的是迭代范围本身：游标、上界、tick 起点，
// 以及 seek、装载、释放时的归零。每个检查点比较完整状态（计分与 hitEvents、每个物件的判定与各个 `*AtMs` 时刻）。
// 两边共用同一份循环体，所以另有一条不依赖它的断言（`watchExpiredTicks`）：每次 advance 之后，过了判定窗的鼓卷 tick 都已判定。
// 夹具见 `src/modes/passiveScanFixture.mts`。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { drive, snapshotTaiko, taikoInputs, taikoScene, type DrivePlan } from '../passiveScanFixture.mts'
import { TaikoRuleset, passiveScanNeedsFullScan, type TaikoObjectState } from './TaikoRuleset.ts'

type Beatmap = ReturnType<typeof parseBeatmap>

function load(text: string, mods: string[], patch?: (beatmap: Beatmap) => void): TaikoRuleset {
  const r = new TaikoRuleset()
  const beatmap = parseBeatmap(text, { onWarning: () => {} })
  patch?.(beatmap)
  r.loadBeatmap(beatmap, { mods })
  return r
}

/** 参考：整表扫（见文件头）。 */
function fullScanOf(text: string, mods: string[], patch?: (beatmap: Beatmap) => void): TaikoRuleset {
  const r = load(text, mods, patch)
  const hooks = r as unknown as {
    objects: TaikoObjectState[]
    passiveObject(obj: TaikoObjectState, trackTimeMs: number, tickFrom: number): void
    passivePass: (trackTimeMs: number) => void
  }
  hooks.passivePass = (trackTimeMs) => {
    for (const obj of hooks.objects) hooks.passiveObject(obj, trackTimeMs, 0)
  }
  return r
}

/**
 * 不依赖判定函数本身的断言：整表扫参考与游标共用 `passiveObject`，只比对两边会漏掉 tick 循环写早的问题。
 * 每次 `advance(t)` 之后，鼓卷里所有 `t - tick.time > hitWindowMs` 的 tick 都已判定。
 * 成立的前提：`convert.ts` 生成的 tick 按时间严格升序（`t += tickSpacing`，且只在 `tickSpacing > 0` 时生成），
 * `hitWindowMs = tickSpacing / 2 > 0`。返回的是违规记录，空数组为通过。
 */
function watchExpiredTicks(r: TaikoRuleset): string[] {
  const violations: string[] = []
  const hooks = r as unknown as {
    objects: TaikoObjectState[]
    advance(trackTimeMs: number): void
  }
  const advance = hooks.advance.bind(r)
  hooks.advance = (trackTimeMs) => {
    advance(trackTimeMs)
    for (const obj of hooks.objects) {
      if (obj.kind !== 'drumroll') continue
      for (const tick of obj.ticks) {
        if (!tick.judged && trackTimeMs - tick.time > tick.hitWindowMs) {
          violations.push(`advance(${trackTimeMs})：鼓卷 ${obj.time} 的 tick ${tick.time} 已过判定窗仍未判定`)
        }
      }
    }
  }
  return violations
}

const PLANS: Array<{ name: string; plan: DrivePlan; durationMs: number }> = [
  { name: '顺播 60 fps', plan: { step: 1000 / 60 }, durationMs: 60_000 },
  { name: '顺播 7 ms 步长', plan: { step: 7 }, durationMs: 40_000 },
  { name: '顺播 1 ms 步长', plan: { step: 1 }, durationMs: 12_000 },
  { name: '大跨度前跳', plan: { step: 1000 / 60, jumpEvery: 10, jumpMs: 1500 }, durationMs: 60_000 },
  { name: '回跳后再前进', plan: { step: 1000 / 60, seekAt: 30_000, seekTo: 12_000 }, durationMs: 60_000 },
]

test('328：物件表不升序，或非命中物件结束早于开始时，判据要求整表扫', () => {
  const hit = (time: number) => ({ kind: 'hit', time }) as unknown as TaikoObjectState
  const swell = (time: number, endTime: number) => ({ kind: 'swell', time, endTime }) as unknown as TaikoObjectState
  assert.equal(passiveScanNeedsFullScan([hit(1), hit(1), hit(5), swell(9, 20)]), false)
  assert.equal(passiveScanNeedsFullScan([]), false)
  assert.equal(passiveScanNeedsFullScan([hit(5), hit(1)]), true)
  assert.equal(passiveScanNeedsFullScan([hit(1), swell(9, 5)]), true)
})

test('328：taiko 游标扫描与整表扫的完整状态逐个检查点相同（五种推进方式，四组 mods，三个谱面种子）', () => {
  let cursorMoved = false
  for (const seed of [1, 2, 3]) {
    for (const mods of [[], ['SW'], ['RX'], ['RD']]) {
      for (const { name, plan, durationMs } of PLANS) {
        const scene = taikoScene(seed, durationMs)
        const inputs = taikoInputs(scene, seed, durationMs)
        const fast = load(scene.text, mods)
        const expired = watchExpiredTicks(fast)
        const fastSnaps = drive(fast, inputs, plan, durationMs, snapshotTaiko)
        const refSnaps = drive(fullScanOf(scene.text, mods), inputs, plan, durationMs, snapshotTaiko)
        const label = `${name}（种子 ${seed}，mods ${mods.join('+') || '无'}）`
        assert.deepEqual(expired.slice(0, 3), [], `${label}：有过了判定窗的鼓卷 tick 没有在 advance 时判定`)
        assert.equal(fastSnaps.length, refSnaps.length, `${label}：检查点数量不同`)
        const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
        assert.ok(at < 0, `${label}：检查点 ${at} 与整表扫不同`)
        if ((fast as unknown as { passiveScanFrom: number }).passiveScanFrom > 0) cursorMoved = true
      }
    }
  }
  assert.ok(cursorMoved, '游标确实前进过（否则这些用例没有测到游标）')
})

test('328：转盘结束早于开始时走整表扫回退（解析器不会给出这样的谱，这里手工改写解析结果后装载），结果不变', () => {
  const durationMs = 40_000
  const scene = taikoScene(4, durationMs)
  const inputs = taikoInputs(scene, 4, durationMs)
  const plan: DrivePlan = { step: 1000 / 60 }
  const breakSpinner = (beatmap: Beatmap): void => {
    const spinner = beatmap.hitObjects.find((o) => o.kind === 'spinner') as { time: number; endTime: number } | undefined
    assert.ok(spinner, '谱里有转盘')
    spinner.endTime = spinner.time - 300
  }
  const fast = load(scene.text, [], breakSpinner)
  const expired = watchExpiredTicks(fast)
  const fastSnaps = drive(fast, inputs, plan, durationMs, snapshotTaiko)
  const refSnaps = drive(fullScanOf(scene.text, [], breakSpinner), inputs, plan, durationMs, snapshotTaiko)
  assert.equal((fast as unknown as { passiveFullScan: boolean }).passiveFullScan, true, '改写后应当走回退')
  assert.deepEqual(expired.slice(0, 3), [], '走整表扫回退时，有过了判定窗的鼓卷 tick 没有在 advance 时判定')
  const at = fastSnaps.findIndex((s, i) => s !== refSnaps[i])
  assert.ok(fastSnaps.length === refSnaps.length && at < 0, `检查点 ${at} 与整表扫不同`)
})

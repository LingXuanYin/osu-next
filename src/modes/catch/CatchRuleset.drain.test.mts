// 26e 号票：补 26d 复核（reverify-26d，D1/D2）点名的两条 catch 缺红测。两条都是"638/638 全绿
// 但行为实测不等价"——opus 复核跑变异时这两处即使被改坏也没有任何既有测试变红。
//
// D2（N-MEc2，`.tmp/reverify-26d-repro/mec2.mts`）：`CatchRuleset.advance()` 里
// `healthProcessor.updateDrain()` 一旦被放回 `if (dt > 0)` 条件里（即改回 26d 之前的旧写法），
// 一个"先真实 advance() 过至少一次、再前跳 seekTo()"的实例会和 60fps 逐帧播放结果不同——
// 26d catchpath 用于回归。既有的 26d emptylog 测试测不到这条：它用的是"从未 advance() 过"的
// 全新实例，drainLog 两个版本都是空的，落到同一个兜底分支，天然分不出好坏（见 reverify-26d
// 报告 D2 节）。这里复刻 `mec2.mts` 的形状：先 advance() 一次落在 DrainStartTime 之后，再
// seekTo() 前跳,与自己独立构造的 1000/60ms 逐帧播放比较。
//
// D1（N-MDhc，`.tmp/reverify-26d-repro/drainbound.mts` 的 catch 分支）：`seekTo()` 前跳尾巴的
// 分步步长如果从 1000/60ms 改成 1000/30ms，会在 noDrain 边界附近产生与逐帧不同的掉血/判定——
// osu 那侧已经有同形状的 `OsuRuleset.seek.test.mts` "26d drainbound"测试挡住这个变异
// （`SIXTY_FRAME_TIME_MS` 改成 1000/30 会让它变红），但 catch 没有对应测试。这里复刻
// `drainbound.mts` 的 catch 分支：跨 DrainStartTime(1500)/break(2200-5200)/gameplayEndTime(6000)
// 的前跳,与 1000/60ms 逐帧播放比较。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'

const STEP_MS = 1000 / 60

function catchDrainBoundaryBeatmap(): ReturnType<typeof parseBeatmap> {
  // 与 `.tmp/reverify-26d-repro/drainbound.mts` 的 `mapFor(2)` 一致：物件落在 1500（掉血起点）/
  // 1800/2000（起点后不久）/ 5500（break 结束后不久）/ 6000（gameplayEndTime），break 2200-5200。
  return parseBeatmap(
    `osu file format v14

[General]
Mode: 2

[Difficulty]
HPDrainRate:7
CircleSize:4
OverallDifficulty:5
ApproachRate:9

[Events]
2,2200,5200

[TimingPoints]
0,500,4,2,0,50,1,0

[HitObjects]
256,192,1500,1,0,0:0:0:0:
300,192,1800,1,0,0:0:0:0:
200,192,2000,1,0,0:0:0:0:
256,100,5500,1,0,0:0:0:0:
256,300,6000,1,0,0:0:0:0:
`,
    { onWarning: () => {} },
  )
}

function catchDrainSnapshot(ruleset: CatchRuleset) {
  const s = ruleset.getScoreState()
  // health 四舍五入到 1e-9——与本文件其余测试、`OsuRuleset.seek.test.mts` 同款约定：不同运算
  // 路径（弹栈+归并回放 vs 一路线性累加）之间允许 <1e-9 量级的浮点结合律噪声。
  return { score: s.totalScore, combo: s.combo, judged: s.judgedCount, health: Number(s.health.toFixed(9)), hasFailed: s.hasFailed }
}

function framesFrom(from: number, to: number): number[] {
  const out: number[] = []
  for (let t = from; t < to; t += STEP_MS) out.push(t)
  out.push(to)
  return out
}

// ---------------------------------------------------------------------------------------------
// 26e 号票（reverify-26d D1，N-MDhc 变异靶子）：前跳跨 noDrain 边界时，`seekTo()` 内部分步步长
// 必须是 1000/60ms——步长改成 1000/30ms（`.tmp/reverify-26d-repro/drainbound.mts` 里 catch
// `F0=-500 M=1510` 给 `seek hp 1 vs 60fps 0.998848952`，`fwdorder.mts` 里 `3000->6600` 给
// `0.995586 vs 0.993379` 两条都不等价）不会被任何既有测试抓到变红。
// ---------------------------------------------------------------------------------------------
test('seek：前跳跨 noDrain 边界，health/hasFailed/judgedCount 与逐帧 1000/60ms 播放到同一时刻完全一致（26e drainbound，N-MDhc 变异靶子）', () => {
  const beatmap = catchDrainBoundaryBeatmap()
  const START = -500

  for (const F0 of [-500, 1000, 1600, 2300, 5300]) {
    for (const M of [1499, 1510, 2201, 5201.3, 5990, 6010, 7000, 8000]) {
      if (M <= F0) continue

      const pre = framesFrom(START, F0)

      const seeked = new CatchRuleset()
      seeked.loadBeatmap(beatmap)
      for (const t of pre) seeked.advance(t)
      seeked.seekTo(M)
      const afterSeek = catchDrainSnapshot(seeked)

      const fresh = new CatchRuleset()
      fresh.loadBeatmap(beatmap)
      for (const t of pre) fresh.advance(t)
      for (const t of framesFrom(F0, M).slice(1)) fresh.advance(t)
      const freshState = catchDrainSnapshot(fresh)

      assert.deepEqual(afterSeek, freshState, `F0=${F0} M=${M}：前跳后的状态应该与逐帧 1000/60ms 播放一致，实际 ${JSON.stringify(afterSeek)} vs ${JSON.stringify(freshState)}`)
    }
  }
})

// ---------------------------------------------------------------------------------------------
// 26e 号票（reverify-26d D2，N-MEc2 变异靶子）：`CatchRuleset.advance()` 里
// `healthProcessor.updateDrain()` 必须无条件调用，不能挂回 `if (dt > 0)` 条件里——一个已经真实
// advance() 过至少一次（首帧 `dt` 为 0 的窗口已经过去）、再 seekTo() 前跳的实例，如果被挂回
// `dt>0` 分支，`.tmp/reverify-26d-repro/mec2.mts` 实测：`advance(3000)` 后 `seekTo(8000)` 给
// `seek 0.367386324 vs 60fps 0.440974012`。26d emptylog 测试测不到这条,因为它用的是"从未
// advance() 过"的全新实例,两个版本的 drainLog 都是空的,天然落到同一个兜底分支。
// ---------------------------------------------------------------------------------------------
test('seek：已经真实 advance() 过至少一次的实例再前跳 seekTo()，health 与逐帧 1000/60ms 播放一致（26e mec2，N-MEc2 变异靶子）', () => {
  const beatmap = catchDrainBoundaryBeatmap()

  for (const [x, M] of [
    [3000, 8000],
    [1800, 2400],
    [1200, 7000],
  ] as const) {
    const seeked = new CatchRuleset()
    seeked.loadBeatmap(beatmap)
    seeked.advance(x)
    seeked.seekTo(M)
    const afterSeek = catchDrainSnapshot(seeked)

    const fresh = new CatchRuleset()
    fresh.loadBeatmap(beatmap)
    fresh.advance(x)
    for (const t of framesFrom(x, M).slice(1)) fresh.advance(t)
    const freshState = catchDrainSnapshot(fresh)

    assert.deepEqual(afterSeek, freshState, `advance(${x}) 后 seekTo(${M})：应该与逐帧 1000/60ms 播放一致，实际 ${JSON.stringify(afterSeek)} vs ${JSON.stringify(freshState)}`)
  }
})

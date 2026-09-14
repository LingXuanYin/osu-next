// `ModeRuleset` 接缝的直接单元测试（node --test，纯逻辑，不碰 DOM/pixi）——19 号票验收条件
// 「测在 ModeRuleset 这条接缝上：加载谱面 / 推进时间 / 施加输入 / 读取成绩状态 / 释放」在这里落地，
// 结构镜像 `src/modes/osu/OsuRuleset.test.mts`。端到端真实用户流程（导入→选歌→游玩→判定→结算）
// 需要 `registry.ts` 接线（不属于本票文件所有权），本票未能新增对应的 Playwright spec，见最终报告
// "跑不通的照实说"一节。
//
// 26c 号票：本文件没有 osu!/taiko/mania 那种"现场输入：advance(F) 期间产生被动 miss 之后，
// applyInput 收到 timeMs<F 不应该抛错（S1）"用例——catch 的 `applyInput` 只翻转移动/冲刺按下
// 布尔量（`moveLeftPressed`/`moveRightPressed`/`dashPressed`），从不调用 `judgementStack.push()`
// 或 `checkMonotonic()`（判定完全由 `advance()` 里"接盘位置是否覆盖到期物件"被动触发），场景
// 天然不适用，不是遗漏。

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseBeatmap } from '../../beatmap/parser.ts'
import { CatchRuleset } from './CatchRuleset.ts'
import { convertBeatmapToCatchObjects } from './convert.ts'
import { CatchHealthProcessor } from '../../scoring/healthProcessor.ts'
import type { JudgementDescriptor } from '../../scoring/judgementResult.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { ScoreRank } from '../../scoring/rank.ts'
import { PLAYFIELD_WIDTH, BASE_WALK_SPEED, BASE_DASH_SPEED, catchHalfWidth } from './geometry.ts'

function catchBeatmap(hitObjectsBlock: string, hpDrainRate = 5) {
  // v128（lazer 写法）而不是 v14：接盘宽度边界测试需要非整数 x 坐标，v14 会把 x/y 截成整数
  // （`parser.ts` 的 `formatVersion >= FIRST_LAZER_VERSION` 分支），这里只是为了测试精度，
  // 不代表 catch 谱面在生产环境只认 lazer 格式。
  return parseBeatmap(
    `osu file format v128

[General]
Mode: 2
StackLeniency: 0.7

[Difficulty]
HPDrainRate:${hpDrainRate}
CircleSize:5
OverallDifficulty:5
ApproachRate:5
SliderMultiplier:1.4
SliderTickRate:1

[TimingPoints]
0,1000,4,0,0,50,1,0

[HitObjects]
${hitObjectsBlock}
`,
    { onWarning: () => {} },
  )
}

test('完美演奏：接盘停在两个果实的 x 上，全部接住 ⇒ 满连、满准确率', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '256,200,2000,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(1000)
  ruleset.advance(2000)
  ruleset.advance(2500)

  const state = ruleset.getScoreState()
  assert.equal(state.judgedCount, 2)
  assert.equal(state.combo, 2)
  assert.equal(state.highestCombo, 2)
  assert.equal(state.accuracy, 1)
  assert.equal(state.rank, ScoreRank.X)
  assert.equal(state.hasFailed, false)
  assert.equal(ruleset.isComplete(), true)
  for (const o of ruleset.objectStates) assert.equal(o.result, HitResult.Great)

  ruleset.dispose()
  assert.equal(ruleset.objectStates.length, 0)
})

test('命中事件与命中窗口恒为空（纯位置判定，没有时间窗口概念）', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(1000)
  ruleset.advance(1500)
  assert.deepEqual(ruleset.hitEvents, [])
  assert.deepEqual(ruleset.hitWindowsMs, {})
})

test('可捕获宽度边界：刚好落在半宽处命中，多 1px 就漏接', () => {
  const halfWidth = catchHalfWidth(5)
  const edgeX = PLAYFIELD_WIDTH / 2 + halfWidth
  const beyondX = edgeX + 1

  const hitBeatmap = catchBeatmap(`${edgeX},200,1000,1,0,0:0:0:0:`)
  const hitRuleset = new CatchRuleset()
  hitRuleset.loadBeatmap(hitBeatmap)
  hitRuleset.advance(1000)
  assert.equal(hitRuleset.objectStates[0]!.result, HitResult.Great, `edge=${edgeX} 应该命中（halfWidth=${halfWidth}）`)

  const missBeatmap = catchBeatmap(`${beyondX},200,1000,1,0,0:0:0:0:`)
  const missRuleset = new CatchRuleset()
  missRuleset.loadBeatmap(missBeatmap)
  missRuleset.advance(1000)
  assert.equal(missRuleset.objectStates[0]!.result, HitResult.Miss)
})

test('移动速度：按住右键以官方常量走完 dt，冲刺速度是行走速度的两倍', () => {
  const beatmap = catchBeatmap('256,200,1000,1,0,0:0:0:0:')

  const walkRuleset = new CatchRuleset()
  walkRuleset.loadBeatmap(beatmap)
  walkRuleset.advance(0)
  walkRuleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  walkRuleset.advance(100)
  assert.equal(walkRuleset.catcherX, PLAYFIELD_WIDTH / 2 + BASE_WALK_SPEED * 100)

  const dashRuleset = new CatchRuleset()
  dashRuleset.loadBeatmap(beatmap)
  dashRuleset.advance(0)
  dashRuleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 0 })
  dashRuleset.applyInput({ action: 'dash', pressed: true, timeMs: 0 })
  dashRuleset.advance(100)
  assert.equal(dashRuleset.catcherX, PLAYFIELD_WIDTH / 2 + BASE_DASH_SPEED * 100)
  assert.equal(BASE_DASH_SPEED, BASE_WALK_SPEED * 2)
})

test('接盘越界收位：clampCatcherX 把移动钳在 [0, 512] 内', () => {
  const beatmap = catchBeatmap('256,200,1000,1,0,0:0:0:0:')
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(100000) // 足够久，必然撞到左边界
  assert.equal(ruleset.catcherX, 0)
})

test('hyperdash：接住一个必须冲刺才能到达下一个目标的果实后，接盘以加速的越界收位准确到达下一个目标', () => {
  // 与 convert.test.mts「hyperdash 目标」一节同一组数据：0ms/x=0 与 10ms 后/x=400，
  // 常规冲刺速度（1.0px/ms）10ms 只能走 10px，官方判定这必须 hyperdash。
  const beatmap = catchBeatmap(['0,200,1000,1,0,0:0:0:0:', '400,200,1010,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  // 接盘从 256 走到 0 去接第一个果实（给足时间，不依赖 hyperdash）。
  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(1000)
  assert.equal(ruleset.catcherX, 0)
  assert.equal(ruleset.objectStates[0]!.result, HitResult.Great)
  assert.equal(ruleset.isHyperDashing, true, '命中带 hyperDashTarget 的果实后应立即进入 hyperdash 状态')

  // 冲刺方向切到右，越界收位应该让接盘正好落在 400 而不会冲过头，且第二个果实按时被接住。
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 1000 })
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1010)
  assert.equal(ruleset.catcherX, 400, '越界收位应该把接盘精确吸附到 hyperdash 目标位置，不多不少')
  assert.equal(ruleset.objectStates[1]!.result, HitResult.Great)
  assert.equal(ruleset.isHyperDashing, false, '到达目标后 hyperdash 状态应该清除')
})

test('被动掉血：与 11 号票共用的拟合搜索一致——用同样的 topLevelObjects 独立构造一份 CatchHealthProcessor 核对', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '256,200,20000,1,0,0:0:0:0:'].join('\n'))
  const { legacyDrainObjects } = convertBeatmapToCatchObjects(beatmap)

  const descriptors: JudgementDescriptor[] = [
    { maxResult: HitResult.Great, hasHitWindows: false, endTimeMs: 1000, gameplayRate: 1 },
    { maxResult: HitResult.Great, hasHitWindows: false, endTimeMs: 20000, gameplayRate: 1 },
  ]
  const probe = new CatchHealthProcessor(1000, 0)
  probe.addFailVeto(() => false)
  probe.applyBeatmap(descriptors, { hpSetting: 5, topLevelObjects: legacyDrainObjects })

  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(1000) // 接住第一个果实（回一点血，但已经满血所以被封顶，不影响后续对比）
  ruleset.advance(10000) // 停在两个物件之间的空档——只有被动掉血在起作用

  const clamp = (t: number) => Math.min(20000, Math.max(1000, t))
  const expectedHealth = Math.min(1, Math.max(0, 1 - probe.drainRate * (clamp(10000) - clamp(1000))))

  assert.ok(probe.drainRate > 0, '两个相距足够远的物件应该拟合出一个正的掉血速率')
  assert.ok(ruleset.getScoreState().health < 1, '被动掉血应该已经生效，血量低于满血')
  assert.ok(
    Math.abs(ruleset.getScoreState().health - expectedHealth) < 1e-9,
    `实际血量 ${ruleset.getScoreState().health} 应该与独立算出的 ${expectedHealth} 一致（同一份拟合算法、同一组输入）`,
  )
})

// 22b 复核轮：核实方证伪 U9——`src/mods/catchConversionFixtures.test.mts` 只直接调
// `convertBeatmapToCatchObjects(beatmap, { hardRockOffsets: true })`，从不经过
// `CatchRuleset.loadBeatmap`，因此即使把 `CatchRuleset.ts` 里 `mods.includes('HR')` 那一行
// 拔掉（改回 `convertBeatmapToCatchObjects(beatmap)`），全量单测仍然全绿——接线本身没有任何
// 红线保护。这里直接经 `loadBeatmap(beatmap, { mods })` 这条真实入口，对官方全部四份 HR 夹具
// 重新核对 x 序列（`CatchModHardRock.cs:13-16` 的 `HardRockOffsets=true` 只应该在 `mods` 里出现
// `HR` 时生效），并对含 circle 物件的两份夹具（`hardrock-stream`/`right-bound-hr-offset`）额外
// 断言「不传 HR 时接盘看到的 x 序列必须与传 HR 时不同」——如果有人把接线拔掉，nomod 断言仍然
// 绿，但 HR 断言会红（`hardrock-spinner`/`hardrock-repeat-slider` 前面没有 circle，HR 开关本就
// 不改变它们的输出，理由见下方判据前的注释）。
function loadCatchFixtureBeatmap(name: string) {
  const text = readFileSync(fileURLToPath(new URL(`../../mods/fixtures/catch-conversion/${name}.osu`, import.meta.url)), 'utf8')
  return parseBeatmap(text, { onWarning: () => {} })
}

function loadCatchFixtureExpected(name: string): Array<{ StartTime: number; Position: number; HyperDash: boolean }> {
  const text = readFileSync(fileURLToPath(new URL(`../../mods/fixtures/catch-conversion/${name}-expected-conversion.json`, import.meta.url)), 'utf8')
  const parsed = JSON.parse(text) as { Mappings: ReadonlyArray<{ Objects: ReadonlyArray<{ StartTime: number; Position: number; HyperDash: boolean }> }> }
  return parsed.Mappings.flatMap((m) => m.Objects)
}

const LOAD_BEATMAP_HR_FIXTURES = ['hardrock-stream', 'hardrock-repeat-slider', 'hardrock-spinner', 'right-bound-hr-offset']

for (const name of LOAD_BEATMAP_HR_FIXTURES) {
  test(`CatchRuleset.loadBeatmap 真实入口：mods 里有 HR 才会启用位置偏移（拔线即红）：${name}`, () => {
    const beatmap = loadCatchFixtureBeatmap(name)
    const expectedHR = loadCatchFixtureExpected(name)

    const hrRuleset = new CatchRuleset()
    hrRuleset.loadBeatmap(beatmap, { mods: ['HR'], rawDifficulty: beatmap.difficulty })
    const hrX = hrRuleset.objectStates.map((o) => o.x)

    assert.equal(hrX.length, expectedHR.length, `[${name}] HR 物件数不符：got ${hrX.length}, want ${expectedHR.length}`)
    for (let i = 0; i < expectedHR.length; i++) {
      assert.ok(
        Math.abs(hrX[i]! - expectedHR[i]!.Position) <= 3,
        `[loadBeatmap HR][${name}][${i}] x got=${hrX[i]} want=${expectedHR[i]!.Position}（官方 conversion_lenience=3）`,
      )
    }

    const nomodRuleset = new CatchRuleset()
    nomodRuleset.loadBeatmap(beatmap) // 不传 mods ⇒ options undefined，等价 nomod
    const nomodX = nomodRuleset.objectStates.map((o) => o.x)
    assert.equal(nomodX.length, hrX.length)

    // `hardrock-spinner`（单个 spinner，无前置 fruit）与 `hardrock-repeat-slider`（单个
    // slider，无前置 fruit）：`convert.ts:498` 的 `applyHardRockOffset` 只在 fruit（circle）
    // 分支消费随机数（`CatchConvertOptions.hardRockOffsets` 头注释），slider 分支无条件覆写
    // `hrState` 但不额外消费随机数，spinner 分支完全不看 HR——两条夹具里 HR 开关前都没有任何
    // circle 消费过随机数流，所以 HR 与 nomod 序列本就该逐项相同。只在含 circle 物件的
    // `hardrock-stream`/`right-bound-hr-offset` 上要求"必须不同"，避免锁一条编不出官方出处
    // 的假预期。
    const fixturesWithLeadingFruit = new Set(['hardrock-stream', 'right-bound-hr-offset'])
    if (fixturesWithLeadingFruit.has(name)) {
      // nomod 与 HR 的 x 序列必须至少有一项不同（`applyHardRockOffset` 对每个物件都会扰动位置，
      // 且会错位后续随机数流）——这是「接线拔掉后 HR 请求悄悄退化成 nomod」这条真 bug 的直接
      // 判据：拔线后 hrX 会等于 nomodX。
      let anyDiffers = false
      for (let i = 0; i < nomodX.length; i++) {
        if (Math.abs(nomodX[i]! - hrX[i]!) > 1e-9) anyDiffers = true
      }
      assert.ok(anyDiffers, `[${name}] loadBeatmap 不传 HR 与传 HR 得到的接盘 x 序列不应该逐项相同——否则 mods 从未真正传到 convert 这一步`)
    }
  })
}

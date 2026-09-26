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

function catchBeatmap(hitObjectsBlock: string, hpDrainRate = 5, timingPointsBlock = '0,1000,4,0,0,50,1,0') {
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
${timingPointsBlock}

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

// 39c 修复轮 2：接盘动画态——官方 `Catcher.OnNewResult`（`Catcher.cs:214-219`）。
const KIAI_TIMING = ['0,1000,4,0,0,50,1,0', '2000,-100,4,0,0,50,0,1'].join('\n')

test('catcherAnimationState：非 kiai 时段命中 ⇒ idle', () => {
  const beatmap = catchBeatmap('256,200,1000,1,0,0:0:0:0:', 5, KIAI_TIMING)
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.equal(ruleset.catcherAnimationState, 'idle', '初始态就是 idle')
  ruleset.advance(1000)
  assert.equal(ruleset.catcherAnimationState, 'idle')
})

test('catcherAnimationState：kiai 时段（>=2000ms）命中 ⇒ kiai', () => {
  const beatmap = catchBeatmap('256,200,2500,1,0,0:0:0:0:', 5, KIAI_TIMING)
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(2500)
  assert.equal(ruleset.catcherAnimationState, 'kiai')
})

test('catcherAnimationState：fruit 漏接 ⇒ fail；banana 漏接 ⇒ 维持原态不变（官方 else if hitObject is not Banana）', () => {
  // x=511，接盘默认停在 256（playfield 中心），CS5 的可捕获半宽（catchHalfWidth(5)≈42.7）远小于
  // 255，必定漏接。
  const beatmap = catchBeatmap(['511,200,1000,1,0,0:0:0:0:', '256,200,3000,8,0,3800'].join('\n'), 5, KIAI_TIMING)
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(1000)
  assert.equal(ruleset.catcherAnimationState, 'fail', 'fruit 漏接必须触发 fail 态')

  // 转盘香蕉雨（对象类型 8=spinner，3000~3800ms）产出 9 个 x 随机分布在 [0,512) 的香蕉——用
  // `.tmp/39cc-fix2-check-bananas2.mjs` 针对固定的 `CATCH_CONVERT_RNG_SEED=1337` 逐一算过这批
  // 具体的 x 坐标，确认全部 9 个都落在接盘可捕获半宽（42.7px）之外，接盘停在默认中心位置
  // （没有 applyInput）时必定全部漏接——银蕉漏接不该把 fail 态清掉（官方 banana miss 不改
  // CurrentState）才是这条用例真正要测的东西，全部漏接是前提，不是巧合。
  ruleset.advance(4100)
  assert.equal(ruleset.catcherAnimationState, 'fail', 'banana 漏接不应该覆盖已有的 fail 态')
})

test('catcherAnimationState：seekTo() 回退到判定之前，动画态精确复原（走判定栈 undo，同 hyperdash 三兄弟）', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '256,200,2500,1,0,0:0:0:0:'].join('\n'), 5, KIAI_TIMING)
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  ruleset.advance(1000)
  assert.equal(ruleset.catcherAnimationState, 'idle', '第一个 fruit 在非 kiai 时段命中')
  ruleset.advance(2500)
  assert.equal(ruleset.catcherAnimationState, 'kiai', '第二个 fruit 在 kiai 时段命中')

  ruleset.seekTo(1500)
  assert.equal(ruleset.catcherAnimationState, 'idle', '回退到第二次判定之前，应该精确复原成第一次判定后的态（idle），不是硬重置成初始值')

  ruleset.seekTo(2500)
  assert.equal(ruleset.catcherAnimationState, 'kiai', '再前进回原位，应该重新算出 kiai')
})

test('接盘朝向：默认朝右（1），移动方向切换后跟着切换，停止移动/贴边界时保持上一次朝向不回落默认值（官方 CatcherArea.SetCatcherPosition）', () => {
  const beatmap = catchBeatmap('256,200,1000,1,0,0:0:0:0:')
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.equal(ruleset.catcherVisualDirection, 1, '默认朝右（官方 Direction.Right = 1）')

  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(100)
  assert.equal(ruleset.catcherVisualDirection, -1, '往左移动后应该切到朝左')

  // 停在原地（不按键）——朝向应该保持上一次的值，不回落默认的朝右。
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 100 })
  ruleset.advance(200)
  assert.equal(ruleset.catcherVisualDirection, -1, '停止移动时朝向应该保持粘滞，不回落默认值')

  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 200 })
  ruleset.advance(300)
  assert.equal(ruleset.catcherVisualDirection, 1, '往右移动后应该切回朝右')

  // 贴着左边界继续按左键：一路左移到 0（`clampCatcherX` 钳位）的过程中真的发生了位移，朝向会在
  // 途中就切换成朝左（单次大跨度 `advance(100000)` 与分步推进结果相同——这一大步里确实发生了
  // 连续的向左位移，不是"瞬移"）；到达边界之后继续按住左键，位移变成 0，朝向应该保持贴边
  // 那一刻的朝左，不会因为"仍然按着左键"每帧重新判一次而发生任何变化，也不会诡异地跳回默认值。
  ruleset.applyInput({ action: 'moveRight', pressed: false, timeMs: 300 })
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 300 })
  ruleset.advance(100000)
  assert.equal(ruleset.catcherX, 0, '应该已经贴到左边界')
  assert.equal(ruleset.catcherVisualDirection, -1, '一路左移到边界的过程中发生了真实位移，朝向应该已经切到朝左')
  ruleset.advance(100100)
  assert.equal(ruleset.catcherVisualDirection, -1, '贴着边界、位移为 0 时，朝向应该保持粘滞（仍是上一次的朝左），不会凭空跳变')
})

test('接盘朝向：seekTo 回退再前进能正确重放（resyncCatcherPosition 与 moveCatcher 同一条规则）', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '256,200,2000,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(500)
  assert.equal(ruleset.catcherVisualDirection, -1)

  // 转向事件故意晚于要 seek 回去的目标时刻（800 > 500）——`applyInput` 记录的 `deliveredAtMs`
  // 取调用那一刻的 `lastTrackTimeMs`（这里是 800，不是 `timeMs` 参数本身），要先 `advance(800)`
  // 把 `lastTrackTimeMs` 推到 800 再调用，否则会被误记成 500、与要 seek 回去的边界重合，测不出
  // "seek 目标严格早于转向事件"这条边界。
  ruleset.advance(800)
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 800 })
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 800 })
  ruleset.advance(1500)
  assert.equal(ruleset.catcherVisualDirection, 1, '继续前进：800ms 后转向右，1500ms 时应该是朝右')

  // 回退到 500ms（严格早于 800ms 的转向事件）——重放出来的朝向应该跟"当时现场直播"一致，是朝左。
  ruleset.seekTo(500)
  assert.equal(ruleset.catcherVisualDirection, -1, 'seek 回退到 500ms：resyncCatcherPosition 重放应该得到朝左，与现场直播时的值一致')

  // `seekTo` 只负责把状态精确回退到目标时刻，不会替调用方决定"接下来要不要继续按键"——晚于
  // 500ms 的原始按键历史（800ms 那次"松开左、按下右"）已经被 `seekTo` 永久截断
  // （`moveInputLog` 字段头注释"调用方需要重新喂 (从谱面开始, M] 区间的按键历史再 advance() 追
  // 上去"），要恢复朝右必须重新调用一次 `applyInput`，不是"自动记得第一次经过这里时按过什么"。
  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 500 })
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 500 })
  ruleset.advance(600)
  ruleset.advance(900)
  ruleset.advance(1500)
  assert.equal(ruleset.catcherVisualDirection, 1, '前进回 1500ms：重新按右之后应该恢复到与第一次经过这个时刻时相同的朝右')
})

test('hyperdash 变色过渡时间戳：从未切换过时为 null；命中带 hyperDashTarget 的果实那一刻记录下来；同向重复调用不重新起播', () => {
  const beatmap = catchBeatmap(['0,200,1000,1,0,0:0:0:0:', '400,200,1010,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)
  assert.equal(ruleset.hyperDashTransitionStartMs, null, '从未切换过 hyperdash 状态时应该是 null')

  ruleset.advance(0)
  ruleset.applyInput({ action: 'moveLeft', pressed: true, timeMs: 0 })
  ruleset.advance(1000)
  assert.equal(ruleset.isHyperDashing, true)
  assert.equal(ruleset.hyperDashTransitionStartMs, 1000, '进入 hyperdash 的那一刻（这次 judge() 所在的 trackTimeMs）应该被记录')

  ruleset.applyInput({ action: 'moveLeft', pressed: false, timeMs: 1000 })
  ruleset.applyInput({ action: 'moveRight', pressed: true, timeMs: 1000 })
  ruleset.advance(1010)
  assert.equal(ruleset.isHyperDashing, false, '到达目标后 hyperdash 状态清除')
  assert.equal(ruleset.hyperDashTransitionStartMs, 1010, '离开 hyperdash 的那一刻应该重新记录')
})

// 39c 修复轮 7（核实报告第 6 轮复核第 3 节第①条判定"连锁 hyperdash 每一节都闪全白"是生产缺陷）：
// 官方 FadeColour 在已有同名渐变进行中时，新渐变从"当前实际走到的进度"起步，不是恒从端点起步——
// 链式 hyperdash（这里：A 触发 ON，20ms 后 B 因为漏接触发 OFF，中间没跑完 180ms 的渐变预算）应该
// 让 OFF 这一段的起点分数是"A→ON 这一段在被打断那一刻真实走到的分数"，不是恒为 1（旧行为：渲染层
// 会看到从纯 hyperColour 瞬间跳回，这条用例证的是判定核心层的分数本身，不依赖渲染器）。
test('hyperdash 起点分数（链式）：连续两段切换时，第二段的起点分数是第一段被打断那一刻实际走到的进度，不是恒为端点（0/1）', () => {
  // A(256@1000) 命中且带 hyperDashTarget → B(550@1020)：256→550 距离 294、20ms，远超常规速度，
  // 官方转换器会给 A 标 hyperDashTarget。B 本身在接盘可捕获范围之外（接盘保持默认 256 不动，
  // catchHalfWidth(5)≈48.7，550 远在范围外）：B 必然漏接，`judge()` 的 `else` 分支对漏接的
  // fruit/droplet 无条件 `setHyperDashState(1,-1,trackTimeMs)`，在 t=1020 触发 OFF——这是
  // ON 起播仅 20ms 之后，远没跑完 180ms 预算。
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:', '550,200,1020,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  ruleset.advance(1000)
  assert.equal(ruleset.isHyperDashing, true, 'A 带 hyperDashTarget 且被命中，应该立即进入 hyperdash')
  assert.equal(ruleset.hyperDashTransitionStartMs, 1000)
  assert.equal(ruleset.hyperDashTransitionStartFraction, 0, '第一段（从未切换过）的起点分数恒为 0（纯白）')

  ruleset.advance(1020)
  assert.equal(ruleset.objectStates[1]!.result, HitResult.Miss, 'B 应该漏接（接盘没动，B 在可捕获范围外）')
  assert.equal(ruleset.isHyperDashing, false, 'B 漏接触发 setHyperDashState(1,-1)，hyperdash 应该关闭')
  assert.equal(ruleset.hyperDashTransitionStartMs, 1020, '关闭那一刻应该重新记录起始时刻')

  // 手算期望值（不调用被测的 hyperDashFractionAt/hyperDashCatcherTint）：OutQuint(t)=1-(1-t)^5，
  // t=20/180=1/9，(1-1/9)=8/9，(8/9)^5=32768/59049≈0.55492181，OutQuint≈0.44507819——这是
  // A→ON 这一段在 t=1020（被 B 打断那一刻）真实走到的进度，OFF 这一段应该从这个值接着往 0 走。
  const expectedStartFraction = 1 - (8 / 9) ** 5
  assert.ok(
    Math.abs(ruleset.hyperDashTransitionStartFraction - expectedStartFraction) < 1e-9,
    `OFF 这一段的起点分数应该≈${expectedStartFraction.toFixed(8)}（第一段被打断那一刻的真实进度），实际 ${ruleset.hyperDashTransitionStartFraction}`,
  )
  assert.ok(ruleset.hyperDashTransitionStartFraction > 0.01, '不应该是 0（纯白）——第一段已经走了一部分')
  assert.ok(ruleset.hyperDashTransitionStartFraction < 0.99, '不应该是 1（纯 hyperColour）——这正是旧代码的缺陷：恒从端点色起步，会瞬间闪成纯色再往白渐变，而不是从中途色接着走')
})

// 19b 号票：`dashing` getter 暴露官方 `Catcher.Dashing`（`CatcherArea.cs` 的 `OnPressed`/`OnReleased`
// 对 `CatchAction.Dash` 分支直接写入）——Dash 键原始按下状态，供渲染层决定残影生成时机。
test('19b 号票：dashing getter 跟随 dash 键按下/松开状态（Catcher.Dashing 镜像）', () => {
  const beatmap = catchBeatmap(['256,200,1000,1,0,0:0:0:0:'].join('\n'))
  const ruleset = new CatchRuleset()
  ruleset.loadBeatmap(beatmap)

  assert.equal(ruleset.dashing, false, '尚未按下 dash 键时 dashing 应该是 false')
  ruleset.applyInput({ action: 'dash', pressed: true, timeMs: 0 })
  assert.equal(ruleset.dashing, true, 'dash 键按下之后 dashing 应该是 true')
  ruleset.applyInput({ action: 'dash', pressed: false, timeMs: 100 })
  assert.equal(ruleset.dashing, false, 'dash 键松开之后 dashing 应该是 false')

  ruleset.dispose()
})

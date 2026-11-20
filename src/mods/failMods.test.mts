// 22e-2a：失败条件类 mod（NF、SD、PF）与 EZ 额外命的单测（`failMods.ts`）。
//
// 期望值手写在这里（不从产品代码推出）：官方出处见 `failMods.ts` 文件头。
// 每条用例的夹具：HP 子类决定血量怎么变（StillHealthProcessor 不掉血，只让失败条件与否决决定结果；
// FixedDropHealthProcessor 每次判定掉 0.5 血，两次归零）。判定的 endTimeMs 严格递增，避免时刻混淆。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { HitResult } from '../scoring/hitResult.ts'
import { createJudgementResult, type JudgementResult } from '../scoring/judgementResult.ts'
import { HealthProcessor } from '../scoring/healthProcessor.ts'
import { replayFailVeto } from '../replay/failGate.ts'
import { toggleCoreMod } from './catalogue.ts'
import {
  EZ_EXTRA_LIVES_DEFAULT,
  EZ_EXTRA_LIVES_MAX,
  EZ_EXTRA_LIVES_MIN,
  PF_REQUIRE_PERFECT_HITS,
  SD_FAIL_ON_SLIDER_TAIL,
  attachFailMods,
  perfectCondition,
  restartOnFail,
  suddenDeathCondition,
} from './failMods.ts'

/** 不掉血：只让失败条件与否决决定结果。 */
class StillHealthProcessor extends HealthProcessor {
  protected override getHealthIncreaseFor(): number {
    return 0
  }
}

/** 每次判定固定掉 0.5 血：两次判定就归零（与 healthProcessor.failVeto.test.mts 同一夹具）。 */
class FixedDropHealthProcessor extends HealthProcessor {
  protected override getHealthIncreaseFor(): number {
    return -0.5
  }
}

/** 漏击掉 0.5 血，其余判定回 0.1 血：看归零被否决之后，后续判定是否照常计算。 */
class MissDropHealthProcessor extends HealthProcessor {
  protected override getHealthIncreaseFor(result: JudgementResult): number {
    return result.type === HitResult.Miss ? -0.5 : 0.1
  }
}

function judge(type: HitResult, maxResult: HitResult, endTimeMs: number) {
  return createJudgementResult({ type, maxResult, endTimeMs, timeOffsetMs: 0 })
}

// ---- NF ----

test('NF：血量归零不失败，之后的判定照常计算（血量随判定回升）', () => {
  const hp = new MissDropHealthProcessor()
  attachFailMods(hp, ['NF'], 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000)) // 1 -> 0.5
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)) // 0.5 -> 0，被否决
  assert.equal(hp.health, 0)
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.failTimeMs, null)
  hp.applyResult(judge(HitResult.Great, HitResult.Great, 3000)) // 0 -> 0.1，照常计算
  assert.ok(Math.abs(hp.health - 0.1) < 1e-9, `之后的判定照常：health ${hp.health}`)
  assert.equal(hp.hasFailed, false)
})

test('NF：挂在 taiko 上同样不失败（四个模式通用，NF 不分模式）', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['NF'], 'taiko')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
})

// ---- CN ----

test('CN：血量归零不失败（ModCinema.cs:52 `PerformFail() => false`，与 NF 同一类否决），与 HD 同开亦然', () => {
  for (const mods of [['CN'], ['CN', 'HD']]) {
    const hp = new FixedDropHealthProcessor()
    attachFailMods(hp, mods, 'osu')
    hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
    hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
    assert.equal(hp.health, 0, mods.join('+'))
    assert.equal(hp.hasFailed, false, mods.join('+'))
  }
})

// ---- SD ----

test('SD：一个 miss 即失败；Great、Ok 不失败（AffectsCombo && !IsHit）', () => {
  const hp = new StillHealthProcessor()
  attachFailMods(hp, ['SD'], 'osu')
  hp.applyResult(judge(HitResult.Great, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Ok, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 3000))
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 3000)
})

test('SD：滑条 tick 的 miss（LargeTickMiss，AffectsCombo）失败；小 tick 的 miss（SmallTickMiss，不 AffectsCombo）不失败', () => {
  const large = new StillHealthProcessor()
  attachFailMods(large, ['SD'], 'osu')
  large.applyResult(judge(HitResult.LargeTickMiss, HitResult.LargeTickHit, 1000))
  assert.equal(large.hasFailed, true)

  const small = new StillHealthProcessor()
  attachFailMods(small, ['SD'], 'osu')
  small.applyResult(judge(HitResult.SmallTickMiss, HitResult.SmallTickHit, 1000))
  assert.equal(small.hasFailed, false)
})

test('SD（osu）：滑条尾未命中（IgnoreMiss）默认不失败；FailOnSliderTail 开时失败（OsuModSuddenDeath.cs:25-34）', () => {
  const off = new StillHealthProcessor()
  attachFailMods(off, ['SD'], 'osu')
  off.applyResult(judge(HitResult.IgnoreMiss, HitResult.SliderTailHit, 1000))
  assert.equal(off.hasFailed, false, '默认关（SD_FAIL_ON_SLIDER_TAIL）')

  const on = new StillHealthProcessor()
  on.addFailCondition(suddenDeathCondition('osu', true))
  on.applyResult(judge(HitResult.IgnoreMiss, HitResult.SliderTailHit, 1000))
  assert.equal(on.hasFailed, true, 'FailOnSliderTail 开：滑条尾未命中失败')

  const tailHit = new StillHealthProcessor()
  tailHit.addFailCondition(suddenDeathCondition('osu', true))
  tailHit.applyResult(judge(HitResult.SliderTailHit, HitResult.SliderTailHit, 1000))
  assert.equal(tailHit.hasFailed, false, 'FailOnSliderTail 开：滑条尾命中不失败')
})

// ---- PF ----

test('PF（osu、taiko、catch）：非最高判定失败（Ok 对 Great），最高判定不失败（Great 对 Great）', () => {
  for (const mode of ['osu', 'taiko', 'catch'] as const) {
    const ok = new StillHealthProcessor()
    attachFailMods(ok, ['PF'], mode)
    ok.applyResult(judge(HitResult.Ok, HitResult.Great, 1000))
    assert.equal(ok.hasFailed, true, `${mode}：Ok 应失败`)

    const great = new StillHealthProcessor()
    attachFailMods(great, ['PF'], mode)
    great.applyResult(judge(HitResult.Great, HitResult.Great, 1000))
    assert.equal(great.hasFailed, false, `${mode}：Great 不失败`)
  }
})

test('PF（mania）：默认 Great 不失败，Good 以下失败（ManiaModPerfect.cs:22-24）', () => {
  const great = new StillHealthProcessor()
  attachFailMods(great, ['PF'], 'mania')
  great.applyResult(judge(HitResult.Great, HitResult.Perfect, 1000))
  assert.equal(great.hasFailed, false)

  const good = new StillHealthProcessor()
  attachFailMods(good, ['PF'], 'mania')
  good.applyResult(judge(HitResult.Good, HitResult.Perfect, 1000))
  assert.equal(good.hasFailed, true)

  const perfect = new StillHealthProcessor()
  attachFailMods(perfect, ['PF'], 'mania')
  perfect.applyResult(judge(HitResult.Perfect, HitResult.Perfect, 1000))
  assert.equal(perfect.hasFailed, false)
})

test('PF（mania）：RequirePerfectHits 开时 Great 也失败（perfectCondition 的参数；默认关，PF_REQUIRE_PERFECT_HITS）', () => {
  const hp = new StillHealthProcessor()
  hp.addFailCondition(perfectCondition('mania', true))
  hp.applyResult(judge(HitResult.Great, HitResult.Perfect, 1000))
  assert.equal(hp.hasFailed, true)
})

test('PF（mania）：长条身体 ComboBreak 失败，IgnoreHit 不失败；长条整体 IgnoreMiss 不失败（与 notes-01 §四的推导一致）', () => {
  const broken = new StillHealthProcessor()
  attachFailMods(broken, ['PF'], 'mania')
  broken.applyResult(judge(HitResult.ComboBreak, HitResult.IgnoreHit, 1000))
  assert.equal(broken.hasFailed, true, '身体断开')

  const bodyHit = new StillHealthProcessor()
  attachFailMods(bodyHit, ['PF'], 'mania')
  bodyHit.applyResult(judge(HitResult.IgnoreHit, HitResult.IgnoreHit, 1000))
  assert.equal(bodyHit.hasFailed, false, '身体命中')

  const wholeMiss = new StillHealthProcessor()
  attachFailMods(wholeMiss, ['PF'], 'mania')
  wholeMiss.applyResult(judge(HitResult.IgnoreMiss, HitResult.IgnoreHit, 1000))
  assert.equal(wholeMiss.hasFailed, false, '长条整体（IgnoreMiss）不由 PF 判失败')
})

test('PF：PF_REQUIRE_PERFECT_HITS、SD_FAIL_ON_SLIDER_TAIL 的写死默认值与常量一致（D325 待 22i 改读设置）', () => {
  assert.equal(PF_REQUIRE_PERFECT_HITS, false)
  assert.equal(SD_FAIL_ON_SLIDER_TAIL, false)
})

// ---- EZ 额外命 ----

test('EZ 额外命：命数 0 时第一次归零即失败（retries == 0 → true，ModEasyWithExtraLives.cs:57）', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ'], 'osu', { easyExtraLives: 0 })
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000)) // 0.5
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)) // 0 -> 失败
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 2000)
})

test('EZ 额外命：默认 2 条——前两次归零都回满血（health === 1）不失败，第三次归零才失败', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ'], 'osu')
  assert.equal(EZ_EXTRA_LIVES_DEFAULT, 2)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)) // 第一次归零
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 1, '回满血')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 3000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 4000)) // 第二次归零
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 1, '回满血')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 5000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 6000)) // 第三次归零
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 6000)
})

test('EZ 额外命：命数 10 时第 11 次归零才失败；注入值超出 [0, 10] 时夹到边界（官方 BindableInt 的 MinValue/MaxValue）', () => {
  const run = (lives: number) => {
    const hp = new FixedDropHealthProcessor()
    attachFailMods(hp, ['EZ'], 'osu', { easyExtraLives: lives })
    let t = 0
    const zero = () => {
      hp.applyResult(judge(HitResult.Miss, HitResult.Great, (t += 1000)))
      hp.applyResult(judge(HitResult.Miss, HitResult.Great, (t += 1000)))
    }
    return { hp, zero }
  }

  const ten = run(10)
  for (let k = 1; k <= 10; k++) ten.zero()
  assert.equal(ten.hp.hasFailed, false, '前 10 次归零都回满血')
  ten.zero()
  assert.equal(ten.hp.hasFailed, true, '第 11 次归零失败')

  const big = run(99)
  for (let k = 1; k <= 10; k++) big.zero()
  big.zero()
  assert.equal(big.hp.hasFailed, true, '99 夹到 EZ_EXTRA_LIVES_MAX（10）')
  assert.equal(EZ_EXTRA_LIVES_MAX, 10)

  const negative = run(-5)
  negative.zero()
  assert.equal(negative.hp.hasFailed, true, '-5 夹到 EZ_EXTRA_LIVES_MIN（0）')
  assert.equal(EZ_EXTRA_LIVES_MIN, 0)
})

test('EZ 额外命：taiko 不挂（TaikoModEasy.cs:10 不继承 ModEasyWithExtraLives），第一次归零即失败', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ'], 'taiko')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, true)
})

test('EZ 额外命：osu、catch、mania 都挂', () => {
  for (const mode of ['osu', 'catch', 'mania'] as const) {
    const hp = new FixedDropHealthProcessor()
    attachFailMods(hp, ['EZ'], mode)
    hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
    hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
    assert.equal(hp.hasFailed, false, `${mode}：第一次归零有命可扣`)
    assert.equal(hp.health, 1, `${mode}：回满血`)
  }
})

test('EZ 与 SD 同开：SD 的 miss 扣一条命、不失败，命数用完才失败', () => {
  const hp = new StillHealthProcessor()
  attachFailMods(hp, ['EZ', 'SD'], 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000)) // 命数 2 -> 1
  assert.equal(hp.hasFailed, false)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)) // 1 -> 0
  assert.equal(hp.hasFailed, false)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 3000)) // 0：失败
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 3000)
})

// ---- 顺序（选中顺序决定否决的先后，官方 CheckModsAllowFailure 的 All 短路）----

test('顺序：NF 在 EZ 前（选中顺序）时，归零先被 NF 否决，EZ 不扣命、不回血', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['NF', 'EZ'], 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 0, 'EZ 没有回满血')
})

test('顺序：EZ 在 NF 前（选中顺序）时，EZ 先扣一条、回满血', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ', 'NF'], 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 1, 'EZ 回满血')
})

test('顺序：EZ 在前且命数用完时，失败仍由其后的 NF 否决（两个都按选中顺序问到）', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ', 'NF'], 'osu', { easyExtraLives: 0 })
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
})

// ---- 回放门 ----

test('回放门先挂：帧未用完时归零，EZ 命数不减（不回血、不扣命）；帧用完后归零才扣命', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['EZ'], 'osu', { replayFailVeto: replayFailVeto([{ timeMs: 0 }, { timeMs: 4000 }]) })
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)) // 归零，门未放行
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 3000)) // 仍归零，门未放行
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 0, '门未放行：EZ 没有回血')

  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 4500)) // 帧已用完：门放行，EZ 扣一条（2 -> 1）回满血
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 1)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 5000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 6000)) // 1 -> 0，回满血
  assert.equal(hp.hasFailed, false)
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 7000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 8000)) // 命数 0：失败
  assert.equal(hp.hasFailed, true)
  assert.equal(hp.failTimeMs, 8000, '帧用完之后的第 1、2 次归零（4500、6000）各消耗一条 EZ 命，第 3 次（8000）命数已为 0，失败')
})

// ---- 否决器抛错照样冒泡 ----

test('否决器抛错照样冒泡：回放门抛错时 applyResult 抛出，HP 不闩锁', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['NF'], 'osu', {
    replayFailVeto: () => {
      throw new Error('boom')
    },
  })
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  assert.throws(() => hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000)), /boom/)
  assert.equal(hp.hasFailed, false)
})

// ---- 装配的边界 ----

test('未知 acronym 与空列表不挂任何钩子：两次归零即失败', () => {
  const hp = new FixedDropHealthProcessor()
  attachFailMods(hp, ['HR', 'DT'], 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, true)
})

// ---- 22e-2b：失败即重开 ----

test('restartOnFail（22e-2b）：空列表与 NF、EZ、SD、AC 默认假；PF 默认真（官方 Player.cs:989 的 Any(m => m.RestartOnFail)）', () => {
  assert.equal(restartOnFail([]), false)
  assert.equal(restartOnFail(['NF']), false, 'NF：ModNoFail.cs:32 RestartOnFail => false')
  assert.equal(restartOnFail(['EZ']), false, 'EZ：ModEasyWithExtraLives.cs:65 RestartOnFail => false')
  assert.equal(restartOnFail(['SD']), false, 'SD：ModFailCondition.cs:17 Restart 默认 false')
  assert.equal(restartOnFail(['AC']), false, 'AC：继承 ModFailCondition，默认 false')
  assert.equal(restartOnFail(['PF']), true, 'PF：ModPerfect.cs:28 Restart 默认 true')
  assert.equal(restartOnFail(['CN']), false, 'CN：ModCinema.cs:54 RestartOnFail => false')
})

test('restartOnFail（22e-2b）：任何一个为真即为真，与顺序无关（Any）', () => {
  assert.equal(restartOnFail(['SD', 'PF']), true)
  assert.equal(restartOnFail(['PF', 'SD']), true)
  assert.equal(restartOnFail(['NF', 'PF']), true)
  assert.equal(restartOnFail(['EZ', 'NF', 'HR', 'DT', 'SD']), false, '没有 PF 时其余都假')
})

test('顺序（22e-2b）：点击路径的输出直接喂给 attachFailMods：先 NF、再 EZ、再 HT → [EZ, NF, HT]，EZ 先扣一条、回满血（官方 Player.cs:178）', () => {
  const hp = new FixedDropHealthProcessor()
  const selected = toggleCoreMod(toggleCoreMod(toggleCoreMod([], 'NF'), 'EZ'), 'HT')
  assert.deepEqual(selected, ['EZ', 'NF', 'HT'])
  attachFailMods(hp, selected, 'osu')
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  hp.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(hp.hasFailed, false)
  assert.equal(hp.health, 1, 'EZ 先扣一条、回满血（NF 在后，不挡）')
})

// ---- 22i：读选中集合里的设置值（D325）----

test('22i：restartOnFail 读 SD / PF / AC 的 restart 设置', () => {
  assert.equal(restartOnFail(['PF'], 'osu', { PF: { restart: false } }), false, 'PF 的 restart 关掉')
  assert.equal(restartOnFail(['SD'], 'osu', { SD: { fail_on_slider_tail: false, restart: true } }), true, 'SD 的 restart 打开')
  assert.equal(restartOnFail(['AC'], 'taiko', { AC: { minimum_accuracy: 0.9, accuracy_judge_mode: 'maximumAchievable', restart: true } }), true)
  assert.equal(restartOnFail(['SD'], 'osu', { PF: { restart: true } }), false, '只读选中的 mod')
})

test('22i：attachFailMods 读 EZ retries、osu SD fail_on_slider_tail、mania PF require_perfect_hits', () => {
  const ez = new FixedDropHealthProcessor()
  attachFailMods(ez, ['EZ'], 'osu', { modSettings: { EZ: { retries: 0 } } })
  ez.applyResult(judge(HitResult.Miss, HitResult.Great, 1000))
  ez.applyResult(judge(HitResult.Miss, HitResult.Great, 2000))
  assert.equal(ez.hasFailed, true, 'retries 0：第一次归零即失败')

  const sd = new StillHealthProcessor()
  attachFailMods(sd, ['SD'], 'osu', { modSettings: { SD: { fail_on_slider_tail: true, restart: false } } })
  sd.applyResult(judge(HitResult.IgnoreMiss, HitResult.SliderTailHit, 1000))
  assert.equal(sd.hasFailed, true, 'fail_on_slider_tail 开：滑条尾未命中失败')

  const pf = new StillHealthProcessor()
  attachFailMods(pf, ['PF'], 'mania', { modSettings: { PF: { require_perfect_hits: true, restart: true } } })
  pf.applyResult(judge(HitResult.Great, HitResult.Perfect, 1000))
  assert.equal(pf.hasFailed, true, 'require_perfect_hits 开：Great 也失败')
})

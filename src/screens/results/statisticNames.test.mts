import assert from 'node:assert/strict'
import test from 'node:test'
import { translate } from '../../i18n/core.ts'
import { t } from '../../i18n/index.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { HitResult } from '../../scoring/hitResult.ts'
import { localisedStatisticLabel } from './statisticNames.ts'

const row = (result: HitResult, displayName: string) => ({ result, count: 1, maxCount: 2, displayName })

test('官方显示名换成当前语言的名字；基础判定与没有对应键的名字原样', () => {
  assert.equal(localisedStatisticLabel(row(HitResult.LargeTickHit, 'slider tick')), t(ResultsStrings.statSliderTick))
  assert.equal(localisedStatisticLabel(row(HitResult.LargeTickHit, 'Large droplet')), t(ResultsStrings.statLargeDroplet))
  assert.equal(localisedStatisticLabel(row(HitResult.Great, 'Great')), 'GREAT')
  assert.equal(localisedStatisticLabel(row(HitResult.LargeTickHit, 'L Tick')), 'L Tick')
})

test('英文是正常大小写，中文是滑条 / 转盘 / 大果 / 小果', () => {
  assert.equal(translate('en', ResultsStrings.statSliderTick), 'Slider tick')
  assert.equal(translate('zh', ResultsStrings.statSliderTick), '滑条节点')
  assert.equal(translate('zh', ResultsStrings.statSliderEnd), '滑条尾')
  assert.equal(translate('zh', ResultsStrings.statSpinnerSpin), '转盘')
  assert.equal(translate('zh', ResultsStrings.statLargeDroplet), '大果')
  assert.equal(translate('zh', ResultsStrings.statSmallDroplet), '小果')
})

test('osu：官方把 SliderTailHit 与 SmallTickHit 都叫「slider end」，一局里只有满数 > 0 的那个出现（实际游玩只有 SliderTailHit），所以不会并排两个同名条', async () => {
  const { statisticsForDisplay } = await import('../resultsBreakdown.ts')
  const counts = new Map([[HitResult.SliderTailHit, 58], [HitResult.LargeTickHit, 176]])
  const maxima = new Map([[HitResult.SliderTailHit, 64], [HitResult.LargeTickHit, 190]])
  const names = statisticsForDisplay('osu', counts, maxima).filter((r) => r.maxCount !== null).map(localisedStatisticLabel)
  assert.deepEqual(names, [t(ResultsStrings.statSliderTick), t(ResultsStrings.statSliderEnd)])
})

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

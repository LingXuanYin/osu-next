// #17 PR-B：数据带里「其余判定」小条的名字。官方显示名（`resultsBreakdown.ts` 的 `NAME_OVERRIDES`，`GetDisplayNameForHitResult`，英文小写）按名字查本地化文案；
// 查不到的（没有对应键的显示名）原样显示。基础判定（GREAT、OK……）仍走 `statisticLabel` 的短标签。显示层不转大写（设计系统的反 AI 味规则）。

import { t } from '../../i18n/index.ts'
import { ResultsStrings } from '../../i18n/strings/results.ts'
import { statisticLabel, type DisplayStatistic } from '../resultsBreakdown.ts'

const BY_OFFICIAL_NAME: ReadonlyMap<string, () => string> = new Map([
  ['slider tick', () => t(ResultsStrings.statSliderTick)],
  ['slider end', () => t(ResultsStrings.statSliderEnd)],
  ['spinner spin', () => t(ResultsStrings.statSpinnerSpin)],
  ['spinner bonus', () => t(ResultsStrings.statSpinnerBonus)],
  ['drum tick', () => t(ResultsStrings.statDrumTick)],
  ['bonus', () => t(ResultsStrings.statBonus)],
  ['Large droplet', () => t(ResultsStrings.statLargeDroplet)],
  ['Small droplet', () => t(ResultsStrings.statSmallDroplet)],
  ['Banana', () => t(ResultsStrings.statBanana)],
])

export function localisedStatisticLabel(row: DisplayStatistic): string {
  const label = statisticLabel(row)
  return BY_OFFICIAL_NAME.get(label)?.() ?? label
}

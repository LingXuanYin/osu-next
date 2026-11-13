
import type { RulesetId } from '../beatmap/types.ts'
import type { ModType } from './catalogue.ts'

type Columns = Readonly<Partial<Record<ModType, readonly string[]>>>

export const OFFICIAL_COLUMN_ORDER: Readonly<Record<RulesetId, Columns>> = {
  osu: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'RD', 'MR', 'AL', 'SG'],
    Automation: ['AT', 'RX', 'AP', 'SO'],
    Fun: ['WU', 'WD', 'MU', 'AS', 'SY'],
  },
  taiko: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['RD', 'DA', 'SW', 'SG', 'CS'],
    Automation: ['AT', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
  catch: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'MR'],
    Automation: ['AT', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'SY'],
  },
  mania: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC', 'NR'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'FI', 'HD', 'CO', 'FL', 'AC'],
    Conversion: ['RD', 'MR', 'DA', 'IN', 'CS', 'HO'],
    Automation: ['AT'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
}

/**
 * 把 `flat`（面板的扁平次序，已按模式过滤）里每个类型占着的位置，按 `OFFICIAL_COLUMN_ORDER[mode][type]` 重新填。
 * 不同类型之间的相对排布不变；表里没有的 acronym 排在同类型的末尾、保持它们在 `flat` 里的相对次序。纯函数，不改输入。
 */
export function arrangePanelMods<T extends { readonly acronym: string; readonly type: ModType }>(mode: RulesetId, flat: readonly T[]): T[] {
  const columns = OFFICIAL_COLUMN_ORDER[mode]
  const sortedByType = new Map<ModType, T[]>()
  for (const type of new Set(flat.map((m) => m.type))) {
    const official = columns[type] ?? []
    const rank = (m: T): number => {
      const i = official.indexOf(m.acronym)
      return i < 0 ? official.length : i
    }
    // `Array.prototype.sort` 是稳定排序（ES2019），没列的 mod 保持原来的相对次序。
    sortedByType.set(type, flat.filter((m) => m.type === type).sort((a, b) => rank(a) - rank(b)))
  }
  const next = new Map<ModType, number>()
  return flat.map((m) => {
    const i = next.get(m.type) ?? 0
    next.set(m.type, i + 1)
    return sortedByType.get(m.type)![i]!
  })
}

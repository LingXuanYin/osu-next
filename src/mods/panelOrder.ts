// 49a：Mods 面板每个模式、每个类型栏的卡片次序，照官方该模式的 `GetModsFor(type)`。
//
// 为什么要有这张表：目录是两份跨模式的扁平列表（`catalogue.ts` 的 `CORE_MODS`、`challengeCatalogue.ts` 的 `CHALLENGE_MODS`），按模式过滤之后拼接，
// 同一栏的次序只能取一种，而官方每个模式自己的次序不同——taiko 的 Conversion 是 RD、DA（osu 是 DA、RD），mania 是 RD、MR、DA（osu 是 DA、RD、MR），
// Fun 栏官方把 Muted 排在 Adaptive Speed 之前、Synesthesia 排在最后。早先记作已知偏离，理由是「不为它加按模式排序的机制」；实际只需要这一张按模式的次序表。
//
// 做法：面板的跨类型排布不动（`[...core, ...challenge]` 这条扁平次序里每个类型各占的那些位置不变），只是每个类型占着的位置，改按下表该模式该类型的次序填。
// 所以表里没列的栏、已经与官方一致的栏，结果与改前逐位相同。选中列表的次序（`toggleModInGroups` 的 `panelOrder`）也由这条次序得来。
//
// 出处（`git show pinned-b11b274d:<path>`，`MultiMod` 按官方展开成它的成员、成员次序不变，`ModSelectOverlay.cs:354` 的 `ModUtils.FlattenMod`）：
//   osu     `osu.Game.Rulesets.Osu/OsuRuleset.cs:160-234`      GetModsFor
//   taiko   `osu.Game.Rulesets.Taiko/TaikoRuleset.cs:132-190`  GetModsFor
//   catch   `osu.Game.Rulesets.Catch/CatchRuleset.cs:112-169`  GetModsFor
//   mania   `osu.Game.Rulesets.Mania/ManiaRuleset.cs:236-307`  GetModsFor
// 表里**只列本仓有的 mod**：官方有而本仓没有的（TP、CL、ST、BL、TC、SR 与 Fun 栏的一大批等）不进表。302 起 DS 与 1K–10K 进表（mania 的 Conversion 栏，次序照官方 `GetModsFor(Conversion)`：RD、DS、MR、DA、（CL）、IN、CS、HO、1K…10K）。以后新增 mod，在下面对应模式、对应栏里按官方次序补一行——没列的 mod 排在它那一栏的末尾、保持相对次序（`arrangePanelMods`），
// `panelOrder.test.mts` 的逐栏断言会在这时提醒。

import type { RulesetId } from '../beatmap/types.ts'
import type { ModType } from './catalogue.ts'

type Columns = Readonly<Partial<Record<ModType, readonly string[]>>>

export const OFFICIAL_COLUMN_ORDER: Readonly<Record<RulesetId, Columns>> = {
  osu: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['DA', 'RD', 'MR', 'AL', 'SG'],
    Automation: ['AT', 'CN', 'RX', 'AP', 'SO'],
    Fun: ['WU', 'WD', 'MU', 'AS', 'SY'],
  },
  taiko: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    Conversion: ['RD', 'DA', 'SW', 'SG', 'CS'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'AS'],
  },
  catch: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'HD', 'FL', 'AC'],
    // #158：RF 排在 MR 之后（tag 2026.1204.0-tachyon 的 `CatchRuleset.cs:157-161`：DA、CL、MR、RF）。
    Conversion: ['DA', 'MR', 'RF'],
    Automation: ['AT', 'CN', 'RX'],
    Fun: ['WU', 'WD', 'MU', 'SY'],
  },
  mania: {
    DifficultyReduction: ['EZ', 'NF', 'HT', 'DC', 'NR'],
    DifficultyIncrease: ['HR', 'SD', 'PF', 'DT', 'NC', 'FI', 'HD', 'CO', 'FL', 'AC'],
    Conversion: ['RD', 'DS', 'MR', 'DA', 'IN', 'CS', 'HO', '1K', '2K', '3K', '4K', '5K', '6K', '7K', '8K', '9K', '10K'],
    Automation: ['AT', 'CN'],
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

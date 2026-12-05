// 43r：成绩卡右键菜单的内容规则。菜单本身（外观、落点、键盘）在 `src/shell/ContextMenu.svelte`，43v 的轮播面板菜单复用它；这里只决定
// 「这一条成绩的菜单里有哪些项、套用哪些 mod」。逐项的官方出处与做 / 不做的依据见
// `.scratch/rebuild/lane-reports-2026-10-01/43r-evidence/official-rules.md`。
//
// 官方 `osu.Game/Screens/Select/BeatmapLeaderboardScore.cs:614-641`（`IHasContextMenu.ContextMenuItems`，`pinned-b11b274d`）：
//   :621      copyableMods = Score.Mods.Where(m => IsValidMod(m) && m.Type != ModType.System)
//   :623-624  copyableMods 非空才出「Use these mods」（Highlighted），动作 `SelectedMods.Value = copyableMods`
//   :626-627  Copy link：`Score.OnlineID > 0` 才出 ⇒ 本机没有在线成绩，不做
//   :629      `Score.Files.Count <= 0` 就到此为止（本机成绩恒带回放文件，不适用）
//   :631-632  前面已有项才加分隔线
//   :634-635  Watch replay：`ShowReplay != null` 才出
//   :636      Export：Q13「导出方向与 .osr 互通一律不做」⇒ 不做
//   :637      Delete（Destructive），推 `LocalScoreDeleteDialog`
// 本机：套用 / 观看回放 / 删除三项，顺序与官方一致。

import type { RulesetId } from '../beatmap/types.ts'
import { t } from '../i18n/index.ts'
import { ScoresStrings } from '../i18n/strings/scores.ts'
import { convertModsForRuleset } from '../mods/activeMods.ts'
import { coreModsForRuleset, type ModType } from '../mods/catalogue.ts'
import { challengeModsForRuleset } from '../mods/challengeCatalogue.ts'
import type { ContextMenuEntry } from '../shell/contextMenuLayout.ts'

/** 官方文案（`SongSelectStrings.UseTheseMods` / `WatchReplay`、`ButtonsDelete`）随界面语言取词（33 段 B：getter，每次读都按当前语言）。 */
export const SCORE_MENU_LABELS = {
  get useMods(): string {
    return t(ScoresStrings.menuUseMods)
  },
  get watchReplay(): string {
    return t(ScoresStrings.menuWatchReplay)
  },
  get delete(): string {
    return t(ScoresStrings.menuDelete)
  },
}

export interface ModKind {
  readonly acronym: string
  readonly type: ModType
}

/**
 * 官方 `:621`：`Score.Mods` 里 `Type != System` 且在目录里有定义的那些，**保持成绩里的顺序**（官方 `Where` 不重排）。
 * `defs` 是目录：目录里没有的缩写没有对应的 mod 对象，无从套用，丢掉。
 */
export function copyableModsFrom(acronyms: readonly string[], defs: readonly ModKind[]): string[] {
  const typeOf = new Map(defs.map((def) => [def.acronym, def.type]))
  return acronyms.filter((acronym) => {
    const type = typeOf.get(acronym)
    return type !== undefined && type !== 'System'
  })
}

/**
 * 这一条成绩在当前模式下可复制的 mod。官方 `IsValidMod` 在排行榜里恒真（`BeatmapLeaderboardScore.cs:57` 缺省 `_ => true`，楔形没有覆盖），
 * 因为成绩里的 mod 本来就是这个 ruleset 的对象；本站成绩存的是缩写，所以先按 `OsuGameBase.cs:743-756` 的口径落到当前模式的面板里
 * （面板里没有的丢掉、互斥的移除，`convertModsForRuleset`），再去掉 System 类。
 */
export function copyableMods(acronyms: readonly string[], mode: RulesetId): string[] {
  return copyableModsFrom(convertModsForRuleset(acronyms, mode), [...coreModsForRuleset(mode), ...challengeModsForRuleset(mode)])
}

export interface ScoreMenuInput {
  /** `copyableMods(record.mods, mode)` 的结果。 */
  readonly copyable: readonly string[]
  /** #50 D2：这条成绩在本机有文件（本地成绩）。官方成绩没有：官方在 `Score.Files.Count <= 0` 时只留前面的项就返回（`BeatmapLeaderboardScore.cs:629`），
   *  所以没有观看回放、导出、删除。官方此时还有「Copy link」（`:626`，复制官方站点的成绩链接），本站不做（不往站内塞官方站点的链接）。缺省 true。 */
  readonly local?: boolean
}

export function scoreMenuEntries(input: ScoreMenuInput): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = []
  if (input.copyable.length > 0) entries.push({ kind: 'item', id: 'use-mods', label: SCORE_MENU_LABELS.useMods, tone: 'highlighted' })
  if (input.local === false) return entries
  if (entries.length > 0) entries.push({ kind: 'spacer' })
  entries.push({ kind: 'item', id: 'watch-replay', label: SCORE_MENU_LABELS.watchReplay, tone: 'standard' })
  entries.push({ kind: 'item', id: 'delete', label: SCORE_MENU_LABELS.delete, tone: 'destructive' })
  return entries
}

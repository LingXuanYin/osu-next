// 301：全局模式（ruleset）状态。
//
// 官方 `OsuGame.cs:420-436`：`Ruleset` 是游戏根上的一份 bindable，启动时从配置（存 ShortName）恢复，找不到就取第一个可用的（osu!）；
// 每次变化写回配置。本仓的对应物是设置单例里的 `globalRuleset`（`settings/schema.ts`），所以这里不另存一份，只包一层读取与写入。
//
// 变化的后续都挂在 `setGlobalRuleset` 这一个入口上：写设置，再按官方 `OsuGameBase.cs:743-756` 把已选 mod 转到新模式（`syncActiveModsToRuleset`）。
// 切换音由界面音效层订阅 `globalRuleset` 发出（不是点击处理器），所以自动切换（导入后、选中别的模式的谱面）同样有声。

import { readable } from 'svelte/store'
import type { RulesetId } from '../beatmap/types.ts'
import { syncActiveModsToRuleset } from '../mods/activeMods.ts'
import { SETTINGS_SCHEMA } from '../settings/schema.ts'
import { getSetting, setSetting, subscribeSetting } from '../settings/store.ts'

/** 与官方 `Rulesets.AvailableRulesets` 的次序一致（OnlineID 0–3），工具栏按钮与 Ctrl+数字都按这个次序。 */
export const RULESET_IDS: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

/** 找不到配置、或配置不合法时的缺省：官方取第一个可用的 ruleset，即 osu!。 */
export const DEFAULT_RULESET: RulesetId = 'osu'

export function isRulesetId(value: unknown): value is RulesetId {
  return typeof value === 'string' && (RULESET_IDS as readonly string[]).includes(value)
}

/** 读回来的值先过这里：旧版本、被改坏的值一律按缺省（`OsuGame.cs:429-433` 的回落）。 */
export function readStoredRuleset(raw: unknown): RulesetId {
  return isRulesetId(raw) ? raw : DEFAULT_RULESET
}

/** 当前全局模式（只读订阅）。读的是设置单例：启动时先取一次当前值，之后随 `setSetting` 即时更新。 */
export const globalRuleset = readable<RulesetId>(DEFAULT_RULESET, (set) => {
  set(readStoredRuleset(getSetting(SETTINGS_SCHEMA.globalRuleset)))
  return subscribeSetting(SETTINGS_SCHEMA.globalRuleset, (value) => set(readStoredRuleset(value)))
})

/** 切换全局模式。同一模式再设一次只会按已存的模式再转换一次（`syncActiveModsToRuleset` 对同一模式是空操作，不动已选 mod）。 */
export function setGlobalRuleset(mode: RulesetId): void {
  if (readStoredRuleset(getSetting(SETTINGS_SCHEMA.globalRuleset)) !== mode) setSetting(SETTINGS_SCHEMA.globalRuleset, mode)
  syncActiveModsToRuleset(mode)
}

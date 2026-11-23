// 308：mod 卡悬停提示的说明文字，按 (模式, acronym) 取。
// 规则：该模式的官方类覆写了 Description 就用它的条目；没有覆写就回落到基类（`base:`）；两者都没有（只在别的模式注册的 mod，
// 比如没选歌时的扁平面板里的 FI、CO、SW、NR）就取第一个定义了它的模式。登记表与出处在 `src/i18n/strings/modDescriptions.ts`。

import type { RulesetId } from '../beatmap/types.ts'
import type { Message } from '../i18n/core.ts'
import { ModDescriptionStrings } from '../i18n/strings/modDescriptions.ts'

const MODE_FALLBACK_ORDER: readonly RulesetId[] = ['osu', 'taiko', 'catch', 'mania']

/** 某模式下某 mod 的说明文字；取不到（没有这个 mod）返回 null。 */
export function modDescriptionMessage(mode: RulesetId, acronym: string): Message | null {
  return (
    ModDescriptionStrings[`${mode}:${acronym}`] ??
    ModDescriptionStrings[`base:${acronym}`] ??
    MODE_FALLBACK_ORDER.map((m) => ModDescriptionStrings[`${m}:${acronym}`]).find((hit) => hit !== undefined) ??
    null
  )
}

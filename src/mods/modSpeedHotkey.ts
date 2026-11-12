// 22i（D128）：选歌页的速度热键（Ctrl+↑ / Ctrl+↓，`settings/keybinds.ts` 的 `increaseModSpeed` / `decreaseModSpeed`）。
//
// 照官方 `osu.Game/Screens/Select/ModSpeedHotkeyHandler.cs`（`SongSelect.cs:1047-1051` 以 ±0.05 调用）：
//   · 速率 mod 指 `ModRateAdjust` 的四个：DT、NC、HT、DC（WU / WD / AS 不是，它们与这四个同在速率互斥组里）。
//   · 目标速率 = 当前速率 mod 的 speed_change（没有就是 1）+ delta（:51）。离 1 不到 0.005：去掉速率 mod，提示目标速率（:53-58）。
//   · 上一次见到的速率 mod 是 DC / NC 就在 DC / NC 里选，否则在 HT / DT 里选；目标 < 1 取减速的那个（:62-73）。面板里没有它就不处理（:75-76）。
//   · 目标 mod 从默认值起（官方拿的是 `game.AvailableMods` 里的实例），除 speed_change 外的设置从上一次的速率 mod 照抄，
//     要求同名且同类型（:79-96）；再写 speed_change，按目标的域钳位、按精度取整（:98，`BindableNumber.setValue`）。
//   · 其余 mod 保持原顺序，目标 mod 加在末尾（:100）；与其余 mod 不相容就不处理（:102-103），否则提示新速率（:105-106）。
//   · 上一次见到的速率 mod：选中集合或设置每变一次就记一次（选中里正好一个速率 mod 时记它的副本，否则保留旧的，:33-47）。

import type { RulesetId } from '../beatmap/types.ts'
import { t } from '../i18n/index.ts'
import { ModsStrings } from '../i18n/strings/mods.ts'
import { defaultModSettings, numberSettingOfSelected, setModSetting, settingRulesFor, settingsOfSelected, type ModSettingValues, type SelectedModSettings } from './modSettings.ts'

const RATE_ADJUST = ['DT', 'NC', 'HT', 'DC'] as const

/** 上一次见到的速率 mod 和它当时的完整设置值。 */
export interface RateAdjustSnapshot {
  readonly acronym: string
  readonly values: ModSettingValues
}

export interface ModSpeedChangeInput {
  readonly mode: RulesetId
  /** 当前选中的 mod（按选中顺序）。 */
  readonly acronyms: readonly string[]
  readonly settings: SelectedModSettings
  readonly lastActive: RateAdjustSnapshot | null
  /** +0.05 或 −0.05。 */
  readonly delta: number
  /** 当前面板可选的 acronym（官方 `availableMods`）。 */
  readonly available: readonly string[]
  /** 当前模式的互斥组（官方 `ModUtils.CheckCompatibleSet`）。 */
  readonly exclusionGroups: readonly (readonly string[])[]
}

export interface ModSpeedChange {
  readonly acronyms: string[]
  readonly settings: SelectedModSettings
  /** 提示里的速率（官方 `SpeedChangeToast`，显示两位小数）。 */
  readonly toastSpeed: number
}

function isRateAdjust(acronym: string): boolean {
  return (RATE_ADJUST as readonly string[]).includes(acronym)
}

/** 选中里正好一个速率 mod 时返回它（官方 `OfType<ModRateAdjust>().SingleOrDefault()`；互斥组保证不会有两个）。 */
function currentRateAdjust(acronyms: readonly string[]): string | undefined {
  return acronyms.find(isRateAdjust)
}

/** 选中集合或设置变化后，更新「上一次见到的速率 mod」。没有速率 mod 时原样返回 `previous`。 */
export function lastActiveRateAdjust(previous: RateAdjustSnapshot | null, mode: RulesetId, acronyms: readonly string[], settings: SelectedModSettings): RateAdjustSnapshot | null {
  const current = currentRateAdjust(acronyms)
  if (current === undefined) return previous
  return { acronym: current, values: settingsOfSelected(mode, settings, current) }
}

function withoutKeys(settings: SelectedModSettings, drop: (acronym: string) => boolean): Record<string, ModSettingValues> {
  const out: Record<string, ModSettingValues> = {}
  for (const [acronym, values] of Object.entries(settings)) if (!drop(acronym)) out[acronym] = values
  return out
}

/** 按一次速度热键。返回新的选中集合与设置值；不处理（面板里没有目标 mod、与已选的不相容）时返回 null。 */
export function changeModSpeed(input: ModSpeedChangeInput): ModSpeedChange | null {
  const { mode, acronyms, settings, lastActive, delta } = input
  const current = currentRateAdjust(acronyms)
  const targetSpeed = (current === undefined ? 1 : numberSettingOfSelected(mode, settings, current, 'speed_change')) + delta
  const others = acronyms.filter((a) => !isRateAdjust(a))
  const othersSettings = withoutKeys(settings, isRateAdjust)

  if (Math.abs(targetSpeed - 1) <= 0.005) return { acronyms: others, settings: othersSettings, toastSpeed: targetSpeed }

  const nightcoreFamily = lastActive?.acronym === 'DC' || lastActive?.acronym === 'NC'
  const target = nightcoreFamily ? (targetSpeed < 1 ? 'DC' : 'NC') : targetSpeed < 1 ? 'HT' : 'DT'
  if (!input.available.includes(target)) return null

  let values = defaultModSettings(mode, target)
  if (lastActive !== null) {
    const sourceRules = settingRulesFor(mode, lastActive.acronym)
    for (const rule of settingRulesFor(mode, target)) {
      if (rule.key === 'speed_change') continue
      const source = sourceRules.find((r) => r.key === rule.key)
      const value = lastActive.values[rule.key]
      if (source === undefined || source.kind !== rule.kind || value === undefined) continue
      values = setModSetting(mode, target, values, rule.key, value)
    }
  }
  values = setModSetting(mode, target, values, 'speed_change', targetSpeed)

  const conflicts = input.exclusionGroups.some((group) => group.includes(target) && others.some((a) => group.includes(a)))
  if (conflicts) return null

  const speed = values.speed_change
  if (typeof speed !== 'number') throw new Error(`${target}.speed_change is not a number`)
  return { acronyms: [...others, target], settings: { ...othersSettings, [target]: values }, toastSpeed: speed }
}

/** 提示文案。官方 `SpeedChangeToast`：标题 `ModSelectOverlayStrings.ModCustomisation`（Mod Customisation），正文
 *  `ToastStrings.SpeedChangedTo`（"Speed changed to {0:N2}x"），附加文字是两个热键的绑定（`SpeedChangeToast.cs:13-22`）。
 *  本仓的提示通道（`shell/notifications.ts`）只有一行文字，三段并成一行，措辞同 `settings/osd.ts` 的「名称：值」。33 段 C：文案在 `strings/mods.ts`，随界面语言走。 */
export function speedChangeToastText(speed: number, increaseKeys: string, decreaseKeys: string): string {
  return t(ModsStrings.speedChangedToast, { speed: speed.toFixed(2), increaseKeys, decreaseKeys })
}

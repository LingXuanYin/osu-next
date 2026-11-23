// 22j：mod 预设的数据模型、存取与「预设 ↔ 当前选中」的关系。纯数据，不碰 DOM；界面在 `src/screens/ModPresetColumn.svelte`。
// 官方规则表（逐行 `file:line`，`pinned-b11b274d`）在文件末尾的「规则表」一节。

import { get } from 'svelte/store'
import type { RulesetId } from '../beatmap/types.ts'
import { t } from '../i18n/index.ts'
import { ModsStrings } from '../i18n/strings/mods.ts'
import type { ContextMenuEntry } from '../shell/contextMenuLayout.ts'
import { createIdbStore, type KvStore } from '../storage/kvStore.ts'
import { activeModsStore, setActiveMods } from './activeMods.ts'
import { coreModsForRuleset, type ModType } from './catalogue.ts'
import { challengeModsForRuleset } from './challengeCatalogue.ts'
import { enumOptionLabel } from './modCustomisation.ts'
import type { SettingRule } from './modSettingRules.ts'
import {
  deserializeModSettings,
  deserializeSelectedModSettings,
  isDefaultSetting,
  serializeModSettings,
  serializeSelectedModSettings,
  settingRulesFor,
  settingsOfSelected,
  type ModSettingValue,
  type ModSettingValues,
  type ModSettingsWire,
  type SelectedModSettings,
} from './modSettings.ts'

/** 预设里的一个 mod：官方 `APIMod`（`acronym` + 只含非默认值的 `settings`，`APIMod.cs:36-47`）。全默认时不写 `settings`（`APIMod.cs:80`）。 */
export interface PresetMod {
  readonly acronym: string
  readonly settings?: ModSettingsWire
}

/** 官方 `ModPreset`（`ModPreset.cs:19-74`）：Ruleset、Name、Description、Mods。`id` 是本地主键（官方是 Guid）。 */
export interface ModPreset {
  readonly id: string
  readonly ruleset: RulesetId
  readonly name: string
  readonly description: string
  readonly mods: readonly PresetMod[]
}

/** 当前选中：选中的 acronym（按选中的先后）与每个 mod 的设置值（`activeMods.ts` 的 store 里的两份）。 */
export interface ModSelection {
  readonly acronyms: readonly string[]
  readonly settings: SelectedModSettings
}

/** 把一份选中存成预设的 mods。官方 `Mods = selectedMods.Where(mod => mod.Type != System)`（`AddPresetPopover.cs:133`）；本站没有 System 类 mod。 */
export function presetModsOf(ruleset: RulesetId, selection: ModSelection): PresetMod[] {
  const wire = serializeSelectedModSettings(ruleset, selection.acronyms, selection.settings)
  return selection.acronyms.map((acronym) => {
    const settings = wire[acronym]
    return settings === undefined ? { acronym } : { acronym, settings }
  })
}

export interface NewModPresetInput {
  readonly id: string
  readonly ruleset: RulesetId
  readonly name: string
  readonly description: string
  readonly selection: ModSelection
}

export function newModPreset(input: NewModPresetInput): ModPreset {
  return { id: input.id, ruleset: input.ruleset, name: input.name, description: input.description, mods: presetModsOf(input.ruleset, input.selection) }
}

/** 预设里的选中集合（官方 `ModPreset.Mods` 的 getter：逐个 `APIMod.ToMod`，`ModPreset.cs:46-56`）。设置值补全默认；没有设置项的 mod 不进 `settings`。 */
export function selectionOfPreset(preset: ModPreset): ModSelection {
  const wire: Record<string, ModSettingsWire> = {}
  for (const mod of preset.mods) wire[mod.acronym] = mod.settings ?? {}
  return { acronyms: preset.mods.map((m) => m.acronym), settings: deserializeSelectedModSettings(preset.ruleset, wire) }
}

export type ModPresetStore = KvStore<ModPreset>

/** 生产实现：独立的 IndexedDB 库（与其余本地数据仓同一套约定）。键是预设的 `id`。 */
export const modPresetStore: ModPresetStore = createIdbStore<ModPreset>('osu-web-mod-presets', 'presets')

/** 某个模式的全部预设，按名字升序（官方 `Filter(Ruleset.ShortName == $0 && DeletePending == false).OrderBy(Name)`，`ModPresetColumn.cs:61-65`）。 */
export async function listModPresets(store: ModPresetStore, ruleset: RulesetId): Promise<ModPreset[]> {
  const all = await store.values()
  return all.filter((p) => p.ruleset === ruleset).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** 新建，或同一个 `id` 覆盖（编辑，`EditPresetPopover.cs:195-205`）。 */
export async function saveModPreset(store: ModPresetStore, preset: ModPreset): Promise<void> {
  await store.set(preset.id, preset)
}

/** 删除直接生效：官方先把 `DeletePending` 置真（软删除，设置页还能恢复，`DeleteModPresetDialog.cs:15`）；Q30 的最小形态不做回收站，这里直接从存储里删掉。 */
export async function deleteModPreset(store: ModPresetStore, id: string): Promise<void> {
  await store.del(id)
}

/**
 * 删除全部模组预设（300 设置页「删除全部模组预设」，官方 `ModPresetSettings.cs:36-102` 的 `deleteAllModPresets`）。直接生效，同 `deleteModPreset`。
 * 返回是否真的删掉了至少一个：一个都没有时界面给「没有可删」的提示（官方 `ModPresetSettings.cs:75`）。
 */
export async function deleteAllModPresets(store: ModPresetStore): Promise<boolean> {
  const ids = await store.keys()
  for (const id of ids) await store.del(id)
  return ids.length > 0
}

// ---- 预设与「当前选中」的关系 ------------------------------------------------------------------

/** 一个 mod 连同设置值的比较键：官方 `Mod.Equals` 比类型加每个设置值（`Mod.cs:242-249`）。设置值先补全默认再序列化，所以「条目是默认值」与「没有条目」同键。 */
function modKey(ruleset: RulesetId, acronym: string, settings: ModSettingValues): string {
  return `${acronym}:${JSON.stringify(serializeModSettings(ruleset, acronym, settings))}`
}

function presetModKeys(ruleset: RulesetId, mods: readonly PresetMod[]): Set<string> {
  return new Set(mods.map((mod) => modKey(ruleset, mod.acronym, deserializeModSettings(ruleset, mod.acronym, mod.settings))))
}

function selectionKeys(ruleset: RulesetId, selection: ModSelection): Set<string> {
  return new Set(selection.acronyms.map((acronym) => modKey(ruleset, acronym, settingsOfSelected(ruleset, selection.settings, acronym))))
}

/** 一组预设 mod 与当前选中是不是同一集合（官方 `new HashSet<Mod>(Preset.Mods).SetEquals(selectedMods.Where(non-System))`，`ModPresetPanel.cs:118`）。 */
export function presetModsMatchSelection(ruleset: RulesetId, mods: readonly PresetMod[], selection: ModSelection): boolean {
  const saved = presetModKeys(ruleset, mods)
  const current = selectionKeys(ruleset, selection)
  return saved.size === current.size && [...saved].every((key) => current.has(key))
}

/** 预设面板的「已选中」态：预设的 mod 集合与当前选中完全相同（`ModPresetPanel.updateActiveState`，`:116-119`）。设置值一改，面板就不再亮。 */
export function isPresetActive(preset: ModPreset, selection: ModSelection): boolean {
  return presetModsMatchSelection(preset.ruleset, preset.mods, selection)
}

/**
 * 取消应用：当前选中里与预设的 mod「同一个 mod、同样设置值」的拿掉，别的保留（官方 `selectedMods.Value.Except(Preset.Mods)`，`ModPresetPanel.cs:103-106`；
 * `Except` 用 `Mod.Equals`）。拿掉的 mod 的设置值随之丢掉，同 `setActiveMods`。
 */
export function removePresetMods(selection: ModSelection, preset: ModPreset): ModSelection {
  const saved = presetModKeys(preset.ruleset, preset.mods)
  const acronyms = selection.acronyms.filter((acronym) => !saved.has(modKey(preset.ruleset, acronym, settingsOfSelected(preset.ruleset, selection.settings, acronym))))
  const settings: Record<string, ModSettingValues> = {}
  for (const acronym of acronyms) {
    const values = selection.settings[acronym]
    if (values !== undefined) settings[acronym] = values
  }
  return { acronyms, settings }
}

/**
 * 应用：整份覆盖当前选中（官方 `selectedMods.Value = Preset.Mods.Concat(selectedSystemMods)`，`ModPresetPanel.cs:96-100`——覆盖，不是合并；
 * System 类 mod 官方保留，本站没有 System 类 mod）。设置值随预设一起写进选中 store，局内读的就是它（`SongSelect` 的 `onStart` 传 `modSettings`）。
 */
export function applyPreset(preset: ModPreset): void {
  const next = selectionOfPreset(preset)
  setActiveMods([...next.acronyms], next.settings)
}

// ---- 热键与右键菜单 ----------------------------------------------------------------------------

/** 官方 `toggleKeys`（`ModPresetColumn.cs:34`）：主键盘 1–9、0 依次切换前十个预设。 */
const PRESET_TOGGLE_CODES: readonly string[] = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0']

/** 这次按键切换第几个预设（从 0 数）；不响应返回 null。官方 `OnKeyDown`（`ModPresetColumn.cs:113-129`）：带 Ctrl / Alt / Super、按键重复都不处理。 */
export function presetIndexOfKey(event: { readonly code: string; readonly ctrlKey: boolean; readonly altKey: boolean; readonly metaKey: boolean; readonly repeat: boolean }): number | null {
  if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return null
  const index = PRESET_TOGGLE_CODES.indexOf(event.code)
  return index < 0 ? null : index
}

/** 预设面板的右键菜单（官方 `ModPresetPanel.ContextMenuItems`，`:151-155`）：编辑（Highlighted）、删除（Destructive），没有别的项。 */
export const PRESET_MENU_ENTRIES: readonly ContextMenuEntry[] = [
  // 33 段 C：标签是 getter（模块顶层的数据，语言一变就要变）；`ContextMenu.svelte` 在模板里读 `entry.label`。
  {
    kind: 'item',
    id: 'edit',
    get label() {
      return t(ModsStrings.edit)
    },
    tone: 'highlighted',
  },
  {
    kind: 'item',
    id: 'delete',
    get label() {
      return t(ModsStrings.delete)
    },
    tone: 'destructive',
  },
]

// ---- 名字与行 ---------------------------------------------------------------------------------

/** 新建 / 保存按钮的可用条件：名字不能全是空白（官方 `!string.IsNullOrWhiteSpace`，`AddPresetPopover.cs:111`、`EditPresetPopover.cs:152`）。名字原样存，不裁空白。 */
export function isPresetNameValid(name: string): boolean {
  return name.trim() !== ''
}

/** 官方 `ModType` 的枚举序（`ModType.cs:8-13`）：`AsOrdered` 按它排，注意 Conversion 在 Automation 之前，与面板的列序（`MOD_COLUMN_ORDER`）不同。 */
const MOD_TYPE_ORDER: readonly ModType[] = ['DifficultyReduction', 'DifficultyIncrease', 'Conversion', 'Automation', 'Fun', 'System']

export interface PresetRowSetting {
  readonly label: string
  readonly value: string
}

/** 一行：缩写 + 名字，加上非默认设置的「标签 / 值」（官方 `ModPresetRow`，`ModPresetRow.cs:34-90`）。 */
export interface PresetRow {
  readonly acronym: string
  readonly name: string
  readonly type: ModType
  readonly settings: readonly PresetRowSetting[]
}

/** 官方 `Mod.GetSettingTooltipText`（`Mod.cs:71-81`）：布尔写 On / Off，其余是绑定值的 `ToString()`；osu、catch 的 DA 把 CS、AR 写成 `N1`（`OsuModDifficultyAdjust.cs:61-75`）。 */
function settingValueText(ruleset: RulesetId, acronym: string, rule: SettingRule, value: ModSettingValue): string {
  if (typeof value === 'boolean') return value ? 'On' : 'Off'
  if (typeof value === 'string') return enumOptionLabel(value)
  if (value === null) return ''
  if (acronym === 'DA' && (ruleset === 'osu' || ruleset === 'catch') && (rule.key === 'circle_size' || rule.key === 'approach_rate')) return value.toFixed(1)
  return String(Number(value.toFixed(5)))
}

/** 预设里每个 mod 的设置描述：只列非默认的，按规则表的顺序（官方 `Mod.SettingDescription`，`Mod.cs:51-65`）。 */
function settingDescription(ruleset: RulesetId, acronym: string, values: ModSettingValues): PresetRowSetting[] {
  const out: PresetRowSetting[] = []
  for (const rule of settingRulesFor(ruleset, acronym)) {
    const value = values[rule.key] ?? rule.default
    if (isDefaultSetting(rule, value)) continue
    out.push({ label: rule.label, value: settingValueText(ruleset, acronym, rule, value) })
  }
  return out
}

/** 预设的 mod 行，按官方 `AsOrdered`（先按类型枚举序、再按缩写，`ModExtensions.cs:35-37`）排。目录里没有的缩写（预设是旧版本存的）不出行。 */
export function presetRowsOf(preset: ModPreset): PresetRow[] {
  const catalogue = [...coreModsForRuleset(preset.ruleset), ...challengeModsForRuleset(preset.ruleset)]
  const settings = selectionOfPreset(preset).settings
  const rows: PresetRow[] = []
  for (const mod of preset.mods) {
    const def = catalogue.find((m) => m.acronym === mod.acronym)
    if (def === undefined) continue
    rows.push({ acronym: def.acronym, name: def.name, type: def.type, settings: settingDescription(preset.ruleset, def.acronym, settingsOfSelected(preset.ruleset, settings, def.acronym)) })
  }
  return rows.sort((a, b) => MOD_TYPE_ORDER.indexOf(a.type) - MOD_TYPE_ORDER.indexOf(b.type) || (a.acronym < b.acronym ? -1 : a.acronym > b.acronym ? 1 : 0))
}

/**
 * Mods 搜索框对预设列的过滤（官方 `ModPresetPanel.FilterTerms`，`ModPresetPanel.cs:123-138`：名字、描述，再加每个 mod 的名字 / 缩写 / 描述；
 * `SearchContainer.performFilter`，`SearchContainer.cs:121-153`：搜索词按空格拆开，每个词都要被某一项包含，不分大小写）。
 * 本站的 mod 目录没有 mod 描述，所以那一项不参与。
 */
export function presetMatchesSearch(preset: ModPreset, query: string): boolean {
  const words = query.split(' ').filter((word) => word !== '')
  if (words.length === 0) return true
  const terms = [preset.name, preset.description, ...presetRowsOf(preset).flatMap((row) => [row.name, row.acronym])].map((term) => term.toLowerCase())
  return words.every((word) => terms.some((term) => term.includes(word.toLowerCase())))
}

/** 取消应用写进选中 store（`removePresetMods` 的 store 版本）。 */
export function unapplyPreset(preset: ModPreset): void {
  const current = get(activeModsStore)
  const next = removePresetMods({ acronyms: current.acronyms, settings: current.settings }, preset)
  setActiveMods([...next.acronyms], next.settings)
}

// ===================================================================================================
// 规则表（22j）：官方 `pinned-b11b274d` 的 mod 预设，逐行带 `file:line`。路径前缀：OM = `osu.Game/Overlays/Mods/`，OG = `osu.Game/Rulesets/Mods/`。
// 做 = 本站落地；不做 = 理由；差异 = 与官方不同的做法与理由。界面常量（尺寸、颜色角色、时序）的落点写在 `ModPresetColumn.svelte` / `ModPresetPopover.svelte` /
// `ModPresetRows.svelte` 各自的注释与样式规则里，这里只列行为规则。
//
// 一、数据
//   OG/ModPreset.cs:19-74         预设 = Ruleset + Name + Description + Mods（`Mods` 存成 `APIMod[]` 的 JSON，`:57-61`、`:67-68`）+ DeletePending          做：`ModPreset` = ruleset / name / description / mods（`PresetMod[]`，即 APIMod 形状）
//   OG/ModPreset.cs:46-56         读 `Mods`：逐个 `APIMod.ToMod(ruleset)`，设置缺省取默认                                                          做：`selectionOfPreset`（`deserializeSelectedModSettings`）
//   osu.Game/Online/API/APIMod.cs:36-47  写：只写非默认设置，键 = snake_case，值 = 底层值；:80 全默认不写 `settings`                                做：`presetModsOf`（`serializeSelectedModSettings`，22i）
//   OG/ModPreset.cs:24-25         主键 Guid                                                                                                          差异：本地 `generateId()`（`kvStore.ts`）
//   OG/ModPreset.cs:19            官方存 Realm（`ModPreset : RealmObject`）                                                                                                       差异：IndexedDB 独立库 `osu-web-mod-presets`（Q30：存储走 IndexedDB 封装，不是内存）
//
// 二、列（OM/ModPresetColumn.cs）
//   :24,39-40                     预设列是一个 `ModSelectColumn`，强调色 Orange1，列头「Personal Presets」                                            做：列头「个人预设」，强调色用本站的橙（`--warning`，色值本站自选，SPEC §0）
//   OM/ModSelectOverlay.cs:322-328, SongSelect.cs:333   `ShowPresets` 为真才建预设列，且是第一列；选歌页为真                                          做：Mods 浮层的第一列（卡片网格左边）
//   :61-65                        只列当前模式（`Ruleset.ShortName`）、没被软删除的预设，按 Name 升序                                                  做：`listModPresets`（`localeCompare`，Realm 对字符串排序的细节没有逐字复刻）
//   :32,53,77-79                  没有预设时宽 200（`WIDTH - 120`），有预设时 320，200 ms OutQuint 变宽                                              做：`.mp-col` 宽 + 浮层整体宽同步过渡（`SongSelect.svelte` 的 `data-has-presets`）
//   :81-85                        没有预设：不画预设面板，只剩「+」                                                                                   做
//   :93-97                        第 i 张卡的序号 = i < 10 ? (i + 1) % 10 : 无                                                                      做：开关区的序号
//   :34,113-129                   主键盘 1–9、0 切换第 N 张卡；Ctrl / Alt / Super、按键重复不处理                                                    做：`presetIndexOfKey`；`SongSelect.svelte` 的 `handleModHotkey` 分发，那里已判断浮层开着、焦点不在文本框、定制区收起
//   :42-44                        「+」钮是列里的最后一项                                                                                             做
//   OM/ModPresetPanel.cs:123-138  过滤词：名字、描述、每个 mod 的名字 / 缩写 / 描述；`SearchContainer.cs:121-153` 词按空格拆，每个词都要被某一项包含    做：`presetMatchesSearch`（mod 描述本站目录没有，不参与）
//   OM/ModSelectColumn.cs:73      官方列是斜切的平行四边形（`Shear = OsuGame.SHEAR`）                                                                                            差异：列是矩形，卡片各自斜切（本站 Mods 浮层没有分列，见 `SongSelect.svelte` 的 43j 规则表）
//   OM/ModSelectOverlay.cs:497-507, 563-570  官方列的进出场与其它列同一套（逐列错开 30 ms，偶数序从上方、奇数序从下方；预设列是第一列、序号 0，从上方飞入）                                                                  做（49c）：预设列占序号 0（`modOverlayMotion.ts` 的 `planModColumns`），类型列从序号 1 起，延迟 30·n ms、方向交替；列出现音同序号
//
// 三、预设面板（OM/ModPresetPanel.cs）
//   :44-45                        标题 = 名字，说明 = 描述                                                                                           做：标题 + 单行说明（超长截断）
//   :48-49                        开关区宽：待机 24、展开 40                                                                                          做
//   :54,56-68,77-80               强调色 Orange1；开关区放序号，未选中 0.4 透明、选中 1                                                              做
//   :116-119                      「已选中」= 预设的 mod 集合与当前选中（去掉 System 类）的集合相等；设置值一变就不再亮                               做：`isPresetActive`（比较键 = 缩写 + 补全默认之后的线上形状，对应 `Mod.Equals`，OG/Mod.cs:242-249）
//   :83-89,91-101                 点击：未选中 ⇒ `Select`，已选中 ⇒ `Deselect`                                                                        做
//   :96-100                       `Select`：`selectedMods = Preset.Mods + 当前选中里的 System 类 mod（与预设不冲突的）` —— 覆盖，不是合并             做：`applyPreset` 整份覆盖，设置值一起写进选中 store；System 类 mod 本站没有
//   :103-106                      `Deselect`：`selectedMods.Except(Preset.Mods)`（`Mod.Equals`：同类型、同设置值才算同一个）                           做：`unapplyPreset` / `removePresetMods`
//   OM/ModSelectOverlay.cs:380-405  定制区「由 mod 展开」只在 `ModPanel.Select()` 置 `PendingConfiguration` 时触发（预设的 `Select` 不走它）          做（49c）：定制区只在用户点卡 / 按热键选上 DA 时展开（`addedModsRequiringConfiguration` 带 `picked`，选歌页在点选时登记 `notePickedMod`），应用带 DA 的预设不展开
//   :151-155                      右键菜单：编辑（Highlighted）、删除（Destructive）                                                                  做：`PRESET_MENU_ENTRIES`，复用 43r 的 `ContextMenu.svelte`
//   :142-147                      悬停提示 = `ModPresetTooltip`                                                                                      做：见第六节
//
// 四、新建（OM/AddPresetButton.cs、OM/AddPresetPopover.cs）
//   AddPresetButton.cs:46         `Enabled = selectedMods.Any()`：选中为空，「+」不可用                                                               做
//   AddPresetButton.cs:47-52      变成不可用时 `Active = false`（弹层随之收起）                                                                      做
//   AddPresetButton.cs:54-64      `Active` ⇒ 弹出弹层、「+」亮橙；再点（或弹层收起）⇒ 收起                                                           做：「+」是切换钮
//   AddPresetPopover.cs:54-67     两个带标签的文本框：Name、Description                                                                              做
//   AddPresetPopover.cs:77-85     「Add preset」钮                                                                                                   做：「添加预设」
//   AddPresetPopover.cs:107       打开时焦点在 Name 框                                                                                                做
//   AddPresetPopover.cs:109-112   名字全是空白（`IsNullOrWhiteSpace`）⇒ 钮不可用                                                                  做：`isPresetNameValid`
//   AddPresetPopover.cs:115-125   Select 键（Enter）触发「Add preset」                                                                                做：文本框里 Enter
//   AddPresetPopover.cs:127-138   创建：Name / Description 原样存，`Mods = selectedMods.Where(非 System)`，Ruleset = 当前模式；然后收起弹层           做：`newModPreset` + `saveModPreset`
//   AddPresetPopover.cs:140-145   弹层收起 ⇒ 「+」`Active = false`                                                                                  做
//   OsuPopover.cs:85-89, framework PopoverContainer.cs:187-191, Popover.cs:36-42  点弹层以外收起；Esc 收起                                                                                      做；打开期间登记浮层门（`overlayGate.ts` 的 `'popover'`），屏幕热键不响应
//   OsuPopover.cs:59-75           官方弹出 / 收起：缩放 0.7 ↔ 1 + 淡入淡出，进场缩放是 OutElasticHalf                                                  差异：缩放用 OutQuint，不做弹性
//
// 五、重命名 / 编辑（OM/EditPresetPopover.cs）
//   :65-80                        Name、Description 预填                                                                                              做
//   :81-107,183                   一块高 100 的滚动区，列出预设里的 mod 行（`AsOrdered`）                                                             做：`presetRowsOf` + `ModPresetRows.svelte`
//   :117-128,175-179,184,187-193  「Use current mods」：只在选中非空且与弹层里的 mod 列表不同时可用；点它只替换弹层里的列表，不落盘                  做：`presetModsMatchSelection`
//   :129-140,150-153,195-205      「Save」：名字非空白才可用；写回 Name、Description、Mods；收起                                                     做
//   :163-173                      Enter 触发 Save                                                                                                     做
//   :65-72,199                    官方「重命名」就是编辑里改 Name，没有单独的入口                                                                     做：右键 → 编辑
//
// 六、悬停提示与行（OM/ModPresetTooltip.cs、OM/ModPresetRow.cs、OG/Mod.cs、OG/ModExtensions.cs）
//   ModPresetTooltip.cs:74-85     描述非空才显示描述；下面是预设里每个 mod 的行，`AsOrdered`                                                          做
//   OG/ModExtensions.cs:35-37     `AsOrdered` = 按 `ModType` 枚举序（OG/ModType.cs:8-13，Conversion 在 Automation 前），再按缩写                       做：`presetRowsOf`
//   ModPresetRow.cs:34-59         一行 = 缩写小开关 + mod 名                                                                                           做：缩写代替官方图标（图标属 `ppy.osu.Game.Resources`，不可抄）
//   ModPresetRow.cs:60-90         有非默认设置时下面列「设置名 / 值」两列                                                                              做
//   OG/Mod.cs:51-65               `SettingDescription`：只列非默认设置，按设置声明顺序                                                                 做：`settingDescription`（规则表顺序）
//   OG/Mod.cs:71-81               布尔写 On / Off，其余是绑定值的 `ToString()`                                                                          做；数字取 5 位小数去尾 0；osu / catch 的 DA 把 CS、AR 写成 `N1`（`OsuModDifficultyAdjust.cs:61-75`）
//
// 七、删除（OM/DeleteModPresetDialog.cs、osu.Game/Overlays/Dialog/DeletionDialog.cs、DangerousActionDialog.cs）
//   DeleteModPresetDialog.cs:12-16  确认框正文 = 预设名；确认 ⇒ `DeletePending = true`                                                               做：确认即删，从存储里直接移除。官方是软删除（设置页 `ModPresetSettings.cs:50-99` 还能「恢复最近删除的」）；Q30 的最小形态不做回收站、不做撤销（故事 185）
//   DeletionDialog.cs:14-18       标题「Are you sure you want to delete the following:」                                                             做：「确定要删除以下内容吗？」
//   DangerousActionDialog.cs:37-49  按钮：危险钮（按住确认）在前，取消在后                                                                            做：复用 42 号票的 `ConfirmDialog`（`dangerous`，按住确认；数字键 1 立即确认）
//   ModPresetSettings.cs:38-45    设置页「删除全部预设」                                                                                              不做：入口按故事 533 挂在 Mods 浮层，不藏进设置页；最小形态只要单个删除


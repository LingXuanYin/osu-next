// 39i：皮肤布局 JSON 的解析层（官方 `SkinLayoutInfo` / `SerialisedDrawableInfo`，`pinned-b11b274d`）。
//
// 官方没有 `skin.json`：每个可换肤容器一个同名文件，文件名 = `GlobalSkinnableContainers` 的值 + `.json`（`Skin.cs:120-122`，枚举 `GlobalSkinnableContainers.cs:11-21`），
// 逐个读入、解析成 `SkinLayoutInfo`（`Skin.cs:133`、`:232-281`）：`DrawableInfo` 是「玩法短名（没有玩法就是 `global`，`SkinLayoutInfo.cs:20`、`:42-49`）→ 部件列表」。
// 每个部件 = 类型名、位置、旋转、缩放、宽高、锚点、原点、设置、子部件（`SerialisedDrawableInfo.cs:30-51`）。
//
// 本模块只做「读成数据」：解析、命名空间迁移、版本迁移。类型怎么对应到本仓的 HUD 部件见 `hudComponentOfType`；有没有人消费由上层决定：
// `MainHUDComponents` 由游玩 HUD 消费（`hudSkinPlan.ts`），`SongSelect` / `Playfield` 由 `SkinLayoutLayer.svelte` 消费（本仓可摆放的类型照锚点 / 位置 / 缩放挂上，
// 不认识的类型忽略）。
//
// 已知偏离（不是官方行为）：官方在 `isValidDrawable`（`Skin.cs:271-295`）里丢掉「不是 `ISerialisableDrawable`」的类型；本仓不认识官方的全部类型，
// 所以所有条目都留在数据里，认不得的类型由消费方（`hudComponentOfType` 返回 null）忽略。

export const SKINNABLE_CONTAINERS = ['MainHUDComponents', 'SongSelect', 'Playfield'] as const
export type SkinnableContainer = (typeof SKINNABLE_CONTAINERS)[number]

/** `Skin.cs:122`：`$"{skinnableTarget}.json"`。 */
export function layoutFileName(container: SkinnableContainer): string {
  return `${container}.json`
}

/** `SkinLayoutInfo.cs:31`。 */
export const LATEST_LAYOUT_VERSION = 1

/** 官方遍历库里全部 `RulesetInfo` 做迁移（`Skin.cs:319-324`）；本仓的四个玩法，短名即 `RulesetInfo.ShortName`（catch 是 `fruits`）。 */
export const KNOWN_RULESET_SHORT_NAMES: readonly string[] = ['osu', 'taiko', 'fruits', 'mania']

/** `SkinLayoutInfo.cs:20`。 */
const GLOBAL_IDENTIFIER = 'global'

export interface SerialisedDrawable {
  /** 类型的短名（`Type.Name`，去掉命名空间与程序集），如 `LegacyScoreCounter`。 */
  readonly type: string
  readonly position: { readonly x: number; readonly y: number }
  readonly rotation: number
  readonly scale: { readonly x: number; readonly y: number }
  readonly width: number | null
  readonly height: number | null
  /** framework 的 `Anchor` 位标志（`Drawable.cs:2715-2762`），用 `anchorFractions` 取分量。 */
  readonly anchor: number
  readonly origin: number
  readonly usesFixedAnchor: boolean
  readonly settings: Readonly<Record<string, unknown>>
  readonly children: readonly SerialisedDrawable[]
}

export interface SkinLayoutInfo {
  version: number
  /** 键是玩法短名或 `global`。 */
  readonly drawableInfo: Map<string, SerialisedDrawable[]>
}

/** `Drawable.cs:2732-2757`：y0 = 1、y1 = 2、y2 = 4、x0 = 8、x1 = 16、x2 = 32。没有任何位（或 `Custom`）按左上算。 */
export function anchorFractions(flags: number): { x: 0 | 0.5 | 1; y: 0 | 0.5 | 1 } {
  const x = flags & 16 ? 0.5 : flags & 32 ? 1 : 0
  const y = flags & 2 ? 0.5 : flags & 4 ? 1 : 0
  return { x, y }
}

const ANCHOR_NAMES: Readonly<Record<string, number>> = {
  TopLeft: 9,
  TopCentre: 17,
  TopRight: 33,
  CentreLeft: 10,
  Centre: 18,
  CentreRight: 34,
  BottomLeft: 12,
  BottomCentre: 20,
  BottomRight: 36,
}

/** 官方迁移 1 里被挪走的连击件（`Skin.cs:310-313`，按 `Type.Name` 比）。 */
const COMBO_COUNTER_TYPES: ReadonlySet<string> = new Set(['LegacyDefaultComboCounter', 'DefaultComboCounter', 'ArgonComboCounter'])

/** 命名空间迁移（`Skin.cs:237-240`），按官方的顺序逐条做文本替换。 */
function migrateNamespaces(text: string): string {
  return text
    .replaceAll('osu.Game.Screens.Play.SongProgress', 'osu.Game.Screens.Play.HUD.DefaultSongProgress')
    .replaceAll('osu.Game.Screens.Play.HUD.LegacyComboCounter', 'osu.Game.Skinning.LegacyComboCounter')
    .replaceAll('osu.Game.Skinning.LegacyComboCounter', 'osu.Game.Skinning.LegacyDefaultComboCounter')
    .replaceAll('osu.Game.Screens.Play.HUD.PerformancePointsCounter', 'osu.Game.Skinning.Triangles.TrianglesPerformancePointsCounter')
    .replaceAll('osu.Game.Screens.Play.HUD.UnstableRateCounter', 'osu.Game.Skinning.Triangles.TrianglesUnstableRateCounter')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Newtonsoft 反序列化大小写不敏感：`x` / `X` 都认。 */
function pick(source: Record<string, unknown>, key: string): unknown {
  if (key in source) return source[key]
  const lower = key.toLowerCase()
  for (const k of Object.keys(source)) if (k.toLowerCase() === lower) return source[k]
  return undefined
}

function num(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function vec(value: unknown, fallback: { x: number; y: number }): { x: number; y: number } {
  if (!isRecord(value)) return fallback
  return { x: num(pick(value, 'x'), fallback.x), y: num(pick(value, 'y'), fallback.y) }
}

function anchorOf(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'string') return ANCHOR_NAMES[value] ?? 9
  return 9
}

/** 类型名 `osu.Game.Skinning.LegacyScoreCounter, osu.Game, Version=…` → `LegacyScoreCounter`。 */
function shortTypeName(full: string): string {
  const withoutAssembly = full.split(',')[0]!.trim()
  return withoutAssembly.slice(withoutAssembly.lastIndexOf('.') + 1)
}

function readDrawable(raw: unknown): SerialisedDrawable | null {
  if (!isRecord(raw)) return null
  const type = pick(raw, 'Type')
  if (typeof type !== 'string' || type.length === 0) return null
  const children = pick(raw, 'Children')
  const settings = pick(raw, 'Settings')
  const width = pick(raw, 'Width')
  const height = pick(raw, 'Height')
  return {
    type: shortTypeName(type),
    position: vec(pick(raw, 'Position'), { x: 0, y: 0 }),
    rotation: num(pick(raw, 'Rotation'), 0),
    scale: vec(pick(raw, 'Scale'), { x: 1, y: 1 }),
    width: typeof width === 'number' ? width : null,
    height: typeof height === 'number' ? height : null,
    anchor: anchorOf(pick(raw, 'Anchor')),
    origin: anchorOf(pick(raw, 'Origin')),
    usesFixedAnchor: pick(raw, 'UsesFixedAnchor') === true,
    settings: isRecord(settings) ? settings : {},
    children: Array.isArray(children) ? children.map(readDrawable).filter((d): d is SerialisedDrawable => d !== null) : [],
  }
}

function readList(raw: unknown): SerialisedDrawable[] | null {
  if (!Array.isArray(raw)) return null
  return raw.map(readDrawable).filter((d): d is SerialisedDrawable => d !== null)
}

/**
 * 解析一个容器的布局文件。读不出来（不是合法 JSON、是 `null`）返回 null，等价官方捕获异常后跳过这个容器（`Skin.cs:129-142`）。
 * `rulesetShortNames`：迁移 1 要给「每个已知玩法」各补一份连击件（官方遍历库里全部 `RulesetInfo`，`Skin.cs:319-324`）。
 */
export function parseSkinLayoutInfo(jsonText: string, container: SkinnableContainer, rulesetShortNames: readonly string[]): SkinLayoutInfo | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(migrateNamespaces(jsonText))
  } catch {
    return null
  }

  const layout: SkinLayoutInfo = { version: LATEST_LAYOUT_VERSION, drawableInfo: new Map() }
  if (Array.isArray(parsed)) {
    // 旧格式：裸的部件列表，全部归全局，版本 0（`Skin.cs:253-264`）
    const list = readList(parsed)
    if (list === null) return null
    layout.version = 0
    layout.drawableInfo.set(GLOBAL_IDENTIFIER, list)
  } else if (isRecord(parsed)) {
    // 缺 Version 时取字段初值（最新版，`SkinLayoutInfo.cs:33-34`）
    layout.version = num(pick(parsed, 'Version'), LATEST_LAYOUT_VERSION)
    const info = pick(parsed, 'DrawableInfo')
    if (isRecord(info)) {
      for (const [key, value] of Object.entries(info)) {
        const list = readList(value)
        if (list !== null) layout.drawableInfo.set(key, list)
      }
    }
  } else {
    return null
  }

  for (let v = layout.version + 1; v <= LATEST_LAYOUT_VERSION; v++) applyMigration(layout, container, v, rulesetShortNames)
  layout.version = LATEST_LAYOUT_VERSION
  return layout
}

function applyMigration(layout: SkinLayoutInfo, container: SkinnableContainer, version: number, rulesetShortNames: readonly string[]): void {
  if (version !== 1) return
  // 迁移 1：连击件从全局 HUD 挪到每个玩法（`Skin.cs:301-328`）
  const global = layout.drawableInfo.get(GLOBAL_IDENTIFIER)
  if (container !== 'MainHUDComponents' || global === undefined) return
  const combos = global.filter((d) => COMBO_COUNTER_TYPES.has(d.type))
  layout.drawableInfo.set(
    GLOBAL_IDENTIFIER,
    global.filter((d) => !COMBO_COUNTER_TYPES.has(d.type)),
  )
  for (const ruleset of rulesetShortNames) {
    const existing = layout.drawableInfo.get(ruleset)
    layout.drawableInfo.set(ruleset, existing ? [...existing, ...combos] : combos)
  }
}

/** 某个玩法（`null` = 全局）在这份布局里的部件列表；没有这一项返回 undefined（官方 `TryGetDrawableInfo` 为假，`SkinLayoutInfo.cs:42-43`）。 */
export function layoutDrawables(layout: SkinLayoutInfo, rulesetShortName: string | null): readonly SerialisedDrawable[] | undefined {
  return layout.drawableInfo.get(rulesetShortName ?? GLOBAL_IDENTIFIER)
}

/** `flowKeyCounter`：#158 的 Flow 按键计数器（官方 `FlowKeyCounterDisplay`，b1419e36），与原有按键计数器并存，所以单独一个角色（不顶替 `keyCounter` 的条目）。 */
export type HudRole = 'health' | 'score' | 'accuracy' | 'combo' | 'keyCounter' | 'flowKeyCounter' | 'songProgress' | 'hitError'
/** `legacy`：旧版皮肤的位图件（官方 `Legacy*`）；`builtin`：本仓的内置外观（官方 `Argon*` 与 Triangles 的 `Default*`，本仓只有一套内置外观）。 */
export type HudFamily = 'legacy' | 'builtin'

const HUD_COMPONENT_TYPES: Readonly<Record<string, { role: HudRole; family: HudFamily }>> = {
  LegacyHealthDisplay: { role: 'health', family: 'legacy' },
  ArgonHealthDisplay: { role: 'health', family: 'builtin' },
  DefaultHealthDisplay: { role: 'health', family: 'builtin' },
  LegacyScoreCounter: { role: 'score', family: 'legacy' },
  ArgonScoreCounter: { role: 'score', family: 'builtin' },
  DefaultScoreCounter: { role: 'score', family: 'builtin' },
  LegacyAccuracyCounter: { role: 'accuracy', family: 'legacy' },
  ArgonAccuracyCounter: { role: 'accuracy', family: 'builtin' },
  DefaultAccuracyCounter: { role: 'accuracy', family: 'builtin' },
  LegacyDefaultComboCounter: { role: 'combo', family: 'legacy' },
  LegacyManiaComboCounter: { role: 'combo', family: 'legacy' },
  ArgonComboCounter: { role: 'combo', family: 'builtin' },
  ArgonManiaComboCounter: { role: 'combo', family: 'builtin' },
  DefaultComboCounter: { role: 'combo', family: 'builtin' },
  LegacyKeyCounterDisplay: { role: 'keyCounter', family: 'legacy' },
  ArgonKeyCounterDisplay: { role: 'keyCounter', family: 'builtin' },
  DefaultKeyCounterDisplay: { role: 'keyCounter', family: 'builtin' },
  FlowKeyCounterDisplay: { role: 'flowKeyCounter', family: 'builtin' },
  // 歌曲进度：旧版是圆形（`LegacySongProgress`）、其余是条（Argon / Default 都画成本仓的 Argon 条）。
  LegacySongProgress: { role: 'songProgress', family: 'legacy' },
  ArgonSongProgress: { role: 'songProgress', family: 'builtin' },
  DefaultSongProgress: { role: 'songProgress', family: 'builtin' },
  // 误差条三种（#10 A7、A15）：竖条 `BarHitErrorMeter`、彩色方块条 `ColourHitErrorMeter`、旧版横条 `LegacyBarHitErrorMeter`；种类见 `hitErrorMeterKind`。都不用位图。
  BarHitErrorMeter: { role: 'hitError', family: 'builtin' },
  ColourHitErrorMeter: { role: 'hitError', family: 'builtin' },
  LegacyBarHitErrorMeter: { role: 'hitError', family: 'legacy' },
}

/** 误差条的种类：`bar` 竖条（`BarHitErrorMeter`）、`colour` 彩色方块条（`ColourHitErrorMeter`）、`legacyBar` 旧版横条（`LegacyBarHitErrorMeter`）。 */
export type HitErrorMeterKind = 'bar' | 'colour' | 'legacyBar'

const HIT_ERROR_METER_KINDS: Readonly<Record<string, HitErrorMeterKind>> = { BarHitErrorMeter: 'bar', ColourHitErrorMeter: 'colour', LegacyBarHitErrorMeter: 'legacyBar' }

/** 布局里的类型名是哪种误差条；不是误差条返回 null。 */
export function hitErrorMeterKind(typeName: string): HitErrorMeterKind | null {
  return HIT_ERROR_METER_KINDS[typeName] ?? null
}

/** 布局里的类型名对应本仓哪一件可替换的 HUD 部件；不是这几件（底板、其他误差条种类……）返回 null。 */
export function hudComponentOfType(typeName: string): { role: HudRole; family: HudFamily } | null {
  return HUD_COMPONENT_TYPES[typeName] ?? null
}

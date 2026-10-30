// mania 逐列贴图与列类型的纯规则（39h 第一阶段）。不依赖 Pixi、不读皮肤实例：调用方把"导入皮肤里
// 有没有这个文件"作为回调 `exists` 传进来，本模块只按官方的回落顺序挑出第一个答案。
//
// 官方出处（`pinned-b11b274d`，只读核对）：
//   - 列类型 `1`/`2`/`S`：`osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyManiaColumnElement.cs:33-40`。
//     特殊列固定 `S`；其余按舞台内局部下标到两端的距离取奇偶，偶数距离 `1`、奇数距离 `2`。
//   - 中间特殊列：`osu.Game.Rulesets.Mania/Beatmaps/StageDefinition.cs:32`
//     `IsSpecialColumn(column) => Columns % 2 == 1 && column == Columns / 2`，`column` 是舞台内局部下标
//     （`osu.Game.Rulesets.Mania/UI/Stage.cs:136-138` 的循环变量）。只有奇数键位有中间列，按舞台判定。
//   - 单级 `GetAnimationFromLookup`：`LegacyNotePiece.cs:84-102`，`cfg(lookup) ?? "mania-note{F}{后缀}"`，
//     再 `skin.GetAnimation(...)`；后缀由 lookup 决定（头 `H`、尾 `T`、普通与回落 `""`）。
//   - 音符 `LegacyNotePiece.cs:82`、身 `LegacyBodyPiece.cs:45-46`（`HoldNoteBodyImage` → `mania-note{F}L`）、
//     按键 `LegacyKeyArea.cs:38-42`（`KeyImage`/`KeyImageDown` → `mania-key{F}`/`mania-key{F}D`）：单级。
//   - 长条头 `LegacyHoldNoteHeadPiece.cs:46-50`：`GetAnimationFromLookup(HoldNoteHeadImage) ?? GetAnimationFromLookup(NoteImage)`。
//   - 长条尾 `LegacyHoldNoteTailPiece.cs:55-60`：`… HoldNoteTailImage ?? … HoldNoteHeadImage ?? … NoteImage`。
//
// 官方的 `??` 只看"配置里有没有声明这个键"：声明了就以它为准，文件缺失时该级返回 null、交给外层 `??`
// 决定要不要继续；没声明则求值回落名，回落名缺文件同样返回 null。整条链都 null 时，最末一级若是
// 声明的名字，`LegacyNotePiece.load` 的 `GetAnimation(skin) ?? Empty()` 得到空（hidden）；若最末一级
// 是回落名，官方会去默认皮肤里找同名文件（其中有官方内置图），本仓对应为 builtin（内置图代替，版权边界）。

/** 官方 `FallbackColumnIndex` 的三种取值。 */
export type ManiaColumnKind = 'S' | '1' | '2'

/** 逐列要取的元素种类。`note` 是单键音符，`head`/`tail`/`body` 是长条的三段，`key`/`keyDown` 是按键的两态。 */
export type ManiaColumnElement = 'note' | 'head' | 'tail' | 'body' | 'key' | 'keyDown'

/** 挑选的结果：`texture` 是导入皮肤里的文件名（不带扩展名）；`hidden` 是官方的"空"；`builtin` 是回落本仓内置。 */
export type ManiaColumnPick =
  | { readonly kind: 'texture'; readonly name: string }
  | { readonly kind: 'hidden' }
  | { readonly kind: 'builtin' }

/** 链上的一级：`declared` 是配置里的键名（`NoteImage{c}` 族），`fallback` 是这一级的回落文件名。 */
interface Level {
  readonly declared: string
  readonly fallback: string
}

/**
 * 某列列类型。`localColumn` 是舞台内局部下标（0 起），`perStageColumns` 是该舞台的列数。
 * 中间特殊列只在奇数列数的舞台里出现，且只有正中那一列（官方 `StageDefinition.IsSpecialColumn`）。
 */
export function maniaColumnKind(localColumn: number, perStageColumns: number): ManiaColumnKind {
  if (perStageColumns % 2 === 1 && localColumn === Math.trunc(perStageColumns / 2)) return 'S'
  const distanceToEdge = Math.min(localColumn, perStageColumns - 1 - localColumn)
  return distanceToEdge % 2 === 0 ? '1' : '2'
}

/** 某元素按官方调用链排列的各级（见文件头）。`globalColumn` 是全局列下标：官方 `GetColumnSkinConfig` 用 `Column.Index`。 */
function levelsOf(element: ManiaColumnElement, globalColumn: number, kind: ManiaColumnKind): readonly Level[] {
  const c = globalColumn
  switch (element) {
    case 'note':
      return [{ declared: `NoteImage${c}`, fallback: `mania-note${kind}` }]
    case 'head':
      return [
        { declared: `NoteImage${c}H`, fallback: `mania-note${kind}H` },
        { declared: `NoteImage${c}`, fallback: `mania-note${kind}` },
      ]
    case 'tail':
      return [
        { declared: `NoteImage${c}T`, fallback: `mania-note${kind}T` },
        { declared: `NoteImage${c}H`, fallback: `mania-note${kind}H` },
        { declared: `NoteImage${c}`, fallback: `mania-note${kind}` },
      ]
    case 'body':
      return [{ declared: `NoteImage${c}L`, fallback: `mania-note${kind}L` }]
    case 'key':
      return [{ declared: `KeyImage${c}`, fallback: `mania-key${kind}` }]
    case 'keyDown':
      return [{ declared: `KeyImage${c}D`, fallback: `mania-key${kind}D` }]
  }
}

/**
 * 按官方的 `??` 结构挑出某列某元素的贴图。`imageLookups` 是 `[Mania]` 段解码出的原始键值（键名如
 * `NoteImage2`，值是文件名，不带扩展名）；`exists(name)` 回答"导入皮肤里有没有这个文件"。
 *
 * 逐级求值（每级都是官方的一次 `GetAnimationFromLookup`）：声明了就只看声明的文件；没声明就看回落文件。
 * 某级存在即返回；全部缺失时，看最末一级：声明的 → `hidden`（官方空），回落的 → `builtin`。
 */
export function pickManiaColumnTexture(
  element: ManiaColumnElement,
  globalColumn: number,
  kind: ManiaColumnKind,
  imageLookups: Readonly<Record<string, string>>,
  exists: (name: string) => boolean,
): ManiaColumnPick {
  let lastLevelDeclared = false
  for (const level of levelsOf(element, globalColumn, kind)) {
    const declared = imageLookups[level.declared]
    if (declared !== undefined) {
      if (exists(declared)) return { kind: 'texture', name: declared }
      lastLevelDeclared = true
    } else {
      if (exists(level.fallback)) return { kind: 'texture', name: level.fallback }
      lastLevelDeclared = false
    }
  }
  return lastLevelDeclared ? { kind: 'hidden' } : { kind: 'builtin' }
}

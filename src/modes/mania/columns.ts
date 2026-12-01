// mania 列号换算：**两套独立坐标系，故意拆成两个互不调用的函数**（20 号票正文："两套 x 坐标
// 不能混——一套是 `.osu` 格式里的 x 编码……另一套是屏幕布局。合并两者会直接损坏谱面解析"）。
//
//   - `columnFromX`：格式解码——把 `.osu` 存的原始 x（0..512，均匀 512/列数编码，逐字对照官方
//     `LegacyPatternGenerator.GetColumn(float position, allowSpecial:false)`，
//     `git show pinned-b11b274d:osu.Game.Rulesets.Mania/Beatmaps/Patterns/Legacy/LegacyPatternGenerator.cs`
//     只读核对）换算成 0-based 列号。**永远不读画布尺寸**。
//   - `columnScreenX`：屏幕布局——把列号换算成画布像素横坐标。**永远不读 `.osu` x**。
//   - `columns.test.mts` 用类型签名本身（两个函数的参数列表完全不相交）加一条运行期断言防止
//     未来有人把两者的输入喂反。
//
// **双舞台拆分**（20 号票正文："双舞台渲染能力必做……转换器对列数 > 10 的谱面自动拆分成两个舞台"）
// 逐字对照官方 `ManiaBeatmapConverter` 构造函数（同一份 `git show`）：
//   `IsForCurrentRuleset && TargetColumns > MAX_STAGE_KEYS(10)` 时 `TargetColumns /= 2`（C# 整数
//   除法，向零截断）、`Dual = true`。官方注释明确承认奇数键位（11/13/15/17K）在这一步"损失一列"
//   且官方自己的转换测试把这四个键位数标记为禁用（`ManiaBeatmapConversionTest.cs` 里
//   `// [TestCase("11K")] <- See comment in ManiaBeatmapConverter ctor for disable reason.`），
//   本模块照抄这个截断行为，不"修正"它——这正是 20 号票"奇数列数照抄官方的整数截断"那句话的来源。
//   `columnFromX` 消费的是**截断之后**的总列数（`effectiveTotalColumns`），不是原始 CS 值本身：
//   已用官方 12K/18K/7K 转换 golden 夹具（`osu.Game.Rulesets.Mania.Tests/Resources/Testing/
//   Beatmaps/{12K,18K,7K}-expected-conversion.json`，MIT，`git show pinned-b11b274d:<path>` 取值）
//   核对过多组 (x, effectiveTotalColumns) → column，见 `columns.test.mts`。
//
// 解码器（08 号票 `parser.ts`）已经把 mania 列数（CS）钳在 [1, 18]——`totalColumnsFromCircleSize`
// 只需要处理这个范围，不需要再防御性夹更大的值。

import { fround32 } from '../../difficulty/difficultyRanges.ts'
// C# `Math.Round(double)` 的银行家舍入（`getColumnCount` 对 CS 取整），唯一来源 `scoring/mathUtils.ts`（51 R1 / T2-27）。
import { roundHalfToEven } from '../../scoring/mathUtils.ts'

/** 官方 `ManiaRuleset.MAX_STAGE_KEYS`：单舞台最多 10 列，超过这个数就要拆双舞台。 */
export const MAX_STAGE_KEYS = 10

/** 官方 `ManiaBeatmapConverter.getColumnCount` 的"源谱面本就是 mania"分支：
 *  `(int)Math.Max(1, Math.Round(CS))`。CS 先过 float32（`fround32`，四个难度字段的唯一读取入口，
 *  与 `difficultyRanges.ts` 头注释同一份约定）。 */
export function totalColumnsFromCircleSize(circleSize: number): number {
  return Math.max(1, roundHalfToEven(fround32(circleSize)))
}

/**
 * 原谱 CS → 转谱用的总列数：`maniaStageSplit(totalColumnsFromCircleSize(cs)).effectiveTotalColumns`（双舞台拆分之后的有效列数）。
 * 列数只从这一处取：游玩（`ManiaRuleset.ts`）、难度（`difficulty/mania/objectModel.ts`，转谱与 Strain 都用这个数）、
 * 满连击（`scores/scoreMaxCombo.ts`）与选歌页（`screens/songSelectDetails.ts`）都调它。
 * CS 11 → 10：官方 `ManiaBeatmapConverter` 把 11K 拆成两个 5 列舞台，`ManiaBeatmap.TotalColumns` = 10（oracle 的 `columns: 10`）。
 */
export function effectiveTotalColumnsFromCircleSize(circleSize: number): number {
  return maniaStageSplit(totalColumnsFromCircleSize(circleSize)).effectiveTotalColumns
}

/**
 * 选歌页的「键数」（官方 `ManiaRuleset.GetKeyCount(beatmapInfo, mods)`，`ManiaRuleset.cs:519-520`；选歌页的变体分组 `GetVariantForBeatmap` 与难度面板的 `[nK]` 都取它）：
 * = `ManiaBeatmapConverter.GetColumnCount(difficulty, mods)`（`ManiaBeatmapConverter.cs:104-115`）——先按谱面本身算（`effectiveTotalColumnsFromCircleSize`），再让每个
 * `IApplicableToBeatmapConverter` 的 mod 改 `TargetColumns` / `Dual`。官方的键位 mod（1K–10K，`ManiaKeyMod.cs:19-28`）与 Dual Stages（`ManiaModDualStages.cs:23-34`）
 * 都先判 `IsForCurrentRuleset`，对「本来就是 mania 的谱面」直接返回；本仓不做转谱（决策地图 Q4，选歌页只列当前模式的谱面），所以 mods 对结果没有影响。
 * 参数照样收下，调用方不用知道这一点，将来真有转谱时只改这一处。
 */
export function maniaKeyCount(circleSize: number, _mods: readonly string[] = []): number {
  return effectiveTotalColumnsFromCircleSize(circleSize)
}

export interface ManiaStageSplit {
  /** 拆分后每个舞台的列数（未拆分时等于 `effectiveTotalColumns`）。 */
  readonly perStageColumns: number
  readonly stageCount: 1 | 2
  /** `columnFromX` 必须使用的总列数——拆分后是 `perStageColumns*2`，可能小于原始 CS
   *  （奇数键位 >10K 的官方已知截断，见文件头）。 */
  readonly effectiveTotalColumns: number
}

/** 官方 `ManiaBeatmapConverter` 构造函数里 `IsForCurrentRuleset` 分支的拆分判据。 */
export function maniaStageSplit(totalColumnsFromCS: number): ManiaStageSplit {
  if (totalColumnsFromCS > MAX_STAGE_KEYS) {
    const perStageColumns = Math.trunc(totalColumnsFromCS / 2) // C# int / int：向零截断，奇数损失一列
    return { perStageColumns, stageCount: 2, effectiveTotalColumns: perStageColumns * 2 }
  }
  return { perStageColumns: totalColumnsFromCS, stageCount: 1, effectiveTotalColumns: totalColumnsFromCS }
}

/**
 * 格式 x 编码 → 列号。逐字对照官方 `GetColumn(float position, allowSpecial = false)`
 * 的默认分支（`allowSpecial` 恒为 false——`PassThroughPatternGenerator`，即"源谱面本就是
 * mania"这条路径，从不传 `true`，那个参数只服务于别的 ruleset 转谱进 8K 的特殊 DJ 台逻辑）：
 *   `localXDivisor = 512f / TotalColumns`（float32）
 *   `Clamp((int)Floor(position / localXDivisor), 0, TotalColumns - 1)`（position 同样先 float32）
 * **只读谱面里的原始 x 与总列数，不读画布/屏幕的任何尺寸。**
 */
export function columnFromX(x: number, effectiveTotalColumns: number): number {
  const localXDivisor = Math.fround(512 / effectiveTotalColumns)
  const ratio = Math.fround(Math.fround(x) / localXDivisor)
  return Math.min(effectiveTotalColumns - 1, Math.max(0, Math.floor(ratio)))
}

export interface StageLocalColumn {
  readonly stage: 0 | 1
  readonly localColumn: number
}

/** 官方 `ManiaBeatmap.GetStageForColumnIndex`：前 `perStageColumns` 列属于舞台 0，其余属于舞台 1。 */
export function stageAndLocalColumn(column: number, perStageColumns: number): StageLocalColumn {
  if (column < perStageColumns) return { stage: 0, localColumn: column }
  return { stage: 1, localColumn: column - perStageColumns }
}

/**
 * 屏幕布局：某个舞台内某一列的画布像素中心横坐标。**只读画布尺寸/列数，不读 `.osu` x**——
 * 这是本模块"从零写"的部分（20 号票没有裁定必须逐列复刻官方 `COLUMN_WIDTH`/`SPECIAL_COLUMN_WIDTH`
 * 的具体像素，`design/screen-gameplay-hud-mania.html` 头注释显式把 playfield 列布局排除在 07 号票
 * 范围外），本仓库选择等宽均匀分布，不做奇数键位中间特殊列变窄——版式结构（自上而下下落 + 底部
 * 判定线）仍然照官方，只是列宽比例是我们自己选的。
 */
export function columnScreenX(localColumn: number, columnsInStage: number, stageWidthPx: number): number {
  const columnWidth = stageWidthPx / columnsInStage
  return (localColumn + 0.5) * columnWidth
}

/** 单列宽度（画布像素）——渲染器摆放音符/按键提示条时需要与 `columnScreenX` 用同一个数。 */
export function columnWidthPx(columnsInStage: number, stageWidthPx: number): number {
  return stageWidthPx / columnsInStage
}

// ── 皮肤声明列宽/判定线（39c 号票第一节）──────────────────────────────────────────────
//
// 上面 `columnScreenX`/`columnWidthPx` 是"没有皮肤时"的默认版式（20 号票裁定，等宽均分），
// leader 2026-09-22 裁定该条**不禁止**皮肤显式声明 `ColumnWidth`/`HitPosition` 时读取——
// 缺的只是缩放基准。基准已在参照树核实：
//
//   - `osu.Game/Skinning/LegacyManiaSkinConfiguration.cs:17-23`：`POSITION_SCALE_FACTOR = 1.6f`，
//     "Conversion factor from converting legacy positioning values (based in x480 dimensions) to
//     x768"。`osu.Game/Skinning/LegacyManiaSkinDecoder.cs:86`（`ColumnWidth` 走
//     `parseArrayValue(pair.Value, currentConfig.ColumnWidth)`，`applyScaleFactor` 默认 `true`，
//     见 `:197`）与 `:94`（`HitPosition = (480 - clamp(raw,240,480)) * POSITION_SCALE_FACTOR`）
//     确认两者解码后都落在 x768 空间——本仓库 `src/skin/ini/legacyManiaSkinDecoder.ts` 的
//     `parseArrayValue`/`applyManiaConfigLine` 已经逐字对应做了同一次换算（见该文件），
//     `resolveManiaSkinConfig` 返回的 `columnWidth`/`hitPosition` 因此已经是 x768 空间的值，
//     不需要在本文件再乘一次 `POSITION_SCALE_FACTOR`。
//   - 该 x768 空间到底是什么参照系：`osu.Game.Rulesets.Mania/UI/ManiaPlayfieldAdjustmentContainer.cs`
//     `Update()` 非移动端分支——`scalingContainer.Strategy = DrawSizePreservationStrategy.Minimum`、
//     `scalingContainer.TargetDrawSize = new Vector2(1024, 768)`——mania 播放场把内容内容缩放进一个
//     **1024×768 的虚拟画布**，`Stage`（`osu.Game.Rulesets.Mania/UI/Stage.cs:72-73`）
//     `RelativeSizeAxes = Axes.Y` 填满这个画布的整条竖轴，`ColumnFlow.updateColumnSize()`
//     （`osu.Game.Rulesets.Mania/UI/ColumnFlow.cs:132-146`）把每列的 `Drawable.Width` 直接设成
//     皮肤 `ColumnWidth`（未声明则退回 `Column.COLUMN_WIDTH`/`SPECIAL_COLUMN_WIDTH` 像素常量，
//     `:32-33`），`HitPositionPaddedContainer.UpdateHitPosition()` 把 `HitPosition` 直接当
//     `Padding.Bottom`（滚动方向向下时）——即"距 1024×768 画布底边的距离"。
//   - 本仓库 `../../engine/PlayfieldTransform.ts` 的 `GAME_AREA_SIZE` 恰好就是 `{ width: 1024,
//     height: 768 }`（逐字核对该文件），与官方 `TargetDrawSize` 同一个数字——**两套虚拟坐标系
//     数值上重合**，因此皮肤给出的 `columnWidth`/`hitPosition` 可以不做二次缩放、直接当
//     `ManiaPlayfieldRenderer.ts` 的逻辑单位使用，与 `LOGICAL_COLUMN_WIDTH` 等既有逻辑常量同一
//     量纲。这是本仓库自己核实到的坐标系重合，不是官方代码里写出来的等价关系，写在这里存档。
//
// 双舞台（>10K）：核实方 2026-09-23 指出上一版这里写的"先舞台 0 全部列、再舞台 1 全部列平铺"
// 是错的，已改正。官方真实调用链（`git show pinned-b11b274d:<path>` 逐字核对）：
//   - `ColumnFlow.updateColumnSize()`（`osu.Game.Rulesets.Mania/UI/ColumnFlow.cs:124-145`）
//     `for (int i = 0; i < stageDefinition.Columns; i++)`——`i` 是**舞台内本地下标**，两个舞台
//     的 `ColumnFlow` 各自独立从 0 数到 `perStageColumns-1`，用它构造
//     `new ManiaSkinConfigurationLookup(LegacyManiaSkinConfigurationLookups.ColumnWidth, i)`。
//   - `ManiaLegacySkinTransformer.GetConfig`（`osu.Game.Rulesets.Mania/Skinning/Legacy/
//     ManiaLegacySkinTransformer.cs:215`）把这个本地 `i` **原样透传**进
//     `new LegacyManiaSkinConfigurationLookup(beatmap.TotalColumns, maniaLookup.Lookup,
//     maniaLookup.ColumnIndex)`——`ColumnIndex` 没有做过"加上舞台偏移"的绝对化转换。
//     （`LegacyManiaSkinConfigurationLookup.cs` 头注释写"this is the absolute index across all
//     stages"，但实际调用链从不兑现这句话——代码行为才是准绳，注释本身在这条路径上是误导性的。）
//   - `LegacySkin.lookupForMania`（`osu.Game/Skinning/LegacySkin.cs:143-146`）用这同一个本地
//     下标索引 `existing.ColumnWidth[maniaLookup.ColumnIndex.Value]`，`existing` 是按
//     `TotalColumns`（=`beatmap.TotalColumns`，全局列数）取的唯一一份 `LegacyManiaSkinConfiguration`，
//     其 `ColumnWidth` 数组长度就是 `TotalColumns`（`LegacyManiaSkinConfiguration.cs:73`
//     `ColumnWidth = new float[keys]`，`keys` 即构造时传入的 `TotalColumns`）。
//   ⇒ **双舞台的两个舞台读的是同一份 `ColumnWidth` 数组的同一段前缀 `[0..perStageColumns-1]`，
//   舞台 1 并不读数组的后半段**——这是官方真实行为（是否算官方自己的怪癖不重要，代码即准绳），
//   不是本仓库以为的"先舞台0全部列、再舞台1全部列"平铺切分。

/**
 * 按皮肤声明的每列宽度（已是逻辑单位，见上）算某一列中心到舞台左边的偏移。
 * 与 `columnScreenX` 是同一个几何量的两条实现，调用方按"有没有解出皮肤 `[Mania]` 段"二选一。
 */
export function columnScreenXFromWidths(localColumn: number, columnWidthsLogical: readonly number[]): number {
  let x = 0
  for (let i = 0; i < localColumn; i++) x += columnWidthsLogical[i] ?? 0
  return x + (columnWidthsLogical[localColumn] ?? 0) / 2
}

/** 某个舞台的总宽度（逻辑单位）——皮肤列宽数组求和。 */
export function stageWidthFromColumnWidths(columnWidthsLogical: readonly number[]): number {
  return columnWidthsLogical.reduce((sum, w) => sum + w, 0)
}

/**
 * 从皮肤 `[Mania]` 段的 `columnWidth`（长度 `effectiveTotalColumns`）里切出某个舞台自己要用的那段。
 * **两个舞台读的都是数组的同一段前缀 `[0..perStageColumns-1]`**（见上方大段官方调用链核对），
 * `stageIndex` 因此不影响切片起点——保留这个参数只是为了调用方语义清晰（"我在问舞台 N 的宽度"）
 * 与未来若官方在其它 lookup 上真的做绝对化时容易改。长度对不上（数组比 `perStageColumns` 短）
 * 说明皮肤配置与当前谱面拆分方式不匹配，理论上不该发生（`resolveManiaSkinConfig` 已经按
 * `effectiveTotalColumns` 精确查询）——防御性退回 `null`，调用方回落默认等宽版式。
 */
export function sliceStageColumnWidths(
  allColumnWidthsLogical: readonly number[],
  stageIndex: 0 | 1,
  perStageColumns: number,
): number[] | null {
  void stageIndex
  const slice = allColumnWidthsLogical.slice(0, perStageColumns)
  return slice.length === perStageColumns ? slice : null
}

// ── 皮肤声明列距（39h 第一阶段）────────────────────────────────────────────────────────
//
// 官方 `ColumnFlow.updateColumnSize()`（`osu.Game.Rulesets.Mania/UI/ColumnFlow.cs:125-146`）给每列设
// `Margin = { Left: LeftColumnSpacing(i), Right: RightColumnSpacing(i) }`，`i` 是**舞台内局部下标**
// （`:128`、`:132` 的循环变量，与 `:138` 的 `ColumnWidth` 同一个 `i`）；列放进 `FillFlowContainer`
// （`:53-58`）水平排布，所以相邻两列的间距 = 左列的 Right + 右列的 Left。
//
// 查询出处（`osu.Game/Skinning/LegacySkin.cs:263-275`，`lookupForMania`）：
//   - `LeftColumnSpacing(i)`：`i == 0` 时为 0（`:265`），否则 `ColumnSpacing[i-1] / 2`（`:268`）；
//   - `RightColumnSpacing(i)`：`i == ColumnSpacing.Length` 时为 0（`:272`），否则 `ColumnSpacing[i] / 2`（`:275`）。
//   `ColumnSpacing` 数组长度是键位数减一（`LegacyManiaSkinConfiguration.cs:72`），默认全零，解码时已乘
//   `POSITION_SCALE_FACTOR`（`LegacyManiaSkinDecoder.cs:82` 解析，`:197-212` 的 `parseArrayValue` 在 `applyScaleFactor` 为真时乘 `POSITION_SCALE_FACTOR`，`:211-212`）。
// 双舞台：两个舞台都用各自的局部下标查这同一份数组，所以舞台 1 读的是数组前缀；且 `Right` 的判据是
// 数组长度（整谱键位数减一），不是本舞台的列数，所以双舞台时舞台内最右一列的 Right 可以非零。这是官方
// 的真实行为，本函数照抄，不"修正"。
//
// 没有导入皮肤时调用方不传 `spacing`（或传全零数组），版式与改动前逐字相同。

/** 某一列两侧的逻辑单位间距（已乘 `POSITION_SCALE_FACTOR`，与 `columnWidthsLogical` 同一坐标系）。 */
export interface ColumnMarginLogical {
  readonly left: number
  readonly right: number
}

/**
 * 按官方 `ColumnFlow` 的规则算一个舞台每列的左右间距。`spacing` 是皮肤 `ColumnSpacing` 数组（长度 = 整谱
 * 键位数减一，空数组或缺省视为全零）；`perStageColumns` 是本舞台列数，返回数组的下标即舞台内局部下标，取值 `[0, perStageColumns)`。
 */
export function columnMarginsFromSpacing(spacing: readonly number[], perStageColumns: number): ColumnMarginLogical[] {
  const out: ColumnMarginLogical[] = []
  for (let i = 0; i < perStageColumns; i++) {
    const left = i === 0 ? 0 : (spacing[i - 1] ?? 0) / 2
    const right = i === spacing.length ? 0 : (spacing[i] ?? 0) / 2
    out.push({ left, right })
  }
  return out
}

/** 某列中心到舞台左边的偏移：前面各列的（宽 + 左右间距）之和，加上本列左间距，再加半个列宽。 */
export function columnScreenXWithMargins(localColumn: number, widths: readonly number[], margins: readonly ColumnMarginLogical[]): number {
  let x = 0
  for (let i = 0; i < localColumn; i++) x += (widths[i] ?? 0) + (margins[i]?.left ?? 0) + (margins[i]?.right ?? 0)
  return x + (margins[localColumn]?.left ?? 0) + (widths[localColumn] ?? 0) / 2
}

/** 某个舞台的总宽度（逻辑单位）：各列宽与各列左右间距之和。 */
export function stageWidthWithMargins(widths: readonly number[], margins: readonly ColumnMarginLogical[]): number {
  let total = 0
  for (let i = 0; i < widths.length; i++) total += (widths[i] ?? 0) + (margins[i]?.left ?? 0) + (margins[i]?.right ?? 0)
  return total
}

/** 某一列自己那段（不含两侧间距）的左右边界，逻辑单位，相对舞台左边。 */
export function columnSpanWithMargins(localColumn: number, widths: readonly number[], margins: readonly ColumnMarginLogical[]): { left: number; right: number } {
  const centre = columnScreenXWithMargins(localColumn, widths, margins)
  const half = (widths[localColumn] ?? 0) / 2
  return { left: centre - half, right: centre + half }
}

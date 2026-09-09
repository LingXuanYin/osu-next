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

/** 官方 `ManiaRuleset.MAX_STAGE_KEYS`：单舞台最多 10 列，超过这个数就要拆双舞台。 */
export const MAX_STAGE_KEYS = 10

/**
 * 对应 C# `Math.Round(double)` 默认的 `MidpointRounding.ToEven`（银行家舍入）——`getColumnCount`
 * 对 CS 取整用的就是这个语义，JS `Math.round` 在 `.5` 处恒向 `+∞`，两者在偶数.5/奇数.5 处分叉。
 */
function roundToEven(x: number): number {
  const floor = Math.floor(x)
  const diff = x - floor
  if (diff < 0.5) return floor
  if (diff > 0.5) return floor + 1
  return floor % 2 === 0 ? floor : floor + 1
}

/** 官方 `ManiaBeatmapConverter.getColumnCount` 的"源谱面本就是 mania"分支：
 *  `(int)Math.Max(1, Math.Round(CS))`。CS 先过 float32（`fround32`，四个难度字段的唯一读取入口，
 *  与 `difficultyRanges.ts` 头注释同一份约定）。 */
export function totalColumnsFromCircleSize(circleSize: number): number {
  return Math.max(1, roundToEven(fround32(circleSize)))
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

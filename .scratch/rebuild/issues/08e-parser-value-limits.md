# 08e：`.osu` 解析器的数值范围照官方（追加票）

**阻塞于**：—（改 `src/beatmap/parser.ts`；现在没有别的票在改它）。**性质**：数值 parity（哪些行被丢弃）。**起因**：DEBTS **D366**（2026-10-30 18i 的实现方查出，leader 读官方核实）。

## 现象

- 官方 `osu.Game/Beatmaps/Formats/Parsing.cs`：
  - `ParseFloat`、`ParseDouble` 超出 `±parseLimit` 时抛 `OverflowException`，是 NaN 时抛 `FormatException`；
  - 默认上限 `MAX_PARSE_VALUE = int.MaxValue`，坐标类字段用 `MAX_COORDINATE_VALUE = 131072`（`:14`）。
- 用到坐标上限的地方：
  - `ConvertHitObjectParser.cs:58-59`：物件的 x、y；
  - `:97`：滑条长度；
  - `:343-344`：滑条路径的顶点；
  - `LegacyStoryboardDecoder.cs:159-160`、`:171-172`：故事板精灵与动画的位置。
- 官方逐行解析，一行抛错就跳过这一行、记日志（`LegacyDecoder.cs:66-72`）。本仓也是这样（`src/beatmap/parser.ts:1013-1015`）。
- 本仓没有这些上限：
  - `parser.ts:681-682` 的 x、y 用 `Number.parseFloat`。它不检查范围，也接受 `"12abc"` 这样带尾巴的字符串，官方 `float.Parse` 会拒绝；
  - `:719` 的滑条长度用 `parseDoubleStrict`，没有上限；
  - 路径顶点、故事板坐标没核。
- 结果：官方丢掉的行，本仓照常收下。

## 要做

1. 规则表（`file:line`）：`.osu` 与 `.osb` 解析里，每个调用 `Parsing.ParseFloat`、`ParseDouble`、`ParseInt` 的字段各用什么上限、是否允许 NaN；`float.Parse`、`int.Parse` 在 InvariantCulture 下接受和拒绝的写法（前后空白、正负号、指数、尾随字符）。
2. 本仓逐个字段对照，列出不一致的地方。
3. 照官方改：解析器里加带上限的解析函数，各字段按规则表调用。只改解析，不改下游。
4. 自写夹具：每类越界与非法写法至少一行，和正常行混在一起。

## 验收

- 单测写在解析器的导出入口上：越界与非法的行被丢弃，其余行照常；改之前要红。
- golden：夹具进 diffcalc-oracle 默认作业，物件数与官方一致；已有作业逐个不变。
- 拔线：去掉上限，夹具那几条要红。
- `npm run check` 退出 0。档位 haiku max，一段，不开浏览器。

## 派发（2026-10-30，leader）

- 不开浏览器，haiku max，一段。工作树 `lane/08e`，起点是集成分支 `<pruned>`。[brief](../lane-reports-2026-10-01/08e-evidence/seg1-brief.md)。
- 故事板坐标的上限这一段只列进规则表，不改：`src/storyboard/parser.ts` 在 37b 段 A 手里。差异由 leader 在审查时登记。
- `lane/20c`、`lane/20i` 也改 `parser.ts`（`buildHitSamples`、`stableSortByTime` 一带）和 oracle 产出。后并入的一方要在合并后的树上重跑 oracle。

## 派发补记（2026-10-30，leader）

- `lane/08e` 的实际起点是 `088000b7`（带 brief 的那次提交），不是上一节与 README 写的 `<pruned>`。
- 滑条路径顶点的数值解析在 `src/beatmap/sliderPath.ts:168` 的 `readPoint` 一带，不在 `parser.ts`。已放行改它，只限顶点坐标的解析与上限（`ConvertHitObjectParser.cs:343-344`），曲线求值、Catmull 精简、长度不动。
- **第二段**（D368，37b 段 A 已并入 `04c526ac`，`src/storyboard/parser.ts` 空出来了）：故事板解析器的数值字段照官方。
  - `num()` 换成带上限、照 `.NET` 写法的解析；
  - 精灵、动画坐标的上限 131072（`LegacyStoryboardDecoder.cs:159-160`、`:171-172`），其余字段默认 `int.MaxValue`；
  - 不合格整行丢；
  - 和第一段共用同一组解析函数。
  - Video 偏移 37b 段 A 已照官方改好，第二段不动。

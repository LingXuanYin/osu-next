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

## 第一段审查（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/08e`（`0b74239a`），先并进集成分支 `2ba12c13`。证据入库在 [08e-evidence/seg1/](../lane-reports-2026-10-01/08e-evidence/seg1/)，规则表是 `rules.txt`。官方源码的副本与旧 oracle 产出的副本没有入库，参照树和 git 里都有。
- 新文件 `src/beatmap/legacyNumber.ts`，没有 import：
  - 解析函数：`officialParseInt`、`officialParseFloat`、`officialParseDouble`、`officialParseCoordinate`、`officialTryParseInt`、`officialParseByte`；
  - 上限：坐标类 131072，其余 `int.MaxValue`；`float` 的上限按 `(float)int.MaxValue`；
  - 写法：照 `.NET` 在 InvariantCulture 下接受的写法（首尾 ASCII 空白、正负号、小数点、指数、千分位；NBSP、十六进制、尾随字符不收）。
- `parser.ts`：各数值字段改用上面的函数。照官方补了几处整行丢弃：
  - `TimeSignature ≤ 0`（`TimeSignature.cs:26`）；
  - 空的 TimingChange（`LegacyBeatmapDecoder.cs:513` 的 `split[6][0]`）；
  - 颜色分量越界（`LegacyDecoder.cs:108-116` 的 `byte.Parse`）；
  - 采样组没有冒号（`ConvertHitObjectParser.cs:205` 的 `split[1]`）。
- `parser.ts` 里逐项解析、不丢行的：`Combo` 序号、`Bookmarks`、节点音效，照官方用 `int.TryParse`。
- `sliderPath.ts` 的 `readPoint`：顶点坐标照 `ConvertHitObjectParser.cs:343-344`，缺第二个分量就抛错。
- 夹具 `src/difficulty/osu/fixtures/ow-parse-limits.osu`：23 行物件，官方留 8 行。另有一个负的 TimeSignature、`SliderTickRate:1e400`、`SliderMultiplier:0,3`。夹具进了 oracle 默认作业，README「自造夹具」下加了一节。
- 新单测 `src/beatmap/parseNumericLimits.test.mts`，16 条，只走 `parseBeatmap`。

**leader 核过的**
- 读了全部 diff。对照官方 `LegacyBeatmapDecoder.cs`（`:256-432`、`:474-520`）、`LegacyDecoder.cs:108-135`、`ConvertHitObjectParser.cs:58-232`、`:343-344`，逐个字段核了用的函数与上限。
- oracle 重跑后已有作业逐个不变（配对深比较）：
  - `difficulty.json` 332/332 相同，新增 22 行；
  - `playable-osu.json` 24/24 相同，新增 3 行；
  - taiko、catch、mania 逐个相同；`calibration.json` 没变；
  - 新增的行只来自新夹具。
- 逐文件重跑：`parseNumericLimits` 16/16、`parser` 47/47、`sliderPath` 8/8、`difficulty/oracle` 322/322、`modes/oraclePlayable` 59/59。
- 合并态（`2ba12c13`）的检查链：退出码 0，单测 4915/4915，见 [seg1-close/check.txt](../lane-reports-2026-10-01/08e-evidence/seg1-close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前：新单测 15 条红；新夹具的星级 23 条红（例如不带 mod 0.3453，官方 28.1425），可玩谱面 3 条红。
- 拔线 M1–M4 都红：坐标去掉上限、滑条长度去掉上限、顶点去掉上限、x/y 改回 `Number.parseFloat`。

**写法的出处等级**
- 夹具里出现的写法（尾随字符、十六进制、`Infinity`、`NaN`、空串、溢出、首尾空白、正号、指数、千分位），官方实跑接受与否和本仓一致：物件数与星级都对上了。
- 没出现的写法（`1e`、`-NaN`、千分位的分组位置）是按 Microsoft Learn 的转述推的，没有核 .NET 源码，`legacyNumber.ts` 的文件头写明了。影响面很小，不另开票。

**行为变化**（都和官方一致）
- 版本 < 128 的坐标先舍入成 float 再截断：`255.99999999` 改前得 255，改后得 256。
- NBSP 不再当空白。
- 负的或为零的 TimeSignature、超出范围的 beatLength，整行丢。

**实现方查出、留给第二段的**（都登记了）
- **D370**：官方存成 `float` 的字段（物件位置、`StackLeniency`、四个难度值），本仓存的是 double。v128 的小数坐标与官方会差一个 float ulp。
- **D371**：还有三处解析宽松，格式版本（`parser.ts:908`）、事件类型（`:452`）、B 样条次数（`sliderPath.ts:87`，官方 `int.TryParse` 加 `degree > 0`）。

## 第二段派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/08e`（已并入集成分支）。[brief](../lane-reports-2026-10-01/08e-evidence/seg2-brief.md)。
- 范围：
  - D368：故事板解析器的数值字段；
  - D370：float 字段存 float32；
  - D371：剩下三处解析宽松。
- 要重跑 oracle。星级如果离官方更远，就停下来报给 leader。

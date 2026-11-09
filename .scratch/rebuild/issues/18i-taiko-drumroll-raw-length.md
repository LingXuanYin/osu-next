# 18i：taiko 鼓棒时长照官方用原始长度（追加票）

**Status:** done

**阻塞于**：—（改 `src/modes/taiko/convert.ts`、`src/difficulty/taiko/objectModel.ts`）。**性质**：数值 parity。**起因**：DEBTS **D364**（2026-10-30 12c 的实现方查出，leader 读官方核实）。

## 现象

- 官方：滑条转成鼓棒时，距离取 `.osu` 里写的原始长度 `pathData.Path.ExpectedDistance.Value ?? 0`，再乘 `VELOCITY_MULTIPLIER` 与来回次数（`osu.Game.Rulesets.Taiko/Beatmaps/TaikoBeatmapConverter.cs:185-190`）。
- 本仓：`src/modes/taiko/convert.ts:181` 的 `computeDrumRollTiming` 与 `src/difficulty/taiko/objectModel.ts:71` 的 `drumRollDuration`，取的是算出来的路径长度 `computeSliderGeometry(...).distance`。
- 官方 `SliderPath.calculateLength`（`osu.Game/Rulesets/Objects/SliderPath.cs:426-475`）有三种情况下，路径长度不等于原始长度：
  - 原始长度缺省；
  - 路径最后两点重合、且原始长度比算出的长，此时不延长；
  - 原始长度不大于 0。
- 来回次数：本仓按路径长度判断「零长度滑条」，把来回次数归零。官方取 `SpanCount()`。零长度时的归零在官方哪一层做、按哪个长度判断，开工时读 `ConvertHitObjectParser.cs` 的 `createSlider` 核实。

## 要做

1. 读官方，列规则表（`file:line`）：鼓棒的距离、来回次数、时长取整；它们与「是否拆成打击流」的判断共用哪些量。本仓原生 taiko 谱走的是早退，那条路径也要核。
2. 两处改成照官方取原始长度，来回次数照官方。
3. 自写夹具覆盖上面三种情况，进 diffcalc-oracle 默认的 taiko 作业（难度与可玩谱面），用官方实跑比对鼓棒的时长与星级。

## 验收

- golden：新夹具的鼓棒时长与星级与官方一致；已有作业逐个不变。
- 拔线：改回用路径长度，新夹具那几条要红。
- 星级 golden 全过，`npm run check` 退出 0。档位 haiku max，一段，不开浏览器（oracle 照 README 跑，NuGet 包目录复用主仓那份，跑 oracle 要显式设 `OW_REF_ROOT`）。

## 派发（2026-10-30，leader）

- 一段，不开浏览器，haiku max，工作树 `lane/18i`，起点是集成分支。[brief](../lane-reports-2026-10-01/18i-evidence/seg1-brief.md)。
- 夹具是 `Mode: 1` 的原生 taiko 谱，放 `src/difficulty/taiko/fixtures/`，进 taiko 的默认作业。

## 审查与关票（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/18i`（`2579a710`），并进集成分支 `0778cb61`。证据入库在 [18i-evidence/seg1/](../lane-reports-2026-10-01/18i-evidence/seg1/)。
- `src/modes/taiko/convert.ts` 的 `computeDrumRollTiming`、`src/difficulty/taiko/objectModel.ts` 的 `drumRollDuration`：距离改为 `(expectedDistance ?? 0) × VELOCITY_MULTIPLIER × 来回次数`。
- 来回次数不改。官方在解析层按路径长度（调整之后的 `Distance`）判断零长度、把来回次数归零（`ConvertHitObjectParser.cs:491-495`），本仓两处按同一个路径长度判断，两者等价。票面「要做」第 2 条的「来回次数照官方」因此不用改。
- 夹具 `src/difficulty/taiko/fixtures/ow-drumroll-raw-length.osu`，原生 taiko 谱，5 根鼓棒：长度缺省、末两点重合且长度更长、长度 0、长度为负、对照。官方全部接受。README「自造夹具」下加了一节。
- 新单测：转谱入口、难度入口各 1 条（`drumRollRawLength.test.mts`）。

**leader 核过的**
- 读了 diff，对照官方：
  - `TaikoBeatmapConverter.cs:185-190`（距离）；
  - `ConvertHitObjectParser.cs:95-100`：长度先 `Math.Max(0, …)`，等于 0 再置 null。本仓 `parser.ts:719-720` 同样处理，所以「0 与负数都成了 null」成立；
  - `:478-495`（零长度归零）。
- oracle 重跑后已有作业逐个不变（配对深比较）：
  - `difficulty.json` 312/312 相同，新增 20 行；
  - `playable-taiko.json` 12/12 相同，新增 4 行；
  - `playable-osu`、`playable-catch`、`playable-mania` 逐个相同，没有新增；
  - `calibration.json` 没变；
  - 新增的行只来自新夹具。
- 逐文件重跑：两份新单测各 1/1；`difficulty/oracle` 300/300；`modes/oraclePlayable` 56/56。
- 合并态（`0778cb61`）的检查链结果见 [close/check.txt](../lane-reports-2026-10-01/18i-evidence/close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前：新夹具的鼓棒时长按路径长算，0–3 四根都是 357，官方是 0 / 1428 / 0 / 0；`oraclePlayable` 4 条红。
- 改之后与官方一致。
- 拔线 M1–M3 都红：转谱改回路径长度、难度改回路径长度、缺省改成取路径长度。
- 星级 golden 没有变：原生 taiko 的 60 行，修前修后逐位相同（`star-compare.txt`）。鼓棒时长不进 taiko 的星级，只影响可玩谱面。

**没覆盖的一支**：路径长为 0、来回多次、长度字段非零的滑条（来回次数归零那一支）。夹具五根的路径都是 100 px。这一支本票没改，只读源码核对过等价。不另开票。

**实现方查出、本票范围外的一处**：解析器没有官方的数值上限。登记 **D366**，开 [08e](08e-parser-value-limits.md)。

**DEBTS**：承接方是本票的只有 D364，核销。

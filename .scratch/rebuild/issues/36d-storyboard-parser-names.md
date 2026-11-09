# 36d：故事板解析器的非数值项照官方（追加票）

**Status:** done

**阻塞于**：—（改 `src/storyboard/parser.ts`；37b 段 B 改的是 `src/engine/storyboardStage/`，不重叠）。**性质**：功能 parity（哪些故事板行被丢弃、动画多快）。**起因**：DEBTS **D372**（2026-10-30 08e 第二段的实现方查出，leader 读官方核实）。

## 现象

官方 `osu.Game/Beatmaps/Formats/LegacyStoryboardDecoder.cs`：
- 图层名、原点名、循环类型名用 `Enum.Parse`（`:344`、`:346-348`、`:384-386`），认不出就抛错，整行丢（`LegacyDecoder.cs:66-73`）。本仓的 `parseLayerName`、`parseOrigin`、`parseAnimationLoopType` 退回默认值，照样建出元素。
- 格式版本 < 6 时，动画帧延迟换算成 `Math.Round(0.015 * frameDelay) * 1.186 * (1000 / 60f)`（`:176-178`）。本仓的故事板解析器拿不到格式版本，没有换算。
- 动画帧数直接取 `Parsing.ParseInt`（`:173`）。本仓夹到至少 1。官方 0 帧、负帧时怎么画，没核。
- `.osb` 的头行（`osu file format v`）官方怎么处理，没核。本仓的故事板解析器不读它。

## 要做

1. 读官方，列规则表（`file:line`）：三个名字解析各接受什么写法（大小写、数字形式、首尾空白）；版本从哪来（`.osu` 与 `.osb` 各自的头行，还是只看谱面）；0 帧、负帧时 `DrawableStoryboardAnimation` 怎么处理。
2. 照官方改。故事板解析器要拿到格式版本，就从 `parseStoryboard` 的选项传进来（`loadStoryboard` 已经有谱面）。
3. 单测只写在 `parseStoryboard`、`loadStoryboard` 上：每种认不出的名字一条、版本 5 与 6 的帧延迟各一条、帧数边界一条；改之前要红。

## 验收

- 单测全绿，改之前红的那几条有记录。
- 拔线：名字解析改回退回默认值、去掉版本换算，对应的用例要红。
- `npm run check` 退出 0。档位 haiku max，一段，不开浏览器。

## 派发（2026-10-30，leader）

- 不开浏览器，haiku max，一段，工作树 `lane/36d`，起点是集成分支。[brief](../lane-reports-2026-10-01/36d-evidence/seg1-brief.md)。
- 渲染侧对 0 帧、负帧的防护只列不改：`src/engine/storyboardStage/` 在 37b 段 B 手里。

## 审查与关票（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/36d`（`3aa36918`），并进集成分支 `691e7a62`。证据入库在 [36d-evidence/seg1/](../lane-reports-2026-10-01/36d-evidence/seg1/)，规则表是 `rules.txt`。

**改了什么**（`src/storyboard/parser.ts`、`index.ts`）
- 图层、原点、循环类型三个名字照 `Enum.Parse`：
  - 区分大小写，首尾空白照收，认不出就抛错，由逐行 catch 丢掉这一行；
  - 数字形式照收：枚举外的图层数字成为同名的自定义图层（官方 `Enum.Parse(...).ToString()` 给出 `"6"`，再由 `GetLayer` 新建）；
  - 原点 `Custom`（6）与枚举外的数字落到 TopLeft；循环类型枚举外的数字落到 LoopForever（`LegacyStoryboardDecoder.cs:344-386`）。
- 格式版本：`ParseStoryboardOptions.formatVersion`（缺省 14），`loadStoryboard` 传谱面的版本；`.osb` 与 `.osu` 共用谱面的版本（`WorkingBeatmapCache.cs:302`、`:322`）。
- 版本 < 6 时帧延迟换算成 `Math.Round(0.015 * d) * 1.186 * (1000 / 60f)`，取整取偶（`:176-178`）。
- 帧数照 `Parsing.ParseInt` 保留 0 与负数，不再夹到 1。

**leader 核过的**
- 读了全部 diff。对照官方 `LegacyStoryboardDecoder.cs:173-181`、`:344-386`，`Storyboard.cs:62-78`（自定义图层的深度从 0 往下减，本仓 `LayerRegistry.get` 一样）。
- 两条 .NET 行为读了 Microsoft Learn 原文：
  - `Math.Round(Double)` 默认 ToEven（Learn 页 Math.Round 的重载表「Round(Double) | ToEven」）。本仓 `0.015 * 300` 在 double 里正好是 4.5，用例能区分取偶与四舍五入。
  - `Enum.Parse`：「One or more blank spaces can precede or follow each value」、「This operation is case-sensitive」、枚举外的整数原样返回。
- 逐文件重跑故事板 10 份单测，都绿：`parseOfficialNames` 9、`parser` 45、`parseNumericLimits` 13、`evaluate` 19、`storyboardQueries` 15、`audio` 5、`easing` 8、`evaluate.into` 3、`layout` 7、`outro` 4。
- 合并态（`691e7a62`）检查链退出 0，单测 4943/4943，svelte-check 0 错。日志在 [seg1-close/check.txt](../lane-reports-2026-10-01/36d-evidence/seg1-close/check.txt)。

**实现方的读数**（没有逐条重跑）
- 改之前 `parseOfficialNames` 红的消息在 `red-parseOfficialNames.txt`。
- 拔线 M1–M4 都红（`mutations.txt`）：
  - M1：图层名认不出时退回默认；
  - M2：原点名认不出时退回默认；
  - M3：去掉版本 < 6 的换算；
  - M4：换算里的版本恒为最新。

**没核到的**
- `Enum.Parse` 认哪些字符算空白，Learn 只写 blank spaces。本仓只剥 ASCII 空白，和数值解析一致。
- 0 帧、负帧时官方不画，是读 framework 源码推的（`TextureAnimation` 没有帧，精灵没有贴图），没有运行。

**本票范围外的**（登记了）
- **D374** → [37c](37c-storyboard-outro-skip-and-skin-sprites.md)：0 帧、负帧的动画，本仓渲染侧画第 0 帧，官方不画。
  - 位置：`src/engine/storyboardStage/math.ts:112` 的 `animationFrameIndex` 返回 0，`:180` 的 `spriteFramePaths` 至少预载一帧。
  - 渲染侧有卫语句，不会除以零，也没有负下标。票面原来写的「会出错」不成立，错的是画了不该画的东西。
  - 解析改之前帧数夹到 1，画的也是第 0 帧，所以这一处没有因为本票变差。

**DEBTS**：承接方是本票的 D372，核销。

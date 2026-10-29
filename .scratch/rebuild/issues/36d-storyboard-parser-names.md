# 36d：故事板解析器的非数值项照官方（追加票）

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

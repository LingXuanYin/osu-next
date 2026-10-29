# 18i：taiko 鼓棒时长照官方用原始长度（追加票）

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

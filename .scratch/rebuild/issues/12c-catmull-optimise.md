# 12c：osu 滑条的 Catmull 路径照官方做 OptimiseCatmull（追加票）

**阻塞**：无。**文件**：`src/beatmap/sliderPath.ts`，加单测；要用 diffcalc-oracle 出 golden。
**性质**：数值 parity 缺陷。**起因**：DEBTS **D359**（2026-10-30 22f 段 A2 的实现方推断，leader 回源核实）。

## 现象

- 官方 osu 的滑条路径开了 `OptimiseCatmull`（`osu.Game.Rulesets.Osu/Objects/Slider.cs:45`：`new SliderPath { OptimiseCatmull = true }`）。全仓只有这一处打开它，catch 的果汁流等其他用法保持关闭。
- 打开后（`osu.Game/Rulesets/Objects/SliderPath.cs:371-418`），Catmull 段近似成折线之后再精简一遍：
  - 只留离上一个保留点超过 6 px 的顶点、每个结点的最后一个顶点（每 `catmull_detail × 2` = 100 个顶点）、路径终点；
  - 被删掉的那段长度从 `optimisedLength` 里扣掉，路径就不会被 `ExpectedDistance` 拉长。
  - 官方注释说明了这一步要处理的情况：结点重合时 Catmull 路径会鼓出一个「泡」。
- 本仓 `src/beatmap/sliderPath.ts` 的 Catmull 分支没有这一步。
- 22f 段 A2 对 oracle 比对时，Catmull 滑条的控制点最大差 2.43e-2 px，其余路径类型在 1.21e-3 以内（`22f-evidence/segA2/max-deviations.txt`）。实现方推断这个差出在这里，没有单独验证。
- 缺这一步本身是 leader 读源码核实的：官方开了，本仓没有。那个差是不是它造成的，还没有证据。

## 要做

1. `sliderPath.ts` 加上这一步，用一个选项控制：osu 的滑条打开，其余调用方保持关闭。
   - 精简后的长度照官方写法计算，扣掉被删的那段。
   - 6 px、100 的出处写进注释。
2. 用 Grep 工具查 `computeSliderGeometry` 的所有调用方，逐个定该开还是该关：osu 的游玩、难度、堆叠都开；catch 的转谱关。结果列进票面。

## 验收

- golden：diffcalc-oracle 加一份自写夹具，含结点重合的 Catmull 滑条（会鼓泡的那种）。用官方实跑出每个滑条的路径终点、长度与嵌套位置，本仓逐个比对，容差写明理由。
- 22f 段 A2 的 Catmull 滑条比对（`osuRandom.test.mts`）重跑一次，记下前后的最大差。
  - 段 A2 的读数：Catmull 滑条的物件位置差只有 6.1e-5 px，比其他路径类型还小；控制点差是 2.43e-2 px（`22f-evidence/segA2/max-deviations.txt`）。
  - 如果控制点差没有降到其他路径类型的量级（1.21e-3），说明那个差另有原因。查清楚，写进票面。
- 星级 golden 仍全过。如果 golden 夹具里有 Catmull 滑条、星级随之变了，逐条写出「原值 → 新值 + 理由」。
- 拔线：去掉精简这一步，鼓泡夹具那条要红。
- `npm run check` 退出 0。档位 haiku max，一段，不开浏览器（oracle 照 README 跑，NuGet 包目录复用主仓那份）。

## 范围追加（2026-10-30，leader 关 08d 时，DEBTS D361）

- `src/difficulty/osu/objectModel.ts:124` 的 `stackOffsetOf` 改成与官方 float32 相乘一致：常量取 `Math.fround(-6.4)`。官方是 `OsuHitObject.cs:92` 的 `StackHeight * Scale * -6.4f`。
- 08d 的扫描在 606 组乘积里找到 110 组差 1 ulp（`08d-evidence/seg1/fround-check.txt`）。
- 单测写在难度物件模型导出的接口上：选一组会差 1 ulp 的 CS 与堆叠高度（从那份扫描里挑），断言堆叠后的位置等于按官方 float32 算出的值。
- 拔线：常量改回 double 的 `-6.4`，这条要红。
- **阻塞解除**：08d 已并入（`3e5846b6`）。开工时以集成分支为起点。

## 第一段派发（2026-10-30，leader）

- 不开浏览器，haiku max，工作树 `lane/12c`，起点是集成分支（含 08d）。[brief](../lane-reports-2026-10-01/12c-evidence/seg1-brief.md)。
- 验收第 2 条要重跑 22f 段 A2 的 Catmull 比对，但 `osuRandom.test.mts` 还在 `lane/22f` 上，没有并进集成分支。所以本票不跑，由 22f 段 B 并入时照这条重跑：记下 Catmull 控制点前后的最大差，再收紧容差。22f 票面已记一笔。
- 跑 oracle 要显式设 `OW_REF_ROOT='$OW_REF_ROOT'`（08d 实测），NuGet 包目录复用主仓那份。

# 22h：可见性类 mod：HD / FL / Cover / Fade In（四模式）+ D116（追加票）

**Status:** done

**阻塞于**：~~**19f**~~（catch 那一段渲染器 `CatchPlayfieldRenderer.ts`；✅ 2026-10-17 已关）；~~**19h**~~（catch 的 Hidden 以 preempt 为基准，下落时长由它定；2026-10-16 leader 审 19f 第一阶段时补；✅ 2026-10-18 已关：P 由 `catchFallModel(AR).timePreemptMs` 给出，Hidden 读它，不读 T）；~~**36c**~~（同一渲染器相邻面；✅ 2026-10-16 已关）。
**性质**：功能 parity（观感 + 数值）。**起因**：45 号对账（2026-10-14）查出 spec 故事 62、63、123、124、149、173 从未开票；DEBTS **D116**（FL 的 OD 系数）、**D117**。

## 现象

- **面板上没有 HD / FL / CO / FI**：`src/mods/catalogue.ts:1-9` 把 HD/FL 列在「尚未分票」；mania 专属的 Cover/Fade In 连名单都没进（故事 123、173）。
- **渲染器里没有任何可见性限制**：四个 `*PlayfieldRenderer.ts` 都没有淡出遮罩、没有光斑。
- **倍率表只有痕迹**：`src/scoring/modScoreMultiplier.ts:127`（HD）、`:133`（FL）。
- **D116（FL 的 OD 系数）**：FL 在官方会改显示难度（`AdjustRank`），我们这边完全没有。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Rulesets/Mods/ModHidden.cs` 与四个 `*ModHidden`：各模式的淡出**时机与时长**（osu! 提前多久开始淡、mania/taiko 的常量不同）。故事 62 点名 taiko 的淡出常量。
   - `osu.Game/Rulesets/Mods/ModFlashlight.cs` 与四个 `*ModFlashlight`：`DefaultFlashlightSize` 逐模式的取值——已核实 **`TaikoModFlashlight.cs:26` 为 200**、**`ManiaModFlashlight.cs:27` 为 50**；osu!/catch 的圆斑取值开工时回参照树读。mania 的光斑是 `RectangularFlashlight` 着色器（`ManiaModFlashlight.cs:61`），taiko/mania 与 osu!/catch 形态不同。
   - `osu.Game.Rulesets.Mania/Mods/ManiaModCover.cs`：`Coverage` 的设置域已核实为 `BindableFloat(0.5f)`、`MinValue = 0.2f`、`MaxValue = 0.8f`、`Precision = 0.1f`；`ExpandDirection` 的方向枚举；`IncompatibleMods` 含 `ManiaModHidden` 与 `ManiaModFadeIn`（三件互斥，故事 173 还要求加 FL → 四者两两互斥，**开工时核实官方到底是哪四个互斥**）。
   - `ManiaModFadeIn.cs`：音符临近判定线才显现的窗口。
   - FL 对显示难度的影响：官方在 `GetAdjustedDisplayDifficulty` 一带做改判且**不降级**（`AdjustRank`）——D116 就指这条。逐 score 核实 FL 是否真的改 rank、改的是什么。
2. **四个渲染器**：
   - HD 的淡出遮罩（各模式常量照上表）。
   - FL 的光斑。**着色器自写**：`osu-resources` 不可抄，`RectangularFlashlight` 这个名字本身也不可引用（`CLAUDE.md` 素材边界）。
   - mania 的 Cover 遮罩与 Fade In 窗口。
3. **互斥与面板项**：HD / FL / CO / FI 进 `catalogue.ts`；mania 的四者互斥组照官方；taiko 的 HD/FL 只在自己的模式桶里出现（`coreModsForRuleset` 的模式分桶已有先例）。
4. **设置项**：Cover 的 Coverage（0.2–0.8）与 FL 的尺寸走 **22i** 的数据模型；本票先按默认值实现并把默认值写进票面。
5. **D116**：FL 的显示难度改判，与 `43i` 的显示层（D119）协调——显示难度的单一出处是 `applyModsToDifficulty`。
6. **故事 125（mania 的 Random/Mirror）不归本票**：它与 **22f** 的 Mirror / Random 是同一份物件变换。**2026-10-14 leader 裁定归 22f**（同一文件、同一份实现，不能拆两票）。本票只做可见性类。原文留档：plan.tsv 曾把它列在本票。开工时若 22f 已落地，本条只是 mania 侧的常量差异；否则交 22f 一起做。票面待实现方核实后二选一。

## 验收条件

1. 规则表逐条带出处，含四模式各自的 HD 淡出常量与 FL 尺寸。
2. 单测：四个模式各一条 HD 淡出曲线断言（亮度随时序的采样值等于官方公式现算）；FL 的尺寸逐模式断言；mania Cover 的 0.2/0.5/0.8 三档遮罩高度。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：开 HD 打一局，读游玩中物件的实际 alpha 随时间下降；开 FL 读光斑的实际半径。两处各自拔线必须红。
4. 互斥：mania 的 HD/FL/CO/FI 两两互斥，面板里选一个顶掉另一个（端到端断言选中集合）。
5. 回归：`tests/19e-hit-lighting.spec.ts`、`tests/19f-*`、`tests/gameplay-four-modes.spec.ts`；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮，亲眼看 PNG：HD 的淡出中间态、FL 的圆斑（osu!）与矩形（mania）、Cover 三档。

## 红线 / 约束

- port 块：**42230**。
- **素材边界**：FL 的光斑与 HD 的遮罩全部自绘/自合成；不得引用 `ppy.osu.Game.Resources` 的任何贴图名，不得引入官方着色器名。`src/skin/default/` 不得出现二进制。
- 四渲染器文件与 17b / 39f / 39g / 19f **可能重叠**，开工前按票面串行链确认。

## 裁定（2026-10-18，leader，审第一阶段报告后）

第一阶段报告：[`22h-evidence/phase1-design.md`](../lane-reports-2026-10-01/22h-evidence/phase1-design.md)（下称「报告」）。

**leader 回源亲核**（`pinned-b11b274d`）：
- HD 常量与形态：
  - osu! `OsuModHidden.cs:28-31`；
  - taiko `TaikoModHidden.cs:25,31`；
  - catch `CatchModHidden.cs:20-21,28`（`CatchFruitOnPlate = false`）；
  - mania `ManiaModHidden.cs:26-41,60-65`（覆盖量随连击、休息时为 0、`AgainstScroll`）；
  - `ManiaModFadeIn.cs:13-27`（Fade In 就是 HD 换成 `AlongScroll`）。
- 互斥：`ManiaModWithPlayfieldCover.cs:19` 与 `ManiaModFlashlight.cs:16` 双向声明。
- `AdjustRank`：`ModHidden.cs:23-36` 与 `ModFlashlight.cs:64-77` 逐字相同，都是把 X、S 升成银色。
- D116：`Flashlight.cs:73`，OD 系数 `0.985 + max(0, OD)²/4000`。
- FL 默认尺寸：osu! 125、taiko 200、catch 203.125、mania 50。只有 mania 的 `ComboBasedSize` 默认关。
- `IncreaseFirstObjectVisibility` 默认 true：`OsuConfigManager.cs:162`。
- 本仓：只有 mods 含 FL 时才计算 Flashlight 技能（`src/difficulty/osu/calculator.ts:92`），面板上又没有 FL，所以 D116 在产品里是惰性的，直到面板加上 FL。

结果与报告一致。

1. **票面改正**：报告 §6 的 12 条全部接受，**以报告 §6 为准**，上面「要建什么」「验收条件」里对应的写法作废。最重要的四条：
   - **D116 是 osu! Flashlight 技能的 OD 系数**（`Flashlight.cs:73`），落点在 `src/difficulty/osu/skills/flashlight.ts`，由 oracle 验证。它与显示难度无关，不需要和 `applyModsToDifficulty`（D119）协调：FL 不改显示的 CS、AR、OD、HP。
   - **`AdjustRank` 是升银**，HD、FL、CO、FI 四个都有。spec 故事 233（D124 写明随 HD/FL 归本票）的银色评级集合要包括 CO 与 FI。
   - **只有 mania 的 HD、FI、CO 是遮罩**：覆盖量随连击从 160 增到 400（参考高度 768），休息时段为 0；CO 的覆盖量是设置值。osu!、taiko、catch 的 HD 是逐物件的 alpha。验收 2 里 mania 那一条改成断言覆盖量随连击、随休息时段的变化。
   - **mania 的 HD、FI、CO、FL 两两互斥，共 6 对**，这是官方原样。osu!、taiko、catch 的 HD 与 FL 可以同时选。
2. **FL 的光斑无法回源**：着色器不在两棵参照树里，只能自写。
   - 半径语义照 spec 的读法：圆斑半径 = size；mania 光带的总高 = size。边缘过渡宽度取 `(smoothness − 1) × size`。
   - 这几项在报告与 spec 里都标「未回源」，不当成官方值。
   - 视觉循环只自查几何与层级，观感不作闸门。
3. **首个物件增强可见**：按官方默认值 true 实现（osu! 的第一个物件保留 approach circle，taiko 的第一个物件不淡出）。设置项本身登记 D209 → 32d。
4. **设置项**：22i 的 `SettingSource` 清单里缺 FL 的 `size_multiplier`、`combo_based_size`、osu! FL 的 `follow_delay`，以及 osu! HD 的 `only_fade_approach_circles`，登记 D210 → 22i。本票按默认值实现，并留出 `buildVisibilityConfig(mode, mods, settings?)` 这个入口，22i 只往 `settings` 里喂值。
5. **taiko 的逐物件 preempt**：照报告取 `timeRangeMs × baseScrollPxPerMs / obj.scrollPxPerMs`，这是本仓绘制几何上的对应，标为推断。
   - 官方 HD 从物件进场那一刻开始淡出（`fade_out_start_time = 1`），所以物件出现的时刻必须等于 `S − preempt_i`。
   - 本仓现在一律用 `obj.time − timeRangeMs`（`TaikoPlayfieldRenderer.ts:511,588,613`），SV < 1 时物件会在轨道中段凭空出现（推断，未复现）。
   - 登记 D207 → 本票 22h-2：先用 SV < 1 的夹具复现（钩子读物件出现时的 x），复现了就修并加拔线；没复现就在票面写明，再核销。
6. **渲染器每帧 `new Set`**：四个 `render()` 都有，与 16、20 号票验收条件「稳态每帧零新分配」不符。登记 D208 → 本票 22h-2：同一批函数要改，顺手换成复用的成员集合（`.clear()`），由 22h-4 的池化 spec 回归。
7. **mania 遮罩的区域**：用本仓的音符路径 `scrollLengthLogical` 作官方 HitObjectContainer 的对应，接受。本仓音符路径从 `STAGE_TOP_MARGIN = 60` 开始，不是像素等价，报告已写明。
8. **层级**：
   - FL 层在物件之上、DOM HUD 之下；
   - catch 的 FL 在 Visible area 遮罩之外，不被裁切；
   - 故事板前景层与 FL 的上下关系，由 22h-4 开工时回源核实（官方 `Player` 的层级），核实前不动故事板。

**拆分与顺序**（报告 §5，有一处调整）：
- **22h-1 纯规则**（haiku max，不开浏览器，现在开工）：
  - `src/mods/visibility.ts`：HD 各模式的 alpha、mania 覆盖量与遮罩几何、FL 的尺寸、连击缩放、休息时段、尺寸过渡、osu! 跟随步进，以及 `buildVisibilityConfig`；
  - FL 纹理烘焙的纯函数；
  - D116；
  - 单测 U1–U9、U13。
  - 这些在产品里都是惰性的，所以可以与 43m-a 第二段并行。
- **调整**：报告把银色评级集合（`rank.ts`、`App.svelte:436`、`LeaderboardPanel.svelte:222`）放在 22h-1，**改到 22h-3**。CO、FI 进面板之前它没有意义；`App.svelte` 也不该在别的道跑浏览器回归时被改。
- **22h-2 渲染接线**（sonnet xhigh，不开浏览器）：四个渲染器、`registry.ts`、`ModeRenderer.ts`、四个 ruleset 的 `currentCombo`、osu! 的 `cursorPositionAt`、测试钩子，以及 D207、D208。
  - 要等 43m-a 第二段的浏览器回归跑完再开工，因为那批回归会进游玩屏，渲染器的在制改动会混进它的构建。
  - 同改 `Gameplay.svelte` 两行，与第 6 组串行链共用文件，开工时链上不能有在跑的票。
- **22h-3 目录、银色集合与 oracle**（haiku max，不开浏览器，22h-2 之后）：`catalogue.ts`、`challengeCatalogue.ts`，银色集合，重新生成 oracle，以及四处写死的测试。它会改选歌页的 mod 面板与顺序热键，所以不与选歌页的浏览器回归重叠。
- **22h-4 浏览器**（sonnet xhigh）：E1–E6、视觉循环三轮、报告 §4.4 的回归、43j 的 Ranked 表。
- 关票在 22h-4 之后。D207、D208 在 22h-2 交付时核销。

## 22h-1 验收（2026-10-18，leader）

实现方交付原文：[`22h-evidence/22h-1/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-1/delivery-report.md)。

**结论：接受，提交。**

- **范围**：
  - `src/mods/visibility.ts`：HD 各模式的 alpha、mania 覆盖量与遮罩几何、阻尼、FL 尺寸与过渡、osu! 跟随步进、`buildVisibilityConfig`；
  - `src/modes/flashlightBake.ts`：自写，标「未回源」；
  - D116 一行（`src/difficulty/osu/skills/flashlight.ts`，在 AP 之后，与官方 `Flashlight.cs:73` 同位）；
  - 三份单测。
  - 产品里没有任何调用点。D116 只在 mods 含 FL 时才跑，面板上还没有 FL。
- **leader 复核**：
  - 重跑四份测试（visibility、烘焙、flashlight、oracle），205 条全过。oracle 的 145 条与改动前逐条相同。
  - 抽读 `osuHdCircleAlpha`、`taikoHdAlpha`、`catchHdAlpha`、`maniaHdCoverage`、`maniaHdFilledFraction`，与官方公式一致。
- **实现方的验证**：60 条单测的期望值都是手算的数；20 条拔线全红。M12 第一次没红，因为夹紧把改后的延迟夹回了 120；补上常量断言后变红。
- **`npm run check`**：实现方那次退出 1，唯一失败是 `src/screens/songSelectRowContrast.test.mts`。它直接读工作树里的 `SongSelect.svelte`，红是 43m-a 在制改动引起的，与本段无关，leader 已转告 43m-a。
- **交给 22h-2**：见交付报告第 7 节。其中：
  - 烘焙纹理的纹素中心约定，摆放时不照它会差半个纹素；
  - tick 与 HD 都不含进场，调用方要乘上进场 alpha；
  - 官方 `BreakTracker` 的两支（开局之前、已完成）还没实现；
  - osu! FL 跟踪滑条时的变暗（0.8）还没实现。
  - 这几项都在报告 §3.4、§3.5 的接线范围里，归 22h-2。
- **不做**：`src/difficulty/osu/preprocessing.ts:14` 的 0.3 与新模块里的常量同值同出处，各自引用官方行号；去重不改行为，报告也标为可选。

## 补充裁定（2026-10-18，leader，派 22h-2 前）

- **22h-2 改为可开浏览器**（原裁定写「不开浏览器」）。两件事离不开浏览器：
  - D207 要先复现，读的是物件出现那一帧的真实位置；
  - 引入 `objectsLayer` / `notesLayer` 会改变 nomod 时的场景树，设计报告 §4.4 的回归要在本段就跑，不能等到 22h-4。
- 本段的浏览器证据只有两类：D207，与 nomod 不变。HD、FL 的端到端仍归 22h-4（面板在 22h-3 才有入口）。
- 浏览器通道串行：43m-a 第二段跑完之后 22h-2 先用，再轮到 16b S2。
- brief：[`22h-evidence/22h-2-brief.md`](../lane-reports-2026-10-01/22h-evidence/22h-2-brief.md)。

## 补充裁定二（2026-10-18，leader，派 22h-3 前）

- **两处银色评级调用点改归 22h-4。**
  - `src/App.svelte:436` 与 `src/scores/LeaderboardPanel.svelte:222` 属于 16b S2 的独占文件；22h-3 要和 16b S2 并行，就不能碰它们。
  - 22h-3 只在 `src/scoring/rank.ts` 里把触发银色的 mod 收成一处（含 CO、FI），并补单测。
  - 两处调用点改调它，由 22h-4 做：22h-4 持有浏览器通道，用 E5 的端到端证明。
  - 在 22h-4 之前，CO、FI 打出 S/X 不会升银。票还没关，不进 DEBTS。
- **面板 spec 的期望值由 22h-3 跟着目录一起改。**
  - 22h-3 不开浏览器。leader 提交前在隔离构建上重跑这 4 个 spec，加上 mod 管线的 4 个（`22c-mod-composition`、`24b-challenge-mods`、`mods-bake-once`、`mods-score-multiplier-e2e`）。
  - 原写法「22h-4 做 43j 的 Ranked 表」作废。
- 浏览器通道顺序：22h-2 由 leader 重跑并提交后，02g 第二阶段先用；22h-3 与 16b S2 同时写代码、不开浏览器；22h-3 的 leader 重跑排在 02g 之后、16b S2 的浏览器段之前。
- brief：[`22h-evidence/22h-3-brief.md`](../lane-reports-2026-10-01/22h-evidence/22h-3-brief.md)。

## 22h-2 验收（2026-10-18，leader）

实现方交付：[`22h-2/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-2/delivery-report.md)（sonnet xhigh）。

**结论：接受，提交**（`git log --grep '^22h-2'`）。D207、D208 核销。下一段 22h-3（目录与 oracle，已派出）。

- **范围**：
  - `registry.createModeRenderer` 多收必填的 `RendererOptions`。`Gameplay.svelte` 只加了 import、一个 `$derived`、两处传参；首局与重开传同一份 `visibilityConfigFor`，它补上 `breaks` 与 `gameplayStartTimeMs`。
  - 四个渲染器接上 HD、FL、遮罩：
    - osu、taiko 引入 `objectsLayer`，mania 引入 `notesLayer`；catch 的 FL 挂在 `visibleArea` 之后。
    - nomod 时 catch 不新增 stage 子节点；没有 spec 断言 `stage.children`，实现方 grep 过。
  - 四个 ruleset 加无分配的 `currentCombo`；osu 另加 `cursorPositionAt`。
  - `visibility.ts` 只追加 `visibilityIsBreakTime`（`BreakTracker.cs:54-68`），复用 `localPlayingState.ts` 的 `isBreakTimeAt`。那个模块只 import 一个类型，`mods/` 依赖它不引入运行期副作用。
  - 新文件：`src/modes/shared/` 下五个模块（可见性接线、FL 尺寸驱动、FL 层、mania 遮罩、测试钩子），`osuFlashlight.ts`、`osuHdTick.ts`、`taikoPreempt.ts`，以及 8 个单测文件；端到端 `tests/22h2-taiko-preempt.spec.ts` 与 `tests/helpers/visibility22h.ts`。
- **leader 复核**：
  - 读了 `Gameplay.svelte`、`registry.ts`、`visibility.ts`、ruleset 的全部改动，以及 taiko 渲染器的全部改动。
    - HD 只乘 alpha，命中飘字不因 alpha 为 0 提前返回；D208 的集合改为复用加 `clear()`。
  - 测试钩子 `window.__owVisibility()`：构造时装，`dispose()` 时卸，只删自己装的那个；产品代码里没有读取方。
  - **独立重跑**：独立重跑：在 22h-2 提交的隔离构建上，55 个文件 310 条全过，0 重试、0 flaky（[`22h-2/leader/`](../lane-reports-2026-10-01/22h-evidence/22h-2/leader/README.txt)）。清单含实现方 nomod 回归的 33 个文件、D207 的 spec，以及其余所有会进游玩屏的 spec。
- **D207（taiko 逐物件 preempt）**：
  - 自造 taiko 夹具（SV 1 / 0.5 / 2），在暂停态下按 1 ms 二分读物件第一次可见的时刻与 x。
  - 读数：
    - 新实现：慢物件 t=2191、x=799.98；快物件 t=26762、x=799.95。预测分别为 2190.5、26761.9。
    - 旧公式（副本 m1、m2）：慢物件 t=17048、x=347.6，在轨道中段凭空出现；快物件 t=23048、x=2609，在轨道起点之外。
  - 拔线两根都红。taiko 的 `preempt_i` 公式是本仓绘制几何上的对应，标为推断（裁定第 5 条）。
- **D208**：四个渲染器的「本帧仍可见」集合全部改为复用。mania `renderBarLines` 每帧仍新建数组，不在 D208 的字面范围内，另登 D220。
- **新登记**：
  - **D219 → 新票 18c**：taiko 的轨道宽度恒为 800，不随画布。`layoutStatic` 读 `bar.width`，`resize` 传进来的宽度从未用上（`TaikoPlayfieldRenderer.ts:576-590`）。这是 D207 的 spec 读到的；先于本段就存在，本段没有动。
  - **D220 → 20b**：mania 小节线每帧新建数组，并用 `includes` 逐个查（`ManiaPlayfieldRenderer.ts:356-393`）。
- **没有证据的部分，照实记录**：
  - HD、FL、CO、FI 在真实游玩里没有端到端证据，因为面板上还点不出来。实现方在强制开 mod 的副本上冒烟了 10 个组合，没有页面错误，看过 4 张截图；这只算冒烟。端到端归 22h-4 的 E1–E6。
  - 实现方自定、未回源的几何：
    - mania 遮罩区域取本仓音符路径 `[STAGE_TOP_MARGIN, 判定线]`；
    - FL 光带总高为 size × `gameScale`；
    - osu FL 没有光标样本时停在 playfield 中心；
    - 多条滑条同时存活时，dim 取最后一条。
    - 22h-4 回源核对这几条。
- **交给 22h-3、22h-4**：
  - 钩子形状见交付报告 ⑩；`OsuPlayfieldRenderer.setFlashlightClock` 可注入墙钟。
  - `VisibilitySettings` 还没从设置模型喂进来（D210 → 22i），目前一律用官方默认值。

## 22h-3 验收（2026-10-18，leader）

实现方交付：[`22h-3/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-3/delivery-report.md)（haiku max）。

**结论：接受，提交**（`git log --grep '^22h-3：'`）。

- **范围**：
  - `catalogue.ts`：在 NC 之后加 FI、HD、CO、FL，classic 热键 F/F/F/G；`CORE_RULESET_COVERAGE` 让 FI、CO 只进 mania；`MOD_RANKED`：HD、FI、FL 按默认配置判，CO 恒 Ranked。
  - `challengeCatalogue.ts`：mania 的 `['FI','HD','CO','FL']` 互斥组。
  - `rank.ts`：`SILVER_RANK_MODS` 与 `hasSilverRankMod`。
  - oracle 重新生成（作业 167 → 193）。
  - 单测与面板 spec 的期望值。每处「原值 → 新值 + 理由」见交付报告 ①。
- **leader 复核**：
  - 读了 `catalogue.ts`、`rank.ts` 的全部改动；官方出处见交付报告 ②。
  - 隔离抽查（[`22h-3/leader-spot1/`](../lane-reports-2026-10-01/22h-evidence/22h-3/leader-spot1/README.txt)）：8 个 spec 共 78 条，76 过。两条红都在 `43j-songselect-mods-panel.spec.ts:968` SCROLL（1024×768、1920×1080），「网格下沿到滚动区下沿 ≈ 4px」两次都读到 3.296875。
    - 原因：mania 多了四张卡，内容高度的小数部分变了；Chromium 算最大滚动距离时截掉小数，焦点环被裁掉 0.7px。
    - 处理：改产品，不放宽测试。`.ss-mod-chips-scroll` 的下内边距 4 → 5px，下外边距同步改，外部几何不变。
    - 改后复核：在 HEAD（`83c69ea`）原样的隔离构建上重跑同一组 8 个 spec，78/78 全过、0 flaky；43j 的两条 SCROLL 这次都过（[`22h-3/leader-recheck/`](../lane-reports-2026-10-01/22h-evidence/22h-3/leader-recheck/README.txt)）。同一组 spec 也覆盖了 22h-3b 两段的难度改动（43i 12/12）。
- **顺序热键的字母后移了**，没有 spec 断言这些字母：
  - osu、taiko、catch：F=HD、G=FL、H=AC；
  - mania：F=FI、G=HD、H=CO、J=FL、K=AC。
  - 22h-4 写端到端时不要假设旧字母。
- **银色**：CO、FI 打出 S、X 暂不升银。两个调用点归 22h-4（补充裁定二）。

## 22h-3b 验收（2026-10-18，leader）

实现方交付：[`22h-3b/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-3b/delivery-report.md)（sonnet xhigh）。两边逐物件导出也在同一目录。

**结论：接受，提交**（`git log --grep '^22h-3b'`）。

- **根因**：
  - 官方：`new Flashlight(mods, beatmap.HitObjects.Count)`（`OsuDifficultyCalculator.cs:174`），传的是谱面物件数；难度物件从第二个物件起建（`:155`），比谱面物件少 1。
  - 本仓：此前两处都传难度物件数。
  - 后果：FL 的长度系数 `0.7 + 0.1·min(1, N/200) + …`（`Flashlight.cs:83-84`）在 N=124 时偏 5e-4，星级偏 −1.08e-4。
  - 22h-3 提的两个假设（float32 坐标、判定窗），数据上都不成立。
- **leader 复核**：
  - 读了官方 `CreateSkills` 与 `Flashlight.DifficultyValue`，以及本仓的修复：`createFlashlight` 传 `model.objects.length`，两个调用点共用。
  - `cmp` 了 6 个生成产出，与仓库夹具逐字节相同。
  - 自己重跑 `oracle.test.mts` 与 `calculator.test.mts`：180/180。
- **实现方的验证**：
  - 只把 N 改成 124，残差就从 −1.08e-4 变成 6.8e-10。
  - 拔线两根：两处都退回、只退 Timed 一处，各自变红。
  - `npm run check` 退出 0。
- **余下的 6.8e-10**：在容差之内，与 nomod 那一行同量级（7.3e-10）；推断来源是滑条尾端 float32 有 1–4 ulp 的差。在 oracle 容差的定义之内，不登记欠账。
- **覆盖缺口**：FL 的 hidden 分支只在 HD+FL 时生效，而作业矩阵里没有组合行。补组合行交 22h-3c：已补，见下面「22h-3c 验收」。

## 22h-3b 第二段验收（2026-10-18，leader）

起因是 22h-3c 新加的 `osu diffcalc-test.osu [HD+FL]` 一行不过（−0.0541）。leader 把修复交回 22h-3b 的实现方（[`22h-3b/part2-brief.md`](../lane-reports-2026-10-01/22h-evidence/22h-3b/part2-brief.md)）。交付：[`22h-3b/part2-delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-3b/part2-delivery-report.md)（sonnet xhigh）。

**结论：接受，提交**（`git log --grep '^22h-3b 第二段'`）。

- **根因**：
  - 官方 `OsuModHidden.ApplyToBeatmap`（`OsuModHidden.cs:35-51`）把非滑条物件的 `TimeFadeIn` 改成 `TimePreempt × 0.4`，滑条保持默认，嵌套物件递归。
  - `OsuDifficultyHitObject.OpacityAt` 的 hidden 分支，淡出起点读这个调整后的 `BaseObject.TimeFadeIn`（`:164`）；淡入时长仍是未调整的 `400 × min(1, TP / 450)`（`:159`）。
  - 本仓此前淡出起点也读谱面级的 400。第一处分叉在难度物件 5 的第 0 步 `opacityBonus`：官方 1.3265，我们 1.1023。
- **修复**：
  - `objectModel.ts`：三种顶层物件都带 `timeFadeIn`，由 `buildOsuBeatmapModel(beatmap, { hidden })` 决定。
  - `preprocessing.ts`：淡出起点读 `baseObject.timeFadeIn`。
  - `calculator.ts`：整谱与 Timed 两个调用点共用 `buildModelForMods`。
  - 修后这一行 +6.2e-10。
- **leader 复核**：
  - 逐行对过官方 `OsuModHidden.cs`、`OsuDifficultyHitObject.cs:156-174`、`OsuHitObject.cs:180`。
  - `Spinner.cs` 不改 TimePreempt，所以转盘同样是 0.4 × TP。
  - `ModWithVisibilityAdjustment.ApplyToBeatmap` 只记下首个物件，不动数值。
  - `tsc`（app、tests）0 错；工作树上 oracle、calculator、hiddenFadeIn 共 195/195。
  - 这一笔单独也是绿的：在 HEAD 副本上叠这 4 个文件，用 HEAD 的 oracle（193 作业），`src/difficulty/**` 加 `sliderObjects` 共 274/274。
- **实现方的验证**：
  - 拔线 A–E 五根：淡出起点退回、模型不应用 HD、只让 Timed 一处不传、滑条也被调整、淡入时长误用调整值。每根都至少让一条测试变红。
  - 消费者清单逐个对到官方位置（交付报告 ⑨）。
- **单独 HD 的 oracle 行修前为何也过**：Reading 只在完美叠放分支（`reading.ts:150`）读 hidden 的淡出起点，现有夹具没有物件走进去，HD 行修前修后逐位相同（交付报告 ⑧）。
- **还没有数值证据的三处**：这个分支、TimePreempt 不是 704 的 HD、HD 加倍速。登记 D221，由 22h-3d 补（[brief](../lane-reports-2026-10-01/22h-evidence/22h-3d-brief.md)，haiku max，不开浏览器）：自造 `StackLeniency: 0` 的夹具，加 HD+HR、HD+DT 组合行。

## 22h-3c 验收（2026-10-18，leader）

brief：[`22h-3c-brief.md`](../lane-reports-2026-10-01/22h-evidence/22h-3c-brief.md)；交付：[`22h-3c/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-3c/delivery-report.md)（haiku max）。

**结论：接受，提交**（`git log --grep '^22h-3c'`），排在 22h-3b 第二段之后，两笔各自都是绿的。

- **范围**：`run.mjs` 的 `exclusive(r, a, b)` 直接查产品的 `EXCLUSION_GROUPS` 与 `challengeExclusionGroupsForRuleset(r)`。HD 与 FL 都提供且不互斥时加一组；osu、taiko、catch 加，mania 两者互斥不加。
- **生成**：作业 193 → 202，校准全过。`difficulty.json` 只多 9 行与 `jobCount`（`git diff` +10 −1），其余 5 个产出逐字节不变。
- **结果**：
  - 9 行里 8 行是验收行，第一次跑 7 过 1 败。那一败就是 HD 逐物件 `TimeFadeIn` 的缺陷，修在 22h-3b 第二段，修后 8 行全过。
  - osu→taiko 转谱行照旧只作参考（所有者 Q4）。
- **leader 复核**：`.tmp/diffcalc-oracle/out/` 的 6 个产出与仓库夹具 `cmp` 逐字节相同。
- 实现方停在第 ③ 步、没有自己回退 oracle 数据，是照任务书做的：有不过的就报告分叉，不改难度代码。

## 22h-3d 验收（2026-10-18，leader）

brief：[`22h-3d-brief.md`](../lane-reports-2026-10-01/22h-evidence/22h-3d-brief.md)；交付：[`22h-3d/delivery-report.md`](../lane-reports-2026-10-01/22h-evidence/22h-3d/delivery-report.md)（haiku max）。

**结论：接受，提交**（`git log --grep '^22h-3d'`）。D221 核销。

- **范围**：
  - `run.mjs` 加 HD+HR、HD+DT 两组，条件与 HD+FL 相同（两者都提供且不互斥）。四个 ruleset 都加。
  - `Diagnose.cs` 只加诊断字段：完美叠放分支的三个条件，以及它们同时成立的结果。`generate`、`calibrate` 不变。
  - 自造夹具 `src/difficulty/osu/fixtures/ow-hidden-stack.osu`：
    - 纯 ASCII，LF；
    - AR 9，TimePreempt 600；`StackLeniency: 0`；
    - 65 个物件，相邻完全重合的物件对取了多种间隔，跨过阈值 0.3 × TP 的两侧都有。
  - oracle 重新生成：difficulty 作业 202 → 246，`playable-osu` 12 → 15，校准全过。
- **分支确实被走到**（官方 `diagnose-osu` 读数）：
  - HD 下有 8 个难度物件三个条件同时成立，HD+HR 下 5 个，HD+DT 与 HD 相同。
  - 对照组：间隔 100 ms 的滑条 `opacityAt` 是 0.444，说明滑条的 `TimeFadeIn` 没被 HD 调整；间隔 230 ms 的圆在阈值之外。
- **结果**：`oracle.test.mts` 213/213（新增 40 个验收行，最大差 9.9e-8）；`oraclePlayable.test.mts` 43/43。
- **拔线**：在副本里把淡出起点退回读 `rawTimeFadeIn`。
  - 新夹具的 HD、HD+FL、HD+HR、HD+DT 行都变红。
  - 旧夹具的单独 HD 行仍绿。这说明新夹具能分辨这个缺陷，旧夹具不能。
- **leader 复核**：
  - `.tmp/diffcalc-oracle/out/` 的 6 个产出与仓库夹具 `cmp` 逐字节相同。
  - 自己逐文件重跑：`oracle.test.mts` 213/213、`src/modes/oraclePlayable.test.mts` 43/43、`hiddenFadeIn` 7/7、`calculator` 15/15。
    - 更正：前一次合跑写成 235/235，其中把 oraclePlayable 的路径错写成 `src/difficulty/`。`node --test` 多文件合跑时对不存在的路径不报错，那次的 235 实际只含另外三个文件。
  - 夹具字节检查：没有非 ASCII，没有 CR。
  - 诊断里的分支条件与官方 `ReadingEvaluator.cs:137` 逐字一致。
- **收尾**：实现方的 ⑨ 指出，`oracle.test.mts` 的「验收覆盖面」用例没有要求组合行，重新生成时漏掉也不会报。leader 派 haiku 补上：`required` 按 `run.mjs` 的同一条件加 HD+FL、HD+HR、HD+DT。拔线：副本里删掉 osu `diffcalc-test` 的 HD+DT 行，这个用例变红，消息点名缺 HD+DT；工作树 213/213。README「自造夹具」一节有两个列表项粘在同一行，一并拆开。同一位实现方还发现 `npm run check` 从不类型检查 `src/**/*.test.mts`，另开 02j（D222）。
- **没有实跑的拔线**（推断）：滑条也被调成 0.4 × TP、DT 下混用缩放时间这两种。依据是官方的 opacity 读数，说明它们会被新夹具抓住，但没有在副本里跑过。TP 只覆盖了 600 与 450 两个值。

## 22h-4 第一段审查（2026-10-19，leader）

第一段交付已收（`lane-reports-2026-10-01/22h-evidence/22h-4/seg1-report.md`）。回源核对后的处置：

- **两处回源改正成立，采纳**：
  - osu! FL 无光标样本时洞心在覆盖层左上角（`ModFlashlight.cs:184` 字段初值 `(0,0)`，构造函数不设它）。
  - 多条滑条同时存活时由**开始最早**的那条决定 dim（`HitObjectContainer.cs:180-186` 按开始时刻降序、`CompositeDrawable` 正序 update，最后写入的是它）。
- **首样本直接落位没有官方依据，改**：官方 `OsuFlashlight.OnMouseMove`（`OsuModFlashlight.cs:74-83`）对每个样本都做 `pos += (dest−pos)·Out(min(dt,delay)/delay)`，第一次也一样（从覆盖层左上角的 `(0,0)` 起步）；`IRequireHighFrequencyMousePosition` 没写「鼠标进窗口就补一个」这类特例。所以第一段把 E2c 的断言放宽成「已离开 (0,0)」是正确的过渡，但实现要补上：去掉首样本落位，第一步也按公式走。
- **dt 用游玩时间，不用墙钟（更正第一阶段 §3.5 末句）**：第一段按设计文档用了墙钟帧间隔。回源：`DrawableRuleset.cs:177-188` 把 `Overlays`（FL 挂在这里）放进 `FrameStabilityContainer`，而它在 `:104` 把 `Clock` 设成自己，`:195-205` 用 `manualClock` 推进后再 `framedClock.ProcessFrame()`。所以官方 FL 读到的 `ElapsedFrameTime` 是**游玩时间**的帧间隔：随倍速缩放、暂停时为 0（`:134-139` 暂停直接返回，不推进）、追帧时按最大 1/60 s 一段段推进（每段各派发一次 update 与鼠标事件）。**确定性由调用方注入 `dt` 仍成立**，注入的改为游玩时间的帧间增量。
- **每帧都推进（光标没动也推进）保持**：`InputManager.cs:469-497` 在 `CurrentState.Mouse.IsPositionValid` 时每个 update 都向高频目标派发一次 `MouseMoveEvent`，不要求在本次 update 内移动过。这一点第一段的实现是对的。
- **补做已收（2026-10-19）**（[报告](../lane-reports-2026-10-01/22h-evidence/22h-4/seg1-supplement-report.md)）：首样本从画布 `(0,0)` 的 osu!pixel 反算点起步、按同一公式走；dt 取游玩时间帧间增量 `osuFlashlightElapsedFrameMs`，`setFlashlightClock` 已删。
  - 实现方没照 leader 写的 `max(0, …)`，返回带符号的差，再由步进取绝对值。这是对的：官方是 `Math.Abs(Clock.ElapsedFrameTime)`（`OsuModFlashlight.cs:80`），向后 seek 时也走一步，`max(0, …)` 会让回退时不动。
  - 上面裁定里 `:104`、`:134-139`、`:195-205` 这几处行号说的是 `osu.Game/Rulesets/UI/FrameStabilityContainer.cs`，不是 `DrawableRuleset.cs`；实现方已核，代码注释写的是前者。

## 22h-4 第二段验收与关票（2026-10-19，leader）

第二段交付已收（[报告](../lane-reports-2026-10-01/22h-evidence/22h-4/seg2-report.md)，原始读数在 [`22h-4/seg2/`](../lane-reports-2026-10-01/22h-evidence/22h-4/seg2/)）。**结论：接受，22h 关票。**

- **实现方的读数**：
  - fixed 41/41（`seg2/runs/fixed-final.json`、`fixed-fl2.json`）。
  - head 红 5 条，都是预期的：E2c 三条（洞心从左上角起步、暂停不动、最早的滑条说了算），E5 的 mania CO 与 FI（调用点改之前不升银）。其余用例在 head 上本来就绿，红的证据来自拔线（`seg2/runs/head-all.json`、`head-fl2.json`）。
  - 拔线 31 根，每根各红预期的用例（`seg2/mutations/mut-summary.txt` 与逐根的 JSON、补丁）。`callsite-app` 与 `callsite-leaderboard` 只红各自那条断言，说明两个调用点各自被测到了。
  - `fl-follow-delay` 的原定义（120 → 1）是等价变异：`snapSetting` 把 1 夹回 120。改成 120 → 480 后红 2 条，采纳。
  - 回归 §4.4 共 36 个文件 254 条（`seg2/runs/reg-*.json`、`reg-summary.txt`）。43i 的「切回刚算过的 mod 集合命中缓存」在约 15 分钟的批量里红过一次（`cacheHitCount` 只涨了 1），单独重跑 12/12。本票没有改星级与缓存。
- **第二段对 spec 的三处夹具改动**，都有首次读数为据，判定阈值没动，采纳：
  - E5 的 S 级夹具从 12 个物件改成 14 个。官方 S 的线是准确率 0.95（`ScoreProcessor.cs:34-39`），12 个物件里有一个 OK 只有 0.9444，读到的是 A。
  - 密集夹具从 260 改成 270。260 正好是最后一个物件，官方 `BreakTracker.cs:66` 在 `HasCompleted` 时算休息，覆盖量读到 1.8e-73。
  - catch 密集夹具的间隔从 100 ms 改成 200 ms。被动接住的果实要等两个 rAF，100 ms 只剩约 22 ms 余量。
- **视觉循环三轮**（R1 几何、R2 边缘与层级、R3 过渡）：预测先落盘（`seg2/visual/vl-predictions.txt`），实现方逐张写了看到的。预测错的四处都是预测本身算错，产品是对的（滑条头 S−200 的 0.111、osu 圆淡入 0.75、CO 下音符的 y、R2 第一次的脚本先 seek 后暂停）。
- **leader 复核**（证据 [`22h-4/seg2/leader-recheck/`](../lane-reports-2026-10-01/22h-evidence/22h-4/seg2/leader-recheck/)）：
  - 副本：HEAD `<pruned>` 加本票 6 个 `src` 文件，与实现方的 fixed 副本 `diff -rq` 逐字节相同；HEAD 从 `a645176` 起只动过 `.scratch/`。
  - 端到端：22h4 六个 spec，加回归里与本票改动同路径的 14 个 spec（osu 游玩、帧缓冲、导入皮肤、mod 组合、mod 面板、成绩与结算），共 150 条全过：22h4 六个 spec 41/41，回归 14 个文件 109/109，没有 flaky（`--gpu`，21.7 分钟，`seg2/leader-recheck/recheck.json`）。
  - 提交态：样式检查、svelte-check（1170 个文件 0 错）、三份 `tsc` 都退出 0，单测 3762/3762。
  - 亲眼看了四张 PNG（`seg2/visual/`）：
    - mania HD 连击 260：判定线以上一段实心，越靠近越暗；
    - osu FL 洞在圆上：洞外全黑，HUD 在 FL 之上；
    - taiko FL 带物件：洞内的咚可见，鼓面被洞边裁掉，与官方一致；
    - osu 滑条 dim：按住时洞内整体压暗。
- **截图里查出的一处产品缺陷**：所有暂停态游玩截图的右上角都挂着「导入完成」，盖住准确率。leader 回源：官方关闸时立即 `FlushAllToasts()`，本仓只卸载托盘，暂停或休息时还在计时的 toast 就又冒出来。登记 **D251 → 38h**。
- **未验证与局限**（报告 ⑤）：
  - CO 的 0.2 与 0.8 档面板上点不出来（设置项归 22i，D210），端到端与视觉只做了默认 0.5，这两档只有单测几何。验收第 6 条的「Cover 三档」因此只做到一档，剩下两档交 22i：已写进 22i 票面「范围追加 D210」。
  - HD 的 400 封顶、双舞台只有单测。`cover-no-mask` 等拔线下，E3b 的像素断言有没有单独变红，没有逐条核。
- **核销**：
  - D116（FL 的 OD 系数）：22h-1 接上；22h-3 把 FL 加进 oracle；22h-3b 修正物件数、补上 HD+FL 之后，FL 各行与官方实跑值的残差在 1e-9 量级。
  - D127（四模式的 HD / FL，mania 的 FI / CO 与互斥）：22h-1 到 22h-4。
  - D117 是 🔁 拆票行，22h 这一份随本票完成；其余四张票未关。

## 后续（2026-10-19，leader）

「裁定」第 5 条（taiko 逐物件的 preempt 取 `timeRangeMs × baseScrollPxPerMs / obj.scrollPxPerMs`，标为推断）有一个前提：渲染器把屏上滚速对第一个物件归一化。leader 复核 18f 时查出，这个归一化本身就与官方不同（DEBTS **D258**）。**18h** 会把 preempt 换成官方的 `TimeRange / Multiplier`（`TaikoModHidden.cs:51`），本票的端到端在 18h 的回归范围里。

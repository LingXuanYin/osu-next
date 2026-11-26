# 339：taiko 打击音符照官方 Argon 的样子

**Status:** done

**类别**：观感 · **区域**：游玩 / taiko
**来源**：2026-11-25，细节盘点（对照官方源码 `pinned-b11b274d`，证据截图和逐帧采样留在 leader 暂存目录 `polish-audit/`）。所有者同日原话：「还是有各种细节不够精致，osu官方客户端在很多细节上做的很精致，我们尽可能还原（但是考虑成本，消耗太大就算了）」。

## 现象

- 打击音符是纯色圆：don 是红圆加深色内圆，kat 是中间镂空的蓝圆环（`src/skin/svg/taikoTextures.ts:48-58`，用在 `src/modes/taiko/TaikoPlayfieldRenderer.ts:1752`、`:2025` 的 `layoutCirclePiece`）。
- 官方 Argon：竖向渐变底色，黑底加两层环，中间一个横向压到 0.8 的 `‹` 图标。`osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonCentreCirclePiece.cs:18-31`，渐变 (241,0,0)→(167,0,0)；`ArgonRimCirclePiece.cs:18-31`，渐变 (0,161,241)→(0,111,167)；两者都继承 `ArgonCirclePiece`。
- 同一条轨道上的鼓卷和摇铃中心已经是 Argon 结构（18g），只有打击音符不一样。现成零件：`ArgonCirclePiece` 的黑底和环常量在 `TaikoPlayfieldRenderer.ts:252-258`，摇铃中心的画法在 `:2322`，`‹` 图标在 `:2232`。

## 待定（要所有者一句话）

`docs/SPEC.md:17` 要求视觉原创，不用官方 Argon 皮肤的具体设计。但 18g 的摇铃中心已经照 Argon 的结构和渐变色做了（`TaikoPlayfieldRenderer.ts:249-251`），2026-11-16 所有者也裁定过判定色照官方。这张票是照 Argon（结构 + 渐变色）做，还是只取结构、颜色自选，要所有者定。

成本估 M：只动 taiko 渲染器和贴图，没有开着的票会撞。导入旧版皮肤走 39j 的路径，不受影响。

## Agent Brief（2026-11-26 leader 分诊）

所有者 2026-11-26 对「照官方 Argon（结构 + 渐变色）还是只取结构、颜色自选」答「按你的来」，leader 的推荐是照官方，所以照官方 Argon 做。

**做什么**：内置皮肤下的 taiko 打击音符（don / kat，含大音符）改成官方 Argon 的样子。逐项照原文（`pinned-b11b274d`）：
- `osu.Game.Rulesets.Taiko/Skinning/Argon/ArgonCirclePiece.cs:47-66`：底是 `Color4(0,0,0,190)` 的实心圆；外环边框厚 20/70、颜色 = accent × 0.5 alpha（`:37`）；内环边框厚 5/70、颜色 = accent（`:38`）；环的边框厚度 = 相对值 × 直径（`RingPiece.cs:37`）。
- accent 是竖直渐变：don（`ArgonCentreCirclePiece.cs:18-21`）顶 (241,0,0) → 底 (167,0,0)；kat（`ArgonRimCirclePiece.cs:18-21`）顶 (0,161,241) → 底 (0,111,167)。
- 中间是 angle-left 图标，`Size = ICON_SIZE`（20/70 直径，`ArgonCirclePiece.cs:13`）、`Scale = (0.8, 1)`，颜色缺省白；don 和 kat 用同一个图标（两个文件 `:23-31`）。
- 命中白闪与 kiai 拍闪（`ArgonCirclePiece.cs:84-111`）本仓已有（`TaikoPlayfieldRenderer.ts` 的 `flash` 层，18b），保持不动，只核对层序：闪层在两个环之后、图标之前（`:51-58`、`:23-31` 的 AddInternal 顺序）。

**现成零件**：`TaikoPlayfieldRenderer.ts:252-258` 的 Argon 黑底和环常量，摇铃中心的画法（同文件 `ArgonSwellCirclePiece` 那一段），tick 的 angle-left 字形（`drawTick`，`icons.ts` 的原 path + `fitGlyph`）。复用它们，不另画一套。

**性能是硬约束**（所有者 11-25 刚反映 taiko 密集段卡）：
- 不许每个音符一个 `Graphics` 或每帧重画。做法：把 don、kat 各烘成一张贴图（渐变、环、图标都烘进去，彩色，不再走 tint），所有同类音符共用；大音符用同一张贴图放大。两张贴图仍能进同一批次。
- 烘出来的彩色贴图不再被 ruleset `.tint` 相乘：确认 `layoutCirclePiece` 对这两张贴图不设 tint（`CLAUDE.md`「会被 tint 的元素必须画成无彩色」那条反过来说：彩色贴图就不能再 tint）。
- 成对测量：照 `diag/c-perfdense` 的 `tests/zz-perfdense.spec.ts` 里 `taikoScenario(false)` 的谱与测法（拷进你的分支改，不并那个分支），改前（`2fe8fa1d5`）与改后同一批、同一负载，读主线程帧均值与掉帧占比，不开 tracing。改后不得更差（写明读数和噪声）。

**不动的**：鼓卷、摇铃（已是 Argon）、导入旧版皮肤的路径（39j）、判定、计分。`layoutCirclePiece` 也被鼓卷头圆用（`TaikoPlayfieldRenderer.ts:2115`）：先查官方鼓卷头在 Argon 下是什么（`ArgonElongatedCirclePiece` 与鼓卷相关文件），鼓卷现在的样子若已对上官方就保持，不要被这次改动带着变；对不上就停下在返回里说明，不在本票改。
- `src/skin/` 不得有二进制资源；贴图是运行期生成（SVG data URI 必须纯 ASCII，或沿用 Pixi 几何烘焙的现有做法）。

**验收**：
- 单测或 e2e 读回：don / kat 贴图中心列的竖直渐变顶底色（对官方两组 RGB，容差按 8 位取整写明）、外环与内环的厚度比例、图标横向 0.8 压缩。先红在现有实现上。
- 视觉三轮：远端截图，don、kat、大 don、大 kat，放大看，和官方结构逐项对，自己用 Read 看 PNG。
- 受影响 spec：`timeout 30 git grep -l "taiko-don\|taiko-kat\|layoutCirclePiece" -- tests src` 列出来全跑。
- impeccable 不适用（不改 .svelte/CSS 时）；改了就跑。

## Comments

- 2026-11-26 leader 关票：并入集成分支 `57f2a9c77`。内置皮肤 taiko 打击音符照官方 Argon（所有者 11-26「按你的来」，leader 推荐照官方）：`ArgonCirclePiece.cs` 黑底 190/255、外环 20/70 accent×0.5、内环 5/70、`RingPiece.cs` 环贴外缘；don (241,0,0)→(167,0,0)、kat (0,161,241)→(0,111,167) 竖直渐变（`ArgonCentreCirclePiece.cs`/`ArgonRimCirclePiece.cs`）；angle-left 图标 20/70、横向 0.8。烘成 taiko-argon-don / taiko-argon-kat 两张共享贴图，不再 tint；钩子读贴图身份（对调 3/3 红）。先红 `4fea9bcec`，变异（渐变反向、外环 14/70）各红。18e、39d 旧期望按新外观对齐（原意保留）。六对成对性能无可测差异（均值 +0.5%，95% CI [−2%, +3%]）。perfdense 与 shots spec 门控 `OW_339_PERF` / `OW_339_SHOTS`。偏离：闪层在烘焙图标之上（官方图标在闪之上），差别只在图标抗锯齿边。滑条用例偶发：基线 d38b762da ×10 80/80、本票头 ×10 80/80，按偶发记。sonnet 审查小改后通过。

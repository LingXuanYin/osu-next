# 39d 本机轮（round 3 续作）独立核实报告

**核实方**：独立核实 agent（与实现方无接触），2026-09-30，仓库 `<remote-workdir>`。
**被核实对象**：`.tmp/39d-fix-r3.md` 的「2026-09-30 本机续作」与「advisor 复核后」两节；
`tests/39d-{osu,taiko,mania}-legacy-texture-sizes.spec.ts`、`tests/39d-default-skin-unaffected.spec.ts`、
`tests/helpers/skin39d.ts`；以及被它们守护的产品代码。
**方法**：读码 + 独立复算。本轮**未**在本机跑任何浏览器 / Playwright（CLAUDE.md 所有者裁定 + ENV-ADDENDUM：
无 GPU、无云端 SSH、本机不启浏览器）。因此"spec 是否真会红/绿"由**源码路径 + 合成算术**判定，不是实测像素。
凡"必须在真 GPU 上跑才知道"的项，在下文标「待云端」。

> **2026-09-30 所有者冻结令**：自本报告起，本机不得再跑任何测试 / 类型检查 / 构建
> （`node --test`、`npm run check`、`npx tsc`、变异、`vite build`）。本报告**其余部分全部是静态结论**。
> 唯一例外是 claim 6 引用的 `npm run check` EXIT=0 / 1991——那次运行在冻结令之前**已经跑完并打印**，
> 这里如实转述其已输出内容，不是冻结令允许的新运行，也没有再发起任何新运行。详见文末「证据性质」。

**总体结论**：`claimsHold = no`。六条 claim 里 1 / 3 / 4 / 6 成立，2 部分成立（(a) 的"修法"错），
5 是一处真实、可见的 parity 偏差且未修。**另有一处实现方未发现的规格致命缺陷**（下面缺陷 A）：
两条新用例在**正确代码上就会变红**。D12 与 39d 尚不可核销。

---

## 缺陷 A（阻塞，本轮新增用例在正确代码上会红）

**两条 osu 滑条头/尾用例把「纯白连击色」当成乘法恒等元，但产品会把纯白归一化成 235。**

- 位置：`tests/39d-osu-legacy-texture-sizes.spec.ts:570`（「sliderstartcircle 存在但 overlay 缺失…」）
  与 `:687`（「都缺失时整体回落…」）。两条都用 `buildOsuSkinOsk(..., [255,255,255])`。
- 事实链（已逐环核对）：
  - `buildOsuSkinOsk` 把连击色写进 `skin.ini` 的 `[Colours] Combo1: 255,255,255`
    （`tests/helpers/skin39d.ts:270-286`）。
  - 皮肤解析出该原始值后，**消费侧无条件归一化**：`ComposedSkin.getComboColour()`
    → `normaliseComboColour(raw, DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT=0.2)`
    （`src/skin/import/ComposedSkin.ts:127-136`）。
  - 用**真实模块**跑（`node` 直接 import `src/skin/import/hspaColour.ts`，非复刻）：
    `[255,255,255] → {r:235,g:235,b:235}`（手算：`1 + (0.6−1)*0.2 = 0.92`，`0.92*255 = 234.6 → 235`）。
    `[255,0,0] → {r:255,g:0,b:0}`（纯红确实是定点，见下 claim 3）。
  - 头部 body 走 `circleStates` / `CircleVisual`，被 `visual.body.tint = rgbToPixiTint(getComboColour())`
    乘上 235/255（`src/modes/osu/OsuPlayfieldRenderer.ts:175-176`；`OsuRuleset.ts:172` 注释确认 head 单独在
    `circleStates` 里）。于是头部 body 实际像素 = 贴图色 × 235/255。
  - 断言用 `isStartColour` = `|p−START_RGB|<10`（`:640-645`，`START_RGB=[220,40,40]`）。
    实际 `[220,40,40] × 235/255 ≈ [203, 37, 37]`，R 通道差 **17 > 10** ⇒ **`startRun` 断言失败**。
- 同类：`:687` 用例头部回落贴图 `HIT_RGB=[30,160,210]`，实际 ≈ `[28,147,194]`，三通道各差 ~2-16 不等，
  至少 G 通道（160→147.5，差 12.5）与 B 通道（210→193.5，差 16.5）超容差 10 ⇒ 同样红。
  尾部当前**不染**（见 claim 5），所以尾部的原色断言今天是过的——但一旦修了 claim 5 的尾部染色，
  尾部断言也会跟着红（见下「连锁」）。
- **本道自相矛盾**：work file 的「附加验证」节把纯红"复算成不变"（那条对），但同一目录的
  `.tmp/39d-fix-r2.md:91-93` 早已明写「纯白连击色也不是恒等映射……实测约压暗到 92%」。
  即本道**上一轮就记过这个事实**，本轮却把纯白当恒等元写进新 spec。
- 影响面：仅这两条新用例（下面 claim 2 逐条列了其余用例为何不受影响）。

---

## 逐条 claim 判定

### claim 1 — 跟随圈判据在 alpha=0.4 下成立、底色灰阶使通道差与 alpha 无关 —— **成立（有一处措辞需修正）**

渲染路径（`src/modes/osu/OsuPlayfieldRenderer.ts`）：

- 跟随圈 alpha = `s.tracking ? 0.9 : 0.4`（`:315`，确认）；本用例全程不发指针事件，`isTrackingAt`
  依赖 `cursor.positionAt(timeMs)`，无输入恒 `null` ⇒ `tracking=false` ⇒ **alpha=0.4**（`:313-315` 与
  `OsuRuleset.ts:1220-1228` 一致）。
- 显示直径 = `2*s.followRadius*transform.scale = 2*radius*2.4*transform.scale`（`:313`，`FOLLOW_AREA=2.4`，
  `OsuRuleset.ts:162/506`）。贴图裁不裁切**不改这个数值**（只改贴图内容）——这点原报告说对了。
- 层序：`acquireSlider()` 里 `this.stage.addChild(ticks, tail, tailOverlay, ball, follow, arrow)`
  （`:351`）⇒ **follow 画在 ball 之上**，与 spec 注释一致（`:471-473`）。

合成算术（这是本条的核心，我独立复算）：

- 采样点 `edgeX = clientX + followDiameter/2 − 3`，落在跟随圈圆环右缘内侧，**不在球体上**
  （球半径 ~0.85·radius·scale « 跟随半径 2.4·radius·scale）。
- 该点正下方：套用规范的连击色 `[200,200,200]` ⇒ 归一化 `191` 灰 ⇒ 滑条主体描边（Graphics.stroke）为灰；
  没有描边处则是舞台底色（`Gameplay.svelte` `main{background:#000}`，或背景兜底渐变
  `radial-gradient(--gray-800 #2a2830, --gray-950 #0e0d10)`，二者都近中性：`#2a2830=(42,40,48)` 仅 B 偏 +8）。
  两种底色都 **R≈G≈B（近似中性）**。
- 边框洋红 `[255,0,255]` 以 alpha 0.4 复合中性地色 `(g,g,g)`：
  `p = 0.4*(255,0,255) + 0.6*(g,g,g) = (102+0.6g, 0.6g, 102+0.6g)`。
  判据 `isBorderColour: p0>p1+40 ∧ p2>p1+40` ⇒ `102 > 40` 恒成立。
- 中心绿 `[0,255,0]`：`p = (0.6g, 102+0.6g, 0.6g)`，`isCenterColour: p1>p0+40 ∧ p1>p2+40`
  ⇒ `102 > 40` 恒成立。
- ⇒ **通道差恒为 102**，只取决于 alpha×255，与中性灰底的具体灰阶 `g` **无关**；阈值 40，裕度约 2.5×。

**措辞修正**：原报告写「底色灰阶 ⇒ 差值恒 102，**与 alpha 无关**」。准确说法是"**与底色的灰阶值无关**"，
差值本身 = `alpha × 255`（=102 是因为恰好 alpha=0.4）。对结论无影响（0.4 在本用例是被 `tracking=false`
钉死的确定值，不是随机的），但报告里的因果写反了一格。另：兜底渐变有 ~8/255 的蓝偏，非严格中立，
仍在 2.5× 裕度内，不影响判定——但"底色严格灰阶"这一条其实**没被独立证据钉死**，建议云端跑出这张图时
顺带核一眼采样点的实际底色通道值。

### claim 2 — 三类错误与替换判据 —— **(a) 观察属实但"修法"错；(b)(c) 属实且修法正确**

- **(a) 头部 body 受连击色染、尾部两 sprite 从不染** —— 属实。`grep -n '\.tint' OsuPlayfieldRenderer.ts`：
  只有 `:176 body`、`:177 approach`、`:218 ball`、`:219 arrow`、`:383 spinner.disc`，**尾部 `visual.tail`/
  `visual.tailOverlay` 无任何赋值**（尾部渲染分支 `:266-297`）。官方尾部用同一 `LegacyMainCirclePiece`
  （`OsuLegacySkinTransformer.cs:185-187`），其 `CircleSprite.Colour = accent`
  （`LegacyMainCirclePiece.cs:146`，accent 由 `:126` 绑到物件 AccentColour）⇒ **官方尾部 body 也染色**。
  ⇒ 观察对。**但本道据此把"纯白=恒等"写进 spec 是错的**（见**缺陷 A**，白→235）。所以这条的"替换判据"
  不成立：正确的替换判据应当是**手算归一化后的期望色**，而不是原色。
- **(b) mania hold `alpha=0.85`** —— 属实。`ManiaPlayfieldRenderer.ts:401`
  `alpha = o.tailJudged ? … : o.isHolding ? 1 : 0.85`；不发输入 ⇒ `isHolding=false` ⇒ 0.85。新用例改用
  「通道领先量 > 100」（最坏 `0.85*255−0.15*255 = 178.5`，裕度足），公式写在 `:440-448`。**正确且非空**。
- **(c) `page.screenshot()` PNG 恒不透明 ⇒ 旧 `p[3]>200` 是空检查** —— 属实。全部 39d spec 均用
  `page.screenshot()`，无 `omitBackground`（grep 确认），PNG 恒 alpha=255。现存 `p[3] > 200` 子句
  （mania `:154/:204/:274/:357` 等）恒真、无害，且这些用例的主判据是绝对色（tap/key）或通道领先（hold），
  不靠 `p[3]` 承载。mania hold 两条已换成通道领先（`p0>p1+100` 等）⇒ **替换判据非空**。

**其余用例为何不受"白→235"影响**（逐条核过，供参考）：命中圈用例 `:104` **正确**地 import
`normaliseComboColour` 计算期望色（`:104` 区块 `expectedBodyRgb`），所以它不受影响——但见文末"残留问题"；
命中圈裁切 `:181` 采样 overlay（不染）；滑条球/箭头 `:262/:347/:772/:833` 球 tint 为白（`AllowSliderBallTint`
默认 false ⇒ `:218` 取 `0xffffff`），白乘白=原色；跟随圈 `:435`、转盘 `:510` 采样不染的 follow/ring；
`AllowSliderBallTint:1` `:899` 用纯红（定点，见 claim 3）；taiko 全部用固定字面 tint（`DON_TINT`/`0xffb84d`/
`0xffe066`，非连击色）；mania 全部 tint = `divisorTint(拍除数)`，夹具取整拍 ⇒ 除数 1 ⇒ `0xffffff` 白。

### claim 3 — `AllowSliderBallTint:1` 正路径：正确代码可分辨、忽略开关的变异变红 —— **成立**

- 键链路真实：`skin.ini [General] AllowSliderBallTint` → `legacySkinDecoder.readBool`（`:172`）→
  `LegacySkinLayer` 映射键 `'AllowSliderBallTint'`（`:32`）→ `getConfig`（`:247`）→ 渲染器
  `currentSkin.getConfig<boolean>('AllowSliderBallTint') ?? false`（`OsuPlayfieldRenderer.ts:217`）。
  `buildOsuSkinOsk` 的 `extraGeneral` 确实写进 `[General]` 段（`skin39d.ts:270-286`）。
- 期望色成立：**真实模块**复算 `[255,0,0] → {255,0,0}`（HSPA 目标亮度重建对纯红恰好回同色，我
  import `hspaColour.ts` 实测确认）。白贴图 × tint = tint ⇒ 球 = 纯红，`isRedDominant`（`p0>p1+80 ∧ p0>p2+80`）
  裕度极大。
- 变异（忽略开关、恒走白色分支）⇒ 球为白 ⇒ `isRedDominant` 全假 ⇒ `run=null` ⇒ **红**。
  ⇒ 正/负两态可分。**成立**。（负路径 `:772/:833` 测的是默认不吃连击色，与本条互补。）

### claim 4 — taiko swell / rollbody 新夹具撑得过 `Infinity` / 旋转 / alpha=0.45 —— **成立（一处行号小偏）**

- `src/modes/taiko/skinTextureBridge.ts:17-19`：`case 'taiko-rollbody': case 'taiko-swell': return Infinity`
  —— 确认在 `:17-19`（`maxDisplaySizeFor`）。是 `Infinity`，不裁。
- swell 图标旋转：`TaikoPlayfieldRenderer.ts:636` `visual.icon.rotation = (trackTimeMs/250)%(2π)` —— 确认；
  夹具用 `buildConcentricRingsPng`（同心环，旋转不变），采样沿水平半径成立。`icon.tint=0xffe066` 固定
  （`:702`）、`container.alpha=1`（未判定，`:639-640`）。
- drumroll body `alpha=0.45`：实为 `TaikoPlayfieldRenderer.ts:609`
  `visual.body.alpha = obj.containerJudged ? … : 0.45 + 0.55*ratio`，`ratio=0` ⇒ **0.45**（确认）。
  **行号偏差**：实现方写 `:608`，实际 `:609`（`body.tint=0xffb84d` 在 `:680`，spec 注释写 `:679`，
  同样偏 1）。不影响判据。
- 判据可分辨（复算）：rollbody 深轨 `0x14141c`，边框 `(255,0,255)×(255,184,77)/255=(255,0,77)`，
  0.45 复合 ⇒ `R−G≈114.8 > 40`、内芯 `(0,184,0)` ⇒ `G−R≈82.8 > 40`；**裁到 160 时 45px 边框被整块丢弃**
  ⇒ 左缘变内芯 ⇒ 红。swell 外环 0.45·iconDiameter 落在贴图半径 112.5 ∈ [80,125] 环带内（250 图）；
  裁到 160 ⇒ 该处落到半径 72 < 80 内芯 ⇒ 红。⇒ 两条判据**非空、变异必红**。

### claim 5 — 产品偏差：滑条尾不随连击色、头随 —— **真实、玩家可见、在本票元素范围内；建议就地修**

- 事实：头部 body 染色（`:176`），尾部 body/overlay 不染（`:266-297` 无 `.tint`）。官方尾部
  `LegacyMainCirclePiece("sliderendcircle", false)` 的 **`CircleSprite`（body）** 被 `accentColour` 染色
  （`LegacyMainCirclePiece.cs:126` 绑、`:146` 应用）；**`OverlaySprite` 不染**（全程无 `.Colour` 赋值，
  只有 `CircleSprite.Colour`）。⇒ 官方：**body 染、overlay 不染**。本仓头部已是"body 染 overlay 不染"，
  尾部则"都不染" ⇒ **尾部 body 与官方不对称**。
- 玩家可见性：用连击色对比强的谱面时，同一滑条的头圈与尾圈不同色（头在变、尾恒为皮肤原色）。
- 是否本票范围：**是**。票面「要建什么 1」点名「滑条**头尾**与球」，r3 第 5 条正是新增尾部渲染；这处
  不对称是 39d 头/尾拆分实现**直接产生**的，`OsuRuleset.ts:172` 的 head-in-circleStates 结构也是本票
  建立/依赖的。⇒ 修在 39d 内比另开票干净。
- **最小正确修法**（1 行，body-only，与官方和与本仓头部完全对称）：
  在 `updateSliderVisual` 的尾部分支（`OsuPlayfieldRenderer.ts:271-296`，在 `visual.tail.texture` 赋值处）
  加 `visual.tail.tint = rgbToPixiTint(currentSkin.getComboColour(s.comboIndex))`；**不要**给
  `visual.tailOverlay` 加 tint（官方 overlay 不染，本仓 head 的 `visual.overlay` 也不染）。
- 是否需要新票：**不需要另开**——D31 已在 `.scratch/DEBTS.md:72` 登记（现状「未开票」）。把它在本票内
  修掉并核销，或若 39d 已进入关票流程，则把 D31 作为一张小票与 D12 分开收口。**但无论哪种**：见下「连锁」。

### claim 6 — `npm run check` EXIT=0 / 1991，本轮未改 `src/` —— **成立**

- 本机实跑 `set -o pipefail; npm run check`：**EXIT=0**，`node --test` 报 `ℹ tests 1991 / pass 1991 / fail 0`。
  与实现方一致。（`npm run check` = style-blocks + `svelte-check` + `tsc -p tsconfig.node.json` +
  `npm run test:unit` = `node --test "src/**/*.test.mts"`；**不覆盖 `tests/`**，CLAUDE.md 明文。）
- 「本轮未改 `src/`」——**成立**。证据：7 个产品源文件 `git hash-object` 与
  `origin/wip/2026-09-28-paused-lanes` 对应 blob **逐字节相同**
  （`OsuPlayfieldRenderer.ts`/`skinTextureBridge.ts`×3/`TaikoPlayfieldRenderer.ts`/
  `ManiaPlayfieldRenderer.ts`/`legacyNames.ts`）；`src/skin/legacyTextureSize.ts` 在工作树里是
  **未跟踪（`??`）**、`git diff` 因此把它显示成 deleted，但其内容与 wip 上那份 `diff` **IDENTICAL**。
  全部 39d 产品文件 mtime 落在 `09:27:24-25`（一次 checkout 批），spec/helper 落在 `11:49-12:06` ⇒
  本机续作只动了 `tests/`。（注意：`find src -newermt "2026-09-30 00:00"` 有 271 个文件，那是整棵树的
  checkout 时间戳，不是本轮编辑——用 hash 比对才是硬证据，已用之。）

---

## 「待云端」清单可执行性审计

9 条新增用例条目**都**具备「spec 路径 + 用例名 + 变异（file:line → 替换）+ 判据（含容差/算式）」，
可照单执行。逐条核对 file:line 准确性：

| # | 变异 file:line | 核对结果 |
| --- | --- | --- |
| 1/2 | `src/modes/osu/skinTextureBridge.ts:32-44` 函数体 → `return 256` | ✅ 该函数 `maxDisplaySizeFor` 就在 `:32-44`（switch 含 384/Infinity 分支，替换成 `return 256` 会同时击中跟随圈+转盘+滑条球） |
| 3 | `OsuPlayfieldRenderer.ts:444` → `priorityHeadTexture = null` | ✅ `:444` 确认 |
| 4 | `OsuPlayfieldRenderer.ts:448` → body 贴错纹理 / `Texture.EMPTY` | ✅ `:448` 确认；但此条判据自述"可能假绿…若假绿改用 Texture.EMPTY"，属**软判据**，建议云端直接改用 `Texture.EMPTY` 版本 |
| 5 | `legacyNames.ts:36` → 交换顺序 | ✅ `:36` = `sliderball: ['sliderb0','sliderb']` |
| 6 | `legacyNames.ts:36` → `['sliderb0']` | ✅ |
| 7 | `legacyNames.ts:71` → 删帧号候选 | ✅ `:71` = `'taiko-big-overlay': ['taikobigcircleoverlay-0','taikobigcircleoverlay']` |
| 8 | `ManiaPlayfieldRenderer.ts:378` 与 `:389` → `if (true)` | ✅ `:378`/`:389` 确认 |
| 9 | `legacyNames.ts:98` 与 `:100` | ✅ `:98`/`:100` 确认 |

**清单问题**：
1. 第 1 条判据文字写「命中 `BORDER_RGB`，容差 12/通道」，但该用例实际断言用的是**通道领先**
   （`isBorderColour`/`isCenterColour`）。判据描述与断言不一致（断言本身是对的）——照描述核对会误判。
2. 本道「本轮未做」节说 taiko-swell/rollbody「仍是零 e2e」，与「增量改动」节新增的用例 3/4
   （rollbody `:565`、swell `:623`）**互相矛盾**。以后者为准（已落地），但工作文件内部不一致需更正。
3. 未给"未打补丁基线应红"的可执行做法之外的**证据留存**要求（日志/时间戳路径），与关票条件
   第 13 条的"≥4 道 × ≥3 轮、保留日志"衔接不足。

---

## 残留问题（非阻塞，供 leader 裁）

1. **红线的字面违反**：r3 第 6 条裁定「期望色手算、**不许 import 产品函数**」。但
   `tests/39d-osu-legacy-texture-sizes.spec.ts:104` 那条命中圈用例仍 `import { normaliseComboColour }
   from '../src/skin/import/hspaColour.ts'`（`:33`）与 `DEFAULT_COMBO_COLOUR_NORMALISATION_AMOUNT`
   （`:34`）来算 `expectedBodyRgb`。文件头（`:12`）自辩"该模块与本票被测尺寸无关，39b 有先例"——
   从"期望值不得读被测代码"的**精神**看可接受（被测的是渲染器尺寸，不是归一化），但与裁定的**字面**
   （"不许 import 产品函数"）冲突。请 leader 明确二者取舍；若要严格遵守字面，该条也需改成手算。
2. **行号**：spec/工作文件里 drumroll `alpha` 写 `:608`（实为 `:609`）、`body.tint` 写 `:679`（实为 `:680`）。
   不阻塞。
3. **claim 1 的底色中性证据**：0.4 alpha 的通道差结论依赖底色近似中性；舞台兜底渐变有 ~8/255 蓝偏
   （裕度内），但该点实际底色占比未实测。云端出图时建议顺带记录采样点三通道值。

---

## 必须修复项（编号）

1. **[阻塞] 修缺陷 A**：`tests/39d-osu-legacy-texture-sizes.spec.ts:570` 与 `:687` 的头部（及修 claim 5 后的
   尾部）期望色。纯白连击色归一化后为 **235**（手算 `1+(0.6−1)*0.2=0.92 → 234.6→235`），
   期望像素 = `round(贴图通道 × 235/255)`：头 body `[220,40,40] → [203,37,37]`；
   `:687` 头 body `[30,160,210] → [28,147,194]`。**不 import** `normaliseComboColour`（守 r3 红线第 6 条），
   把 235 的推导写进注释。或者，若 leader 认定 `:104` 的 import 合法（残留问题 1），则改由手算与之一致。
2. **[阻塞] claim 5 + 缺陷 A 必须一起改**：给 `visual.tail`（body）加连击色 tint（不加给 `tailOverlay`），
   同步把 `:570`/`:687` 的尾部期望色也改成归一化后值（尾 body `[220,150,0] → [203,138,0]`；overlay 不染、
   维持原色）。二者耦合：单独修任一个都会让这两条用例红。D31 随此核销（或按 leader 决定另开小票，
   但**不得**两头都不做）。
3. **[待云端·必做] 在真 GPU 上跑** `tests/39d-{osu,taiko,mania}-legacy-texture-sizes.spec.ts` +
   `39d-default-skin-unaffected.spec.ts`（至少一轮无变异 + 逐条变异），确认：(a) 修复 1/2 后全绿；
   (b) 第 1/2 条跟随圈/转盘判据的**实际底色三通道值**记录在案（证 claim 1 的中性前提）；
   (c) 变异后**整份精确红**、且只红对应用例。留日志与时间戳。
4. **[非阻塞] 更正工作文件**：删/改「本轮未做」里"taiko-swell/rollbody 零 e2e"的表述（已由用例 3/4 覆盖）；
   统一行号 `:609`/`:680`；把「待云端」第 1/4 条判据文字改成与 spec 实际断言（通道领先 / `Texture.EMPTY`）一致。
5. **[供裁] 残留问题 1**：请 leader 对「`tests/39d-*` 一律不得 import 产品函数算期望色」给一句明确裁定，
   并据此决定 `:104` 是否也要改。
6. **[流程] 关票证据**：r3「≥4 道 × ≥3 轮零红、保留每次日志与时间」在本机**无法满足**（无浏览器）；
   本轮全部 spec 均为**未执行**文本。同前轮：D12 与 39d 在云端按修复 1–3 跑完并留证之前不可核销。

---

## 证据性质（静态 / 冻结前已跑 / 因无执行而放弃）

所有者 2026-09-30 冻结令后，本机不再跑任何测试/类型检查/构建。本报告的结论按来源分三类：

**（一）纯静态结论**（源码阅读、手算或按读算、对 `pinned-b11b274d` 的引用核对、spec/API 一致性、行号核对、
`git hash-object` 字节比对）。**本报告的绝大多数判定属此类**：

- claim 1（跟随圈 0.4 alpha 合成算术、102 通道差、层序、tracking 恒 false）；
- claim 2（三处渲染路径事实：尾 sprite 无 `.tint`、mania hold alpha=0.85、screenshot 恒不透明）；
- claim 3（`AllowSliderBallTint` 键链路、变异方向）；
- claim 4（`Infinity` 上限、旋转、`alpha=0.45`、判据可分辨性）；
- claim 5（尾部染色不对称、官方 body-only 结论、最小修法）；
- claim 6 的「本轮未改 `src/`」一半（hash 比对 + mtime）；
- 缺陷 A 的**事实链**（白→235 的归一化路径、tint 消费点、容差比较）。

**（二）冻结令之前已经跑完并打印的运行**（如实转述其已输出内容，未在冻结令后重跑任何一项）：

- `set -o pipefail; npm run check` → **EXIT=0**，`ℹ tests 1991 / pass 1991 / fail 0`（claim 6 后半）。
- 一次性 `node` 脚本 import 真实 `src/skin/import/hspaColour.ts` 复算连击色归一化：
  `[255,255,255]→{235,235,235}`、`[255,0,0]→{255,0,0}`（缺陷 A 与 claim 3 的数值）。
  该脚本是本机纯 node、非测试/类型检查/构建命令；已删除，未新建。这两项均**不是**冻结令授权的新运行。

**（三）因无执行能力而放弃、未做成结论的项**（不得当作已完成）：

- **任何 Playwright 实测的通过/失败**：4 份 39d spec（30 条用例）一次都没跑过。本文对"正确代码上会红/绿"
  的判断是**静态推导**（源码路径 + 算术），不是实测；缺陷 A 尤其**预测** `:570`/`:687` 两条会红，
  需要云端首跑证伪或证实。
- **变异「整份精确红」**：claim 2/3/4 与「待云端」9 条的变异效果全部是**推演**，未执行（`.tmp/39d-verify-mut/`
  刻意留空，未做任何变异运行）。
- **视觉验证 round-E**：无 PNG、无抢眼核对。本报告不对任何截图下结论。
- **≥4 道 × ≥3 轮零红**：无法核验，标记为未满足。
- **缺陷 A 的实际红/绿**：静态预测失败；云端若反而绿，则说明头部走了非染色路径（与 `OsuRuleset.ts:172` 及
  spec 自注矛盾），需回头查——两种结果都请如实记。

（本次核实未产生本机日志/截图目录；未触碰产品代码或他人的 spec。报告之外只删除了自己建立在 `/tmp` 的
3 个一次性 `.mjs`/`.mts` 脚本，`.tmp/39d-verify-mut/` 保留为空目录。）

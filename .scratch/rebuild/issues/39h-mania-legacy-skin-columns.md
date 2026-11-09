# 39h：mania 旧版皮肤逐列配置（追加票）

**Status:** done

**阻塞于**：**39c、39d 均已关**，无未关的阻塞票。
**性质**：功能补漏（皮肤语义的消费层）。**起因**：45 号对账（2026-10-14）查出 spec 故事 135、136 从未开票，故事 137 部分交付。

## 现象

- **解码器收进去了，渲染器不消费**：`src/skin/ini/legacyManiaSkinDecoder.ts:235-239` 把 `Colour*` 一族的键收进 `customColours`（注释解释了为什么 mania 全走具名颜色表、不命中 `Combo` 前缀判定），但 `ManiaPlayfieldRenderer.ts` 完全不读它。
- **逐列贴图被显式跳过**：`legacyManiaSkinDecoder.ts:243` 的 `NoteImage*` / `KeyImage*` 分支只把值存进 `imageLookups`，渲染器侧只用 `mania-note-special`（`src/modes/mania/ManiaPlayfieldRenderer.ts:180` 一带的纹理清单），没有逐列。
- **版式只接了一部分**（故事 137）：`ManiaPlayfieldRenderer.ts:69-115` 只消费 `ColumnWidth` 与 `HitPosition`；**列间距、计分/连击位置**等未接。39b:28 与 39c 只落了版式（`tests/39c-mania-skin.spec.ts:97`、`:189`）。
- 故事 135 强调 mania 的列强调色**官方本就不走连击色接口**（mania 不实现 `IHasComboInformation`），走的是皮肤专属的列背景颜色查询——所以不能拿现有的连击色路径凑。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Skinning/LegacyManiaSkinConfiguration.cs`：`[Mania]` 块能声明哪些项、各自的默认值与域（`ColourN` / `ColourLightN`、`NoteImageN` / `KeyImageN`、`ColumnWidth` / `ColumnSpacing` / `HitPosition` / `ScorePosition` / `ComboPosition` / `LightPosition` 一族）。逐项抄。
   - `osu.Game.Rulesets.Mania/Skinning/Legacy/` 下各文件（`git ls-files | grep -i "Mania/Skinning/Legacy"` 定位）：`ManiaLegacySkinTransformer.cs`、`LegacyColumnBackground.cs`、`LegacyHitTarget.cs` 等，看每个配置项在哪被读、怎么落到绘制。
   - **奇数键的中间特殊列**（故事 136 原文点名）：哪种键数会走特殊的中间列处理、贴图名怎么选。**逐行核实，不要从列数推**。
   - `Keys:` 分段的匹配语义：故事 137 写「按官方语义精确列数匹配、无就近回退——5K 谱面遇到只写了 4K/7K 的皮肤，两段都不生效，退回出厂默认」。**核实这条并写进规则表**。
2. **实现**：`ManiaPlayfieldRenderer.ts` 消费这些项。
   - 列色：按列索引向皮肤源查询（故事 135 要求的那个查询接口）。
   - 逐列贴图：每列音符/按键各自的纹理，含奇数键的中间列。
   - 版式余项：列间距、计分/连击位置。
3. **不重做解码器**：`legacyManiaSkinDecoder.ts` 已经把值收进去了；本票只做消费。若发现解码漏了某个键，在票面写明再补。

## 验收条件

1. 规则表逐条带出处，含 `Keys:` 匹配语义与奇数键中间列的规则。
2. 自造 `.osk` 夹具：4K 逐列不同色 + 逐列不同贴图；7K 含中间特殊列；5K 遇 4K/7K 段的回落。
3. 🔴 **端到端从真实入口**（设置页导入自造 `.osk` → 选歌 → 游玩 mania）：
   - 四列的列背景色等于皮肤声明的 `Colour1`–`Colour4`（读实际色值）；拔线必须红。
   - 每列的音符贴图不同（读纹理或像素）；拔线必须红。
   - 奇数键的中间列用了特殊贴图；拔线必须红。
   - 列间距与计分/连击位置等于皮肤声明值；拔线必须红。
   - 5K 谱面 + 只写 4K/7K 的皮肤 → 两段都不生效、退回出厂默认；拔线必须红。
4. 回归：`tests/39c-mania-skin.spec.ts`、`tests/39d-mania-legacy-texture-sizes.spec.ts`、`tests/39b-imported-skin-gameplay.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：逐列配色、逐列贴图、奇数键中间列、回落对照。

## 红线 / 约束

- port 块：**42460**。
- **素材边界**：配置项名与数值可抄；皮肤贴图来自用户导入，不进仓库。
- `ManiaPlayfieldRenderer.ts` 与 20b / 39c / 39d 可能重叠，开工前确认。

## 派发（2026-10-28，leader）

- 第一阶段派出，不开浏览器：工作树 `.claude/worktrees/39h`（分支 `lane/39h`），起点是带这份 brief 的集成分支提交 `8eae408`，[brief](../lane-reports-2026-10-01/39h-evidence/seg1-brief.md)。第二阶段开浏览器：跑新 spec、端到端拔线、视觉循环、回归。
- 档位 haiku max：所有者 2026-10-19 要求派出去的活先用最便宜的档，审查不过再升档。
- 与 21b-1 b2 段、05f 第一阶段同时进行，文件不重叠。同改 `ManiaPlayfieldRenderer.ts` 的 20h、20b 排在本票入库之后。

**范围裁定**：

1. 做：列色、逐列贴图（含奇数键的中间列）、列间距。
2. 不做计分与连击位置：
   - `ComboPosition` 摆的是旧版皮肤的连击数，官方把它做成主 HUD 组件（`osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:98-130`，`:109` 读 `ComboPosition`）。本仓的连击数是全模式共用的 DOM HUD（`src/screens/Gameplay.svelte:2064`）。登记 D305 → 39i。
   - `ScorePosition` 摆的是判定字（`LegacyManiaJudgementPiece.cs:53-65`），本仓 mania 还没有判定字。新开 [20h](20h-mania-judgement-display.md)，登记 D306。
3. 导入皮肤的贴图名映射写死了第一列（`src/skin/import/legacyNames.ts:97-106`：`mania-note-normal` 只映射到 `mania-note1`，`mania-key` 只映射到 `mania-key1`，等等）。逐列贴图从这里改起：`legacyNames.ts` 的 mania 那几行与 `src/modes/mania/skinTextureBridge.ts` 划进本票。
4. `Keys:` 的精确键数匹配已经有了（`src/modes/mania/maniaSkinConfig.ts` 的 `resolveManiaSkinConfig`，39b、39c 做的）。本票复用它，规则表里照官方核一遍，端到端照「验收条件」3 的最后一条测。
5. 不改 `src/modes/shared/visibilityHook.ts`（18g 在改）。端到端读像素，照 `tests/39c-mania-skin.spec.ts`；要结构化读数时，照 `CatchPlayfieldRenderer.ts` 的 `__owCatchTrails`，在 `ManiaPlayfieldRenderer.ts` 里挂一个 mania 专用的只读钩子。

## 第一阶段审查（2026-10-28，leader）

实现方报告：[seg1-report.md](../lane-reports-2026-10-01/39h-evidence/seg1-report.md)，证据 [seg1/](../lane-reports-2026-10-01/39h-evidence/seg1/)。代码提交在 `lane/39h`（`19f961a`）。检查链退出 0（单测 4182 全过），mania 与皮肤的 34 个单测文件 279 条全过，单测层拔线 m1–m4 各红在预测处，新 spec 只过类型检查。

规则表接受：逐列贴图的回落链、列类型 1/2/S、中间特殊列、列距的左右半距、透明度平方，leader 抽核了 `LegacyManiaColumnElement.cs`、`StageDefinition.cs:32`、`LegacySkin.cs:263-275`，与报告一致。下面的裁定进修复轮 1，不开浏览器，[brief](../lane-reports-2026-10-01/39h-evidence/fix1-brief.md)。

- **R1 去掉 `mania-key1` 的门**（报告「只靠推断」两条）：实现方的 `legacyColumnsActive()` 在导入皮肤缺 `mania-key1` 时整块退回内置。官方不是这样，leader 回源核过：
  - 用户皮肤是旧版皮肤时，皮肤源依次是用户皮肤、classic 默认皮肤、Triangles（`osu.Game/Skinning/SkinManager.cs:329-345`），每一个都包一层 ruleset 的转换器（`osu.Game/Skinning/RulesetSkinProvidingContainer.cs:79-111`）。
  - classic 默认皮肤自带 `mania-key1`、`mania-key2`、`mania-keyS` 与按下态，还有 `mania-note1/2/S` 与 `H`、`L` 变体（[目录列表](../lane-reports-2026-10-01/39h-evidence/seg1-leader-osu-resources-legacy-mania.md)，osu-resources 默认分支，未钉版本）。
  - 所以用户皮肤缺 `mania-key1` 时，旧版组件由 classic 那一层的转换器给出（`ManiaLegacySkinTransformer.cs:142-143` 的门对它成立）。组件内部查配置与贴图时照样先问用户皮肤：列色、列距、逐列贴图都照常生效，用户缺的文件回落到 classic 的同名文件。
  - 本仓的内置图就是 classic 回落的替身（版权边界）。⇒ 只要导入了 `.osk`（`resolveManiaSkinConfig` 不为 `null`，键位数没有 `[Mania]` 段时也会给出官方的缺省配置），就走旧版的逐列路径。
- **R2 列线并进本票**：官方的列背景是一个组件 `LegacyStageBackground.ColumnBackground`（`osu.Game.Rulesets.Mania/Skinning/Legacy/LegacyStageBackground.cs:81-153`）：整列高的底色，加上左右两条列线。
  - 列线宽取 `ColumnLineWidth`，左线 `[i]`，右线 `[i + 1]`（`LegacySkin.cs:277-283`）。解码时不乘 1.6（`LegacyManiaSkinDecoder.cs:77-78`），缺省全填 2；画的时候横向再乘 0.74（`:121`、`:134`）。
  - 线色取 `ColourColumnLine`，缺省白（`LegacySkin.cs:171-172`、`LegacyStageBackground.cs:103`），透明度同样平方。
  - 左线：宽大于 0 就画（`:100`）。右线：宽大于 0 且皮肤 `Version` ≥ 2.4 才画，最后一列总画（`:101`）。右线贴在列的右缘外侧；最后一列左移 0.16（`:130`）。
  - 两条线在 `HitTargetInsetContainer` 里，只画到判定线为止（`HitTargetInsetContainer.cs`：向下滚动时底部内边距 = `HitPosition`）。底色不在里面，铺满整列高。
  - 理由：R1 之后，每个导入的皮肤都会画出缺省的不透明黑色列背景。官方的旧版舞台是黑底加白色列线，只画底色的话，各列会连成一整块黑板。
- **R3 守住渲染器的「稳态每帧零新分配」**：文件头注释写着这条，它是 20 号票的验收条件。第一阶段的代码每帧都有新分配：
  - `planFor` 每次调用拼一个模板字符串当键；
  - `columnTextureOf` 每次返回一个新对象；
  - `renderColumnBackgrounds` 每列每帧拼一个签名字符串、建一个读数对象。

  改成按下标取数组缓存，只在变化时重建。文件头注释补上列背景层的 `Graphics`：自烘几何，随层一起销毁。
- **R4 列光不在本票**（报告未决：`ColourLight{N}`）：`ColourLight{N}` 唯一的消费方是按键时的列光（`LegacyColumnBackground.cs:30-104`）。本仓没有列光这个元素，左右舞台边（`LegacyStageBackground.cs:33-50`）也没有。新开 [39k](39k-mania-legacy-stage-pieces.md)，登记 D311。故事 135 的 `ColourLight-N` 那一半随 39k 交付。
- **R5 谱面自带的 mania 贴图**：
  - 第一阶段删掉了 `legacyNames.ts` 的 mania 映射，没导入 `.osk` 时，谱面自带的 `mania-note1` 不再显示。改之前它被当成全列的音符，本来也不对。
  - 官方的做法：用户皮肤不是旧版、谱面带旧版资源时，谱面皮肤后面插一层 classic 回落（`osu.Game/Skinning/BeatmapSkinProvidingContainer.cs:51-65`）。谱面不答 mania 配置（`maniaSkinConfig.ts` 头注释），所以用的是 classic 的缺省配置。
  - 登记 D312 → 39k。
- **R6 内置替身不分列类型**：缺文件时，三种列类型都回落到同一张内置图，接受。官方的 classic 回落三种列类型各有一张，本仓内置只有一套音符、长条、按键。

**第二阶段的预期变化**（R1 之后，照官方）：
- 导入了 `.osk` 的 mania 局，列背景是缺省的不透明黑，列之间有白色列线。
- 只放了 `mania-note1` 的皮肤，第 1、2 列（类型 2）的音符回落到内置图。
- 39b、39c、39d 的 spec 里，凡是因为这两条变红的断言：
  - 只补夹具，不改测量与判据：补上对应列类型的文件，例如 `mania-note2.png`，尺寸、颜色与 `mania-note1` 相同；或者把列背景、列线的颜色算进背景。
  - 每处写明对应哪条官方出处。
  - 其余的红，停下来报给 leader。

## 修复轮 1 审查（2026-10-28，leader）

实现方报告：[fix1-report.md](../lane-reports-2026-10-01/39h-evidence/fix1-report.md)（原样落盘），证据 [fix1/](../lane-reports-2026-10-01/39h-evidence/fix1/)。代码提交在 `lane/39h`（`e547b51`）。实现方没找到 brief（派发时没给绝对路径，它照派发消息做的），leader 对照 [fix1-brief.md](../lane-reports-2026-10-01/39h-evidence/fix1-brief.md) 逐条核过，要做的都做了。

**leader 复核**
- 读 diff：门只剩 `this.currentSkinConfig !== null`；列线画在每列自己的 `Graphics` 里，底色之后；挑选结果按 `[全局列][元素序号]` 数组缓存；列背景的签名是 `Float64Array` 逐个比；读数记录预建、原地改；`paintColumnTexture` 直接写进 Sprite。
- 检查链：最后一次改源码 08:16:33Z，检查链 08:17Z 跑在最终树上，六步退出 0，单测 4190 全过；`ManiaPlayfieldRenderer.skinColumns.test.mts` 单独跑 20/20。单测层拔线 m1–m9 各红在预测处（`fix1/mutants-summary.tsv`）。
- 回源核右列线的位置与遮挡（`pinned-b11b274d`）：
  - 右线容器 `Anchor = TopRight`、原点缺省左上（`LegacyStageBackground.cs:128-139`，`:131`），所以贴在列的右缘外侧、向右伸出，与实现一致。
  - `ColumnFlow` 每列一个不裁剪的 `Container`，按列序画（`osu.Game.Rulesets.Mania/UI/ColumnFlow.cs:53-61`）；列背景那一份还把整体裁剪关掉（`LegacyStageBackground.cs:55-59`，`:58` `Masking = false`）。
  - ⇒ 不是最后一列的右线落在下一列的范围里，被下一列的底色盖住；只有列距的空隙里、下一列底色半透明时、以及最后一列（伸出舞台右缘）看得见。本仓每列一个 `Graphics`、按列序加进同一层，遮挡关系相同。

**裁定**
1. R1–R3 接受。
2. 文件头的「稳态每帧零新分配」：20 号票这条讲的是可视对象（`acquire*` 才 `new` Pixi 对象）。逐音符的 `stageBoxFor`、`toCanvas` 返回小对象是 39h 之前就有的写法，实现方在头注释里写明了范围，接受，不另登记。
3. 没有 `skin.ini` 时 `Version` 的缺省（报告「未决」）：官方是 2.7（导入时写成 `Version: latest`），本仓一律 1.0，所有按 `Version` 分支的行为都受影响，不只本票的右线。登记 **D313 → 39g**。本票 spec 的皮肤都带 `skin.ini`，不受影响。
4. spec 里「Version 2.5 与不写 Version」那条只读钩子。按上面的遮挡关系，第二阶段改读像素：皮肤声明列距（空隙宽于 2 × 0.74 × gameScale），Version 2.5 时每个空隙的左端有白线，不写 Version 时空隙里是舞台底色；最后一列的右线两份皮肤都在。钩子断言留作辅助。

**第二阶段**（开浏览器，排在浏览器通道第 17 项）：开工前 leader 把集成分支并进 `lane/39h`。brief 照下面写：
- spec 在本机跑通，×3 稳定；上面第 4 条改成读像素。
- 每条用例在副本里做端到端拔线，必须红。音符读像素那条的拔线照修复轮 1 brief：把给音符 Sprite 赋纹理的那一行改回内置图。
- 视觉循环 ≥ 3 轮：4K 列色与列线、7K 中间列、带列距与 Version 2.5 的皮肤；对照官方的结构（黑底白线、线止于判定线、最后一列右线伸出舞台）。
- 回归：`39b-imported-skin-gameplay`、`39c-mania-skin`、`39d-mania-legacy-texture-sizes`、`39d-default-skin-unaffected`、`36c-gameplay-framebuffer`、`gameplay-four-modes`、`22d-mania-rate-hit-windows`、`22h4-mania-cover`、`22h4-mania-exclusion`、`22h4-silver-rank`、`16c-gameplay-start-time`、`43p-songselect-leaderboard-look`，一个 spec 一份 JSON；检查链退出 0。

第二阶段 [brief](../lane-reports-2026-10-01/39h-evidence/seg2-brief.md) 已写好（2026-10-28，leader），派发时给绝对路径。

## 第二阶段审查（2026-10-30，leader；修复轮 1 已派）

实现方交回时 `lane/39h` 未提交，只改了两份 spec（`39h-mania-legacy-skin-columns`、`39c-mania-skin`），没有改产品代码。证据在工作树的 `.tmp/39h/evidence/seg2/`，修复轮做完一起入库。

**leader 复核**
- 读 JSON：
  - 整份 spec `--repeat-each 3` 为 30 条 expected、0 unexpected、0 flaky（`spec-x3-final.json`）；
  - 39c 补夹具后 ×3 共 6 条全过；
  - 回归 12 份逐份过，只有 39c 第一次 1 红。
- 检查链日志：单测 5170 全过。
- 拔线 e1–e10 各红，红的消息与用例对得上。e9（旧版门恒真）只由钩子断言报红，见裁定 3。
- 亲眼看了第 3 轮截图：
  - 4K：四列底色、四种音符色、按键色各在自己的列，白线止于判定线，最后一列右线在；
  - 7K：中间列是 noteS 黄与 keyS 蓝；
  - Version 2.5：每个空隙左端有白线，类型 2 列缺 `mania-key2`，回落成内置的半透明灰（R6）；
  - 没导入皮肤：无底色、无列线，音符与按键是内置图。

**裁定**
1. **39c 夹具补 `mania-key2`，接受**：与「第二阶段的预期变化」第二条同一类。只补对应列类型的文件，探针与判据不动；夹具注释写了官方出处（`LegacyManiaColumnElement.cs:28-40`、`LegacyKeyArea.cs:38-42`）。
2. **按键位置不在本票，登记 D394 → 39k**：
   - 实现方说官方的按键在判定线上方，因为在 `HitTargetInsetContainer` 里。这一条读错了。
   - 官方：按键区是 `Column` 的整列高子元素（`Column.cs:98`），不在 `HitTargetInsetContainer` 里；向下滚动时，图的底边贴在列底、向上画（`LegacyKeyArea.cs:53`、`:86-87`）。
   - 本仓：`ManiaPlayfieldRenderer.ts` 的 `ensureKeyStrips` 把锚点设在顶边，`renderKeyStrips` 放在判定线上，向下画。
   - 两者只在图高正好等于判定线到列底的距离时一致。这是 39h 之前的写法（6af6f4e5，2026-09-09）；39d 修复轮 3 只定了宽度。
3. **「没导入皮肤」那条要有像素判据**，修复轮 1：
   - spec 头注释说判据以像素为准，这条只有钩子判据，e9 也只由钩子报红。
   - 要加两条像素判据：列边界没有白色列线；列中心与舞台外背景一致。
   - e9 要由像素断言报红；这条用例 ×3、整份 ×1、检查链退出 0。
4. 舞台上的灰色横线：实现方推断是小节线，没核过。不影响本票的判据，不追。

修复轮 1 交给同一个实现方，浏览器通道仍归 39h。

## 修复轮 1（第二阶段）审查与关票（2026-10-30，leader）

**修复轮 1**：「没导入皮肤」那条加了两条像素判据：
- 列边界 ±2 px 内没有白色列线；
- 列中心与舞台外同一行的背景，逐通道最大差不超过 4。容差由同一张图实测：干净时最大差 3，相邻像素噪声 1；有黑底色时差 10。

两条判据攒在一起，最后用一条硬断言报出，钩子断言留作辅助。

**leader 复核**（读 JSON 与 spec，没有重跑浏览器）
- 拔线 e9（旧版门恒真）在副本里红，消息是两条像素判据：白线首处 `(429, 379) = 191,191,191`，底色差 10（`fix1/mut-e9.json`）。
- 改完之后，这条用例 ×3 为 3/3，整份 ×1 为 10/10，检查链单测 5170 全过（`fix1/`）。
- 背景容差的余量偏窄：干净时最大差 3，容差 4。以后这一条要是时红时绿，先看白线判据：e9 只靠它也会红。

**并入**：`lane/39h` = `685069e4`，合并提交 `edad7dd2`。合并态检查链退出 0，单测 5398/5398，日志在 [merge-2026-10-30/check-a26ac588.txt](../lane-reports-2026-10-01/merge-2026-10-30/check-a26ac588.txt)。证据入库在 [39h-evidence/seg2/](../lane-reports-2026-10-01/39h-evidence/seg2/)（含 `fix1/`、视觉循环 `vl/`、回归 `reg/`）。

**验收逐条**
1. 规则表：✅，见「第一阶段审查」。
2. 自造夹具：✅ 4K 逐列不同色、逐列不同贴图，7K 带中间特殊列，5K 遇 4K、7K 段时回落。
3. 端到端：✅ 直接验证（实现方跑，leader 读 JSON）。列色、逐列音符、中间列、列距、5K 回落都读像素，拔线 e1–e10 各红。计分与连击位置不在本票（D305 → 39i、D306 → 20h，见「派发」）。
4. 回归：✅ 39b、39c、39d 等 12 份逐份过。39c 补了 `mania-key2` 夹具，见「第二阶段审查」裁定 1。检查链退出 0。
5. 视觉循环：✅ 三轮，1280×720 与 1920×1080。leader 亲眼看了第 3 轮的 4K、7K、Version 2.5、没导入皮肤四张图。

**核销**：D140。故事 135 的 `ColourLight` 那一半归 D311 → 39k；故事 137 的计分与连击位置归 D305 → 39i、D306 → 20h。

**登记**：D394 → 39k（按键图竖向锚点）。

**阻塞解除**：21e 1b-B2（mania 的物件掉落）、20b B 段（还等 32d）、20h 段 3、39k、20j 段 B 的 39h 一项。

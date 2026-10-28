# 39h：mania 旧版皮肤逐列配置（追加票）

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

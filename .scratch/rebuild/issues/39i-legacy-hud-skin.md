# 39i：旧版皮肤替换 HUD 组件与位图布局（追加票）

**Status:** done

**阻塞于**：**07b**（产品 HUD 先要组件化、对齐 Argon 布局，才谈得上被皮肤整体替换）、**39e**（数字图集是 HUD 位图的一部分，同属皮肤读取层）。
**性质**：功能补漏（皮肤语义的消费层）。**起因**：45 号对账（2026-10-14）查出 spec 故事 297 从未开票，故事 298、524 部分交付。Q2 裁定做到 (c)。

## 现象

- **HUD 位图皮肤没有读取路径**（故事 297）：`src/` 里没有任何读 `scorebar-*` / `score-*` 位图的 HUD 路径。产品 HUD 现在是朴素 DOM（`src/screens/Gameplay.svelte:1524-1535`：血条、分数、准确率、连击、「已判/总数」文字进度、`KeyCounter`）。
- **按键计数器本身做了，皮肤覆盖没有**（故事 298）：`src/settings/KeyCounter.svelte` 存在（32b 的产物），但外观不能被导入的皮肤覆盖。故事 298 明说「皮肤可覆盖来自与 F-SKIN-016 同一套机制」——即与 297 同一套。
- **皮肤整体覆盖只落了一部分**（故事 524）：纹理/音效/连击色/mania 版式已做；数字图集 39e、旧版转盘 39f 开放中；**版面与 HUD 组件整体替换**（`skin.json` 一类）无票。
- 版式替换需要一个「按名字摆放组件」的机制，官方是 `SkinLayoutInfo` + `SkinnableTargetContainer`。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Skinning/SkinLayoutInfo.cs`、`SkinnableTargetContainer.cs`：皮肤怎么声明组件的摆放（坐标、锚点、尺寸、层级），`SkinnableTarget` 的枚举有哪些目标。
   - `osu.Game/Skinning/Legacy/LegacyHealthDisplay.cs`、`LegacyScoreCounter.cs`、`LegacyAccuracyCounter.cs`、`LegacyComboCounter.cs`：每个 HUD 组件怎么读自己的位图、位图的切片方式（例如血条的条带切片）、数值到像素的映射。
   - `Skin.GetDrawableComponent()` 一族的**回落链**：Argon 与 Legacy 各自提供了什么、找不到皮肤素材时怎么回到内置默认。逐个组件核实。
   - 故事 524 的「未配置的部分逐元素回落到内置默认外观」是这条链的核心要求。
2. **实现**：
   - HUD 组件化：产品 HUD 的每个组件成为一个可被替换的单元（这是 **07b** 的产物，本票消费）。
   - 皮肤提供的位图替换到位；没有素材时回落。
   - 按键计数器的外观覆盖（与 297 同一套机制）。
3. **范围**：故事 524 的整体版式替换。**已核实：官方没有 `skin.json` 这个概念**（leader 2026-10-14 亲读 `pinned-b11b274d`）。真实机制是**每个可换肤容器一个同名 JSON 文件**，文件名来自 `GlobalSkinnableContainers` 的值：`MainHUDComponents.json`、`SongSelect.json`、`Playfield.json`（`osu.Game/Skinning/Skin.cs:130` 的 `$"{skinnableTarget}.json"`），逐个读入并解析成 `SkinLayoutInfo`（`Skin.cs:133,232`；枚举的三个值见 `GlobalSkinnableContainers.cs:11-24`）。皮肤编辑器写回时也只改这三个文件。
   ⇒ 本票做 `SkinLayoutInfo` 那一层（三个容器各自的布局 JSON + 未配置即逐元素回落），**不做**任何叫 `skin.json` 的东西。

## 验收条件

1. 规则表逐条带出处，含每个组件的位图切片与回落规则。
2. 自造 `.osk` 夹具：血条 / 分数 / 准确度 / 连击 / 按键计数器各一份位图。
3. 🔴 **端到端从真实入口**（设置页导入自造 `.osk` → 选歌 → 游玩）：
   - 五类 HUD 组件各自换成皮肤位图（读实际渲染的纹理或像素，不是只读配置）；五处各自拔线必须红。
   - 只提供血条的极简皮肤：其余组件回落内置默认、整体不报错、无空白（故事 284 的同类要求）；拔线必须红。
4. 回归：`tests/39b-imported-skin-gameplay.spec.ts`、`tests/39c-*.spec.ts`、`tests/32b-settings-reach-game.spec.ts`、`tests/gameplay-*.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**，亲眼看 PNG：默认 HUD、全套皮肤 HUD、极简皮肤的半回落 HUD。

## 红线 / 约束

- port 块：**42470**。
- **素材边界**：位图来自用户导入的 `.osk`，不进仓库；组件的位置/尺寸**常量**若在 `.cs` 里字面出现则可抄，指向 `ppy.osu.Game.Resources` 的贴图名永不可抄。
- `src/screens/Gameplay.svelte` 与 16b / 37b / 40 / 05c /**07b** 串行。

## 范围追加（2026-10-28，leader，DEBTS D305）

- mania 旧版皮肤的连击数：官方是主 HUD 组件 `LegacyManiaComboCounter`（`osu.Game.Rulesets.Mania/Skinning/Legacy/ManiaLegacySkinTransformer.cs:98-130`），Y 取 `[Mania]` 段的 `ComboPosition`（`:109`）。本仓解码了它（`src/skin/ini/legacyManiaSkinDecoder.ts` 的 `comboPosition`），没人读。本票做旧版皮肤替换 HUD 组件时一并做。
- 来源：39h 划范围时划出（39h 票面「派发」裁定 2）。

## 范围追加（2026-10-29，leader，DEBTS D336）

- taiko 的主 HUD 旧版分支：官方 taiko 旧版皮肤（有 `taikohitcircle` 或 `taiko-bar-left`，`osu.Game.Rulesets.Taiko/Skinning/Legacy/TaikoLegacySkinTransformer.cs:20`）把主 HUD 换成旧版连击数 `LegacyDefaultComboCounter`，并改排行榜与观众名单的位置和缩放（`:37-94`）。
- 来源：39j 第一阶段的组件覆盖表（`rebuild/issues/39j-taiko-legacy-playfield-skin.md`「第一阶段审查」第 6 条）。

## 范围追加（2026-10-30，leader，DEBTS D376）

- HUD 上的分数、准确率、连击换成皮肤的位图数字：
  - 官方经 `LegacyScoreCounter`、`LegacyAccuracyCounter`、`LegacyDefaultComboCounter`，三者连同位置、缩放一起替换内置 HUD；
  - Scale：分数 0.96（`LegacyScoreCounter.cs:23`）、准确率 0.6 × 0.96（`LegacyAccuracyCounter.cs:20`）、连击 1.28（`LegacyDefaultComboCounter.cs:57`）。
- 尺寸照官方的 Scale，在本仓 HUD 已经用的 1024×768 参考画布里换算（`src/screens/Gameplay.svelte:2512`）。
- 分数照官方补零、不加千分位：Standardised 6 位、Classic 8 位（`GameplayScoreCounter.cs:30-45`）。
- 有旧版皮肤时，全局 HUD 的连击数在 catch、mania 下显不显示，照官方读。
- 字形排版与贴图的取法用 39e 段 1 建的字体层，不另写。
- 来源：39e 第一阶段审查的范围订正（`rebuild/issues/39e-skin-number-fonts.md`「第一阶段审查」）。

## Comments

- 2026-11-11 leader 关票：并入集成分支 `b72fd2e3`。impl/39i <pruned>；leader 在合并树上 npm run check 8595/8595。实现方：39i spec 12/12（--gpu，从设置导入自造 .osk → 选歌 → 游玩，读渲染像素）；拔线即红：基线副本（<pruned> 只叠本票 spec 与夹具，软断言）12 条全红、完整皮肤用例五件各有断言红；视觉五轮（leader 抽看 r5-A-default、r5-B-full：旧版整套布局无重叠，默认 HUD 数字随打中滚动）；impeccable 19 个 svelte []。leader 审查退回一次补三处：旧版默认 HUD 整套替换（LegacySongProgress、误差条 −90°、排行榜按规则集变换器换位）、SongSelect.json / Playfield.json 的消费者 SkinLayoutLayer、五件拔线红证据。顺带修 07b 计数器每帧重启滚动停在 0（改 ）。已知偏离 D1–D17 在 39i-evidence/rules-table.md（SpectatorList 无联机不做、只有血条的皮肤里圆形进度与 Argon 准确率盒留白约 2 px 相叠等）。证据 .scratch/rebuild/lane-reports-2026-10-01/39i-evidence/。

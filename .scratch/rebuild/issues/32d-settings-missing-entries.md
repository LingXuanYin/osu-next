# 32d：设置页补条目：帧率上限 / 声像 / 首次断连 / 连击色归一化（追加票）

**阻塞于**：**32c**（同改 `src/screens/SettingsScreen.svelte`，必须串行；32c 明说不重排分区、只改容器/导航/搜索，条目补齐放在它之后）。
**性质**：功能补漏（设置页）。**起因**：45 号对账（2026-10-14）查出 spec 故事 367、368 部分交付、523 部分交付、314（帧率部分）部分交付。

## 现象

三条设置**只有 schema 键没有设置页入口**，或连键都没有：

| 故事 | 现状 |
| --- | --- |
| 314（帧率上限） | `schema.ts` 里**没有**渲染帧率上限的键，也没有界面。三条音量总线已经即时生效（`src/audio/audioSettingsBridge.ts:67`）。 |
| 367（声像强度） | 声像本身已做（`src/audio/SamplePlayer.ts:697`、`src/audio/sampleResolution.ts:138`）；`hitSoundPositionalLevel` 只有 schema 键（`src/settings/schema.ts:63`，默认 0.2），设置页无入口，玩家调不了也关不了。 |
| 368（首次断连） | 断连音已做（`src/audio/sampleResolution.ts:161`）；「首次断连可关」只有 schema 键 `alwaysPlayFirstComboBreak`（`src/settings/schema.ts:57`，默认 true），设置页无入口。 |
| 523（连击色归一化） | 三个谱面素材开关已做（`src/settings/SettingsScreen.svelte:301`）；连击色饱和度归一化只有默认常量 0.2（`src/skin/import/ComposedSkin.ts:46`），设置页无入口。 |

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/Settings/Sections/Graphics/RendererSettings.cs`：帧率上限的**选项集**（无限制 / 2x / 4x / 8x？还是具体数值？逐行核实）、默认值、它在设置页图形分区里的位置。
   - `osu.Game/Overlays/Settings/Sections/Gameplay/AudioSettings.cs`：声像强度、首次断连两项的控件形态（滑块？开关？）、范围、默认值、所在小节。
   - `osu.Game/Overlays/Settings/Sections/Gameplay/BeatmapSettings.cs` 与 `osu.Game/Overlays/Settings/Sections/SkinSection.cs`：连击色饱和度归一化这一项在官方叫什么、是滑块还是开关、默认值。
   - `osu.Game/Rulesets/Mania/ManiaSettingsSubsection.cs` 与 `Configuration/ManiaRulesetConfigManager.cs:24-25`：mania 的滚动速度/方向（这两项归 **20b**，本票只在设置页给它们一个位置——**开工时与 20b 协调谁加 UI**）。
2. **实现**：
   - 帧率上限：**先确认游玩渲染循环里有可控的帧点**（`src/render/PixiApp.ts` 当前 ticker 停掉、调用方显式 `render`）。若结构上做不到，票面写明并只做「限制 tick 频率」的近似，如实登记偏离。
   - 四个设置项各自的控件；改完即刻生效（故事 314 要求「不重开页面」）。
   - `hitSoundPositionalLevel` / `alwaysPlayFirstComboBreak` / 连击色归一化：把值接到各自的消费方（现在消费方读的是默认常量，不是设置值——**这是本票真正的缺陷：键存在但没人读**，开工时逐个 `grep` 确认）。
3. **位置照官方**：每项进官方对应的分区，不自创新分区。

## 验收条件

1. 规则表逐条带出处，含每项的控件类型、范围与默认值。
2. 🔴 **端到端从真实入口**（设置页 → 对应分区）：
   - 把帧率上限改到每一档，读实际渲染帧率被限制（读真实帧间隔，对照该档的期望；**注意本机 `--gpu` 下 rAF 只有约 32 fps**，判据要按 `CLAUDE.md`「本机 GPU 与视觉验证循环」的告诫设计，不要假设 16.7ms）；
   - 把声像强度改到 0 与 1，读实际声像被改变、为 0 时音频居中（读 `PannerNode` / `StereoPannerNode` 的真实参数）；拔线必须红；
   - 关掉「首次断连」，读少于 20 连击的首次断连**不**播音；拔线必须红；
   - 调连击色归一化，读连击色的实际饱和度随之变化；拔线必须红。
3. 即时生效：每一项改完**不刷新页面**就生效。
4. 回归：`tests/32b-settings-reach-game.spec.ts`、`tests/gameplay-hitsounds.spec.ts`、`tests/38c-jukebox-next-plays.spec.ts`；`npm run check` 退出 0。
5. 视觉循环 **≥3 轮**：四个新控件在设置页里的位置与比例。

## 红线 / 约束

- port 块：**42550**。
- `src/settings/SettingsScreen.svelte` 与 `src/settings/schema.ts` 排在 32c 之后串行；与 37b（故事 444 的开关）、20b、43q 可能重叠，开工前确认。
- 背景 dim/blur 的设置项归 **37b**，本票不重复（故事 441/442）。

## 范围追加（2026-10-18，leader 审 22h 第一阶段时，DEBTS D209）

- **首个物件增强可见**（官方 `OsuSetting.IncreaseFirstObjectVisibility`，默认 true，`osu.Game/Configuration/OsuConfigManager.cs:162`）：没有设置项。
- 官方用它决定 osu! 与 taiko 在 HD 下第一个物件的表现（`osu.Game/Rulesets/Mods/ModWithVisibilityAdjustment.cs:76-85`）。
- 22h 按默认值 true 实现（22h 票面「裁定（审第一阶段报告后）」第 3 条）。本票补设置键与设置页入口，分区照官方。

## 范围追加（2026-10-28，leader，DEBTS D304）

- 改键照官方做成子面板：输入分区放一个「配置」按钮，点开改键子面板；子面板开着时侧栏收起、主内容左移。出处见 D304。
- 32c 第一阶段把设置做成了贴左的抽屉，改键还是主面板里的一个常驻分区（32c 的裁定是「不重排分区，偏离登记到 DEBTS」）。本票补条目、定条目位置时一并做。
- 子面板的进出动效照官方 `SettingsOverlay.cs:107-132` 与 `SettingsSubPanel`，开工时逐行核。

## 第一阶段派发（2026-10-29，leader）

- 32c 已关票。只读的规则表与设计，haiku max，不开浏览器，[brief](../lane-reports-2026-10-01/32d-evidence/seg1-brief.md)。D 盘紧，这一段不新开工作树，借 leader 工作树只读，笔记写在它的 `.tmp/32d/`（第一阶段审查时入库）。
- 范围：四个条目、D209、D304 改键子面板；帧率上限先查本仓能不能限帧；与 20b、37b 的设置条目边界。

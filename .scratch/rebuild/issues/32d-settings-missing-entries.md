# 32d：设置页补条目：帧率上限 / 声像 / 首次断连 / 连击色归一化（追加票）

**Status:** done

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

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里。笔记与官方源码副本入库在 [`32d-evidence/seg1/`](../lane-reports-2026-10-01/32d-evidence/seg1/)：`notes-01` 帧率，`notes-02` 其余官方规则与改键子面板，`notes-03` 本仓现状，`notes-04` 设计。中途断连一次（ECONNRESET），实现方按进度文件接着做完。

**leader 回源核过**
- 帧率：`osu.Framework/Platform/GameHost.cs:1327-1379`（R 取显示器刷新率，≤ 0 时取 60；VSync 不限绘制，2x、4x、8x 为 2R、4R、8R，Unlimited 不限；最后夹到 1000）、`osu.Framework/Configuration/FrameSync.cs:11-26`（5 档）、`FrameworkConfigManager.cs:42`（默认 Limit2x）、`:62`（TrackedSetting，Ctrl+F7）、`osu.Framework/Game.cs:398-405`（循环切换）；`osu.Game/Overlays/Settings/Sections/Graphics/RendererSettings.cs:52-59`。
- `osu.Game/Overlays/Settings/Sections/Gameplay/AudioSettings.cs:23-40`；`osu.Game/Configuration/OsuConfigManager.cs:141`、`:156`、`:162`、`:218`，tracked 名单 `:254-314`；`osu.Game/Screens/Play/ComboEffects.cs:50-68`；`osu.Game/Rulesets/Objects/Drawables/DrawableHitObject.cs:202-203`、`:228`、`:570-582`；`osu.Game/Overlays/SettingsOverlay.cs:37-47`（分区顺序）、`:95-132`（子面板）；`osu.Game/Overlays/Settings/Sections/Input/BindingSettings.cs:16-28`。
- catch、mania：`osu.Game.Rulesets.Catch/Mods/CatchModHidden.cs:31-32`（增强态就是普通态）、`osu.Game.Rulesets.Mania/Mods/ManiaModWithPlayfieldCover.cs:52-58`（两个方法都是空的）。
- 本仓：`ComposedSkin.setComboColourNormalisationAmount`（`src/skin/import/ComposedSkin.ts:97`）全 `src` 没有调用方；`src/screens/Gameplay.svelte:250` 调 `visibilityConfigFor` 不传 settings；`applyHitSoundSettings` 在 `Gameplay.svelte:1701` 接着。

**票面更正**
1. 帧率上限是 5 档，含 VSync；Unlimited 实际夹到 1000 Hz。
2. 连击色归一化只在 `Gameplay/BeatmapSettings.cs:53-61`，`SkinSection` 里没有。官方把颜色朝 HSPA 的感知亮度 P = 0.6 插值（`DrawableHitObject.cs:577-582`），改的不是饱和度。验收里的读数改成感知亮度。
3. 声像强度、首次断连：键和消费链都在（`src/audio/applyHitSoundSettings.ts`），缺的只是设置页入口。「键存在但没人读」只对连击色归一化与首个物件增强可见成立。
4. 首个物件增强可见：官方所有 `ModWithVisibilityAdjustment` 子类都读它。但 catch 的增强态等于普通态，mania 两个方法都是空的，所以只在 osu、taiko 有可见效果，本仓这两个渲染器已经在读。osu 别的读它的 mod（Depth、Grow、Deflate、SpinIn、Transform、Wiggle、TargetPractice）本仓没做成视觉 mod，没有消费方。
5. 路径：`src/render/PixiApp.ts` 实际是 `src/engine/PixiApp.ts`；mania 的设置在 `osu.Game.Rulesets.Mania/ManiaSettingsSubsection.cs`。各处行号以 `notes-03` 为准。

**裁定**
1. **帧率上限：照官方做设置项，不加限帧门。**
   - **设置项**：5 档按官方顺序，默认 2x，标签与选项译成中文，`tracked` 为 true（`FrameworkConfigManager.cs:62`）。位置见第 2 条。
   - **为什么不加门**：
     - 官方非 VSync 档关掉垂直同步，按 kR（k ≥ 2）或 1000 封顶（`GameHost.cs:1345-1375`），上限高于显示器刷新率才有意义。
     - 浏览器的出帧由 rAF 决定，rAF 跟显示器或合成器的帧源同步。页面关不掉垂直同步，也拿不到显示器刷新率，R 只能从 rAF 间隔估。
     - 按估出的 R 算，上限 ≥ 2R，门永远不起作用。R 取官方兜底的 60，在 144 Hz 以上的显示器上反而把帧率压到 120 以下，比官方和现状都差。
     - 所以门要么不起作用，要么起反作用。`notes-04` 的公式模块与门（`shouldRenderFrame`）不写。
   - **浏览器不封顶的情形**：用 `--disable-frame-rate-limit` 启动浏览器时 rAF 不封顶，官方会按 2R 限帧，我方不限（拿不到 R）。照实写进报告的偏离，不另开票。
   - **说明行**：设置项下面加一行说明，照实说网页里帧率跟随显示器刷新率、这一项不改变帧率。措辞由 2b 用 impeccable 定。
   - **注释**：`Gameplay.svelte:6-7` 那条「限帧留给后续票」改成指向这一条裁定。
   - **验收 2 的帧率那一条改成**：
     - 从真实入口找到这一项：5 档按官方顺序，默认 2x；
     - 改值后刷新页面，读到的是新值；
     - 搜「fps」「帧率」能找到它；
     - 拔线：控件不写键，刷新后读回默认，要红。
   - 官方的 Ctrl+F7 循环切换（`Game.cs:398-405`）登记 **D346** → 38f（全局热键与设置变更提示同在 38f）。
2. **位置：分区与小节照官方重排，登记 D345 → 本票。**
   - 32c 的裁定写了「分区顺序与官方不同之处登记到 DEBTS」，没有登记，本票补上。
   - 本仓现在的六个分区（改键、音量、游玩体验、读数与诊断、皮肤、主菜单）是自拟的。官方顺序是 General、Skin、Input、User Interface、Gameplay、Ruleset、Audio、Graphics、Online、Maintenance、Debug（`SettingsOverlay.cs:37-47`），每个分区下有小节。
   - 已有条目与新条目都放进官方的分区和小节，只建有条目的分区，顺序照官方。每个条目的官方位置由实现方逐条回源（file:line）。官方没有对应项的条目照实报，放进最近的官方分区，写进报告的偏离。
   - 新条目的位置：
     - 声像强度、首次断连 → 游玩 → 音频；
     - 连击色归一化 → 游玩 → 谱面，与谱面皮肤、谱面连击色、谱面打击音同一小节；
     - 首个物件增强可见 → 游玩 → Mods；
     - 帧率上限 → 图形 → 渲染。
   - 现有 spec 里按分区 id 找元素的只有 `tests/32c-settings-drawer.spec.ts` 两处，其余按 `data-testid` 找控件，影响面小。
   - 以后的设置条目照这个结构加：20b 的 mania 三项进「规则集 → osu!mania」（`ManiaSettingsSubsection.cs:34-53`），37b 的背景设置进「游玩 → 背景」（`Gameplay/BackgroundSettings.cs`）。两张票面各加了一行。
3. **门的范围**：第 1 条不做门，不用定。
4. **mania 三项**归 20b，本票不加。
5. **tracked**：新键里只有帧率上限为 true。官方 tracked 名单（`OsuConfigManager.cs:254-314`）里没有声像、首次断连、连击色归一化、首个物件增强可见。
6. **catch、mania 的增强可见**不用补，见更正 4。
7. **子面板的搜索照官方**：
   - 每个 `SettingsPanel` 的固定表头都有搜索框（`SettingsPanel.cs:142`），子面板也有，按动作名与键位文字过滤（`KeyBindingRow.cs:76` 的 `FilterTerms`）；
   - 主面板的搜索找到的是「配置」按钮（`BindingSettings.cs:16` 的 `FilterTerms`）。
8. **即时生效**：设置抽屉在游玩中打不开（32c），所以「改完不刷新页面，下一局生效」就满足故事 314。连击色归一化要订阅这个键，改值就调 `ComposedSkin` 的 setter，不在启动时只读一次。

**分段**（每段交完停下）
- **2a（不开浏览器）**：
  - 三个新键（连击色归一化、首个物件增强可见、帧率上限）；
  - 分区与小节重排（`settingsSearch.ts` 的表与 `SettingsScreen.svelte` 的分区块，控件沿用现有的行写法）；
  - 四个新控件；连击色归一化的订阅；`Gameplay.svelte:250` 传 settings；只读钩子；
  - 子面板的状态、焦点目标与动效常量做成纯模块；
  - 单测；端到端 spec 只写不跑。
- **2b（开浏览器，impeccable）**：子面板的标记、进出动效（`SettingsOverlay.cs:107-132`）、焦点、自带搜索；小节标题；帧率说明行；视觉循环 ≥ 3 轮；跑新 spec 与拔线。
- **2c**：回归（票面三份，加 32c、05b、16b、46a-a11y，以及 `ls tests | grep -i setting` 列出的全部）、检查链、报告。

## 2a 派发（2026-10-29，leader）

- 工作树 `.claude/worktrees/32d`（分支 `lane/32d`），起点是带这份 brief 的集成分支提交（派发消息里写明），[brief](../lane-reports-2026-10-01/32d-evidence/seg2a-brief.md)。档位 haiku max，不开浏览器。
- 开着的分支里 `lane/18b` 也往 `src/settings/schema.ts` 加键（taiko 的两个命中动画开关），`lane/17b`、`lane/21e`、`lane/39j`、`lane/20i`、`lane/18b` 改 `Gameplay.svelte`、`currentSkin.ts` 的别处。本票只动 `Gameplay.svelte:250` 与头注释、皮肤的一处订阅，合并时由 leader 处理。

## 2a 审查（2026-10-29，leader）

代码由 leader 按路径提交在 `lane/32d`（`c3524ae7`，13 个文件）。证据在 `lane/32d` 工作树的 `.tmp/32d/evidence/seg2a/`（`placement.txt` 是每个条目的官方位置）。

**leader 复核**
- 读了接线部分的 diff：`src/skin/currentSkin.ts` 的三处同步（建好时、订阅、换皮肤与恢复收尾），`Gameplay.svelte:252` 传第四个参数。
- 回源抽查 `placement.txt`：`Input/MouseSettings.cs:84-94`、`Audio/VolumeSettings.cs`（主、失焦、音效、音乐）、`Gameplay/HUDSettings.cs:25`、`:38`、`SkinSection.cs`。
- 单独重跑 6 个单测文件全过：settingsSearch 20、store 12、currentSkin 8、visibilityWiring 8、keybindSubPanel 8、noBareStringKeys 1。
- 检查链末轮在 08:55Z，晚于最后一次改源码（08:54Z），退出 0，单测 4417 条。

**裁定**
1. **分区与小节接受**，偏离照实记：
   - 「皮肤」分区不建小节。官方 `SkinSection` 直接放控件，没有小节，2a 自拟的「皮肤包」去掉，导入 `.osk` 直接放在分区下。官方没有导入项，记为偏离。当前皮肤下拉与改名、导出、删除（`SkinSection.cs:66`、`:147`、`:178`、`:219`）归 39l。
   - 「游玩中滚轮不调音量」与 FPS 表是近似项，照 `placement.txt` 记为偏离。
2. **搜「fps」「帧率」**：照票面，能找到帧率上限即可。官方帧率上限的关键词有 fps（`RendererSettings.cs:58`），「Show FPS」的标签也含 FPS（`:65-72`），官方搜 fps 时两项都在。brief 写的「只剩帧率上限一项」是 leader 写错了。E5 断言：帧率上限与 FPS 表可见，其余条目隐藏。
3. **设置变更提示的文字**：2b 往 `src/settings/osd.ts` 的 `DISPLAY_NAMES` 与 `ENUM_VALUE_LABELS` 各加帧率上限一项，文字与设置页下拉一致。`osd.ts` 归 38f，`lane/38f` 改过它，两边都是往同两张表里追加，合并时由 leader 处理；38f 票面加了一行。
4. **`store.ts` 不改**：`src/main.ts:7-20` 定的是「先灌入、再挂载」，模块加载时就建好的单例要在挂载之后再读一次。`currentSkin.ts` 在恢复皮肤的收尾补读，有单测覆盖，接受。
5. **E3 加方向**：设成 0 时与原连击色相同；设成 1 时感知亮度在 0.6 ± 0.01。读数仍用 `__owComboColourAt`，渲染器取色走同一个函数（`OsuPlayfieldRenderer.ts:231`）。
6. **搜索时不匹配的条目怎么消失**：现在用 `hidden` 立即收起。官方是淡出，淡完后不再占位。2b 回源读 `SearchContainer`、`SettingsItem`、`SettingsSubsection` 的淡出时长与缓动，照做。

**2b 要做**（开浏览器，用 impeccable）：
- D304 子面板：「配置」按钮、子面板标记、进出动效（用 2a 的 `keybindSubPanel.ts` 常量）、焦点、子面板自带的搜索；
- 小节标题；帧率说明行（票面裁定 1）；皮肤分区去掉小节；
- `osd.ts` 两项（第 3 条）；E3 加方向（第 5 条）；搜索淡出（第 6 条）；
- 跑 `tests/32d-settings-entries.spec.ts` 与新写的 E6，拔线逐根；
- 视觉循环 ≥ 3 轮，亲眼看 PNG。

2b 排进浏览器队列，排在 28b-2 第二阶段之后。

## 更正（2026-10-29，leader，审 39l 第一阶段时）

- 「2a 审查」把皮肤一节的「导出」划给 39l，这一点作废：spec Q13 裁定「一切导出」不做（`spec.md:1901`）。下拉、改名、删除仍归 39l（39l 票面「第一阶段审查」裁定 2、3、6）。

## 工作树已删、分支保留（2026-10-30，leader）

D: 盘只剩 1.3 GB，闲置的工作树 `.claude/worktrees/32d` 已删。删之前按规程列过链接与 reparse point。删之前把工作树里没入库的证据拷进了 [32d-evidence/seg2a/](../lane-reports-2026-10-01/32d-evidence/seg2a/)。

分支 `lane/32d` 保留在 `c3524ae7`。下一段开工前，leader 用 `git worktree add .claude/worktrees/32d lane/32d` 重建，再把集成分支并进来。

## 2b、2c brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/32d-evidence/seg2b-brief.md) 已写好。2b、2c 是同一位实现方：交完 2b 停下，leader 审过再发消息做 2c。

- **2b**：照「2a 审查」的「2b 要做」，再加三项：
  - E6（改键子面板）；
  - 改键界面搬进子面板时 testid 尽量不变；
  - D346（Ctrl+F7）只在派发消息写明时做（38f 票面「第二阶段 brief 与补充裁定」第 12 条）。
- **2c**：回归。本票有意改动造成的红（改键搬进子面板、分区重排），由实现方逐条写「原值 → 新值 + 理由」改那份 spec。
- 派发前 leader 用 `git worktree add .claude/worktrees/32d lane/32d` 重建工作树，再把集成分支并进来。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `826c51fa`。验收过：声像强度、首次断连、首个物件增强可见、帧率上限、连击色归一化（标准感知亮度公式）、分区与小节照官方重排、改键子面板 D304、43q 交来的选歌背景模糊开关 E7；本票 spec ×2 共 32/32；视觉五轮；impeccable []；npm run check 5989/5989。新增「规则集」分区（ruleset-taiko 放 18b 两行，照官方 TaikoSettingsSubsection）。D346（Ctrl+F7）归 38f。

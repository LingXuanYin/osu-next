# 20 号票 Round 2 的事实底稿

来源：两次扇出对 `$OW_REF_ROOT/osu`（钉在 `b11b274d`，全程只读）的调研 + 对抗核实。
第一次 7 路调研 × 7 路核实（其中 `q5-mania-mods-cost` 一路返回占位数据 `topic:"test"`，被核实者判 REFUTED）；
第二次对该题重跑，1 路调研 × 2 路异镜头核实。**行号按符号名找，不按行号找。**

## A. mania 双舞台：mod 是死的，能力是活的

- `ManiaModDualStages.ApplyToBeatmapConverter` 读 `IsForCurrentRuleset`，为 true（原生 mania 谱面）时
  **直接 return**。源码注释：`Although this can work, for now let's not allow keymods for mania-specific beatmaps`。
  → 本项目不做转谱（Q4）⇒ 库里全是原生谱面 ⇒ **该 mod 恒为空开关**。
- 同一条链上另有一条**与 mod 无关**的路径：`ManiaBeatmapConverter` 构造函数
  `if (IsForCurrentRuleset && TargetColumns > MAX_STAGE_KEYS) { TargetColumns /= 2; Dual = true; }`，
  `MAX_STAGE_KEYS = 10`（`ManiaRuleset.cs`，注释 "The maximum number of supported keys in a single stage."）。
- `LegacyBeatmapDecoder`：mania 的 CircleSize 钳制到 **[1, 18]**（`MAX_MANIA_KEY_COUNT = 18`），非 mania 是 [0, 10]。
  ⇒ **原生 12/14/16/18K 谱面存在且官方就渲染成两组舞台**，双舞台渲染能力与转谱无关。
- 奇数 CS（11/13/15/17）走整数除法截断：CS=11 → 两个 5 键 = 10 列，**静默丢一列**。
  上游注释自认已知缺陷：`If support for odd key counts above 10 (11/13/15/17K) is ever desired, this code needs to go.`
  官方编辑器 `ManiaDifficultySection` 勾选 Dual stages 后单舞台滑条被限到 [6,9]，**UI 只能产出偶数总键数**。
- 承载结构：`ManiaBeatmap.Stages : List<StageDefinition>`；`ManiaPlayfield` 用 `GridContainer` 并排；
  `Stage` 的 `columnStartAction` 以 `ref` 跨 stage 连续递增；`ManiaAction` 枚举定义到 `Key20`；
  `DrawableManiaRuleset.Variant` / `CreatePlayfield` 直接读 `Beatmap.Stages.Count`，**不读任何 mod 状态**。
  （核实者的更正：同文件的 `RequiresPortraitOrientation` 是 `Stages.Count == 1 && mobileLayout.Value == ManiaMobileLayout.Portrait`，
  另受 `mobileLayout` 设置门控——「不读 mod 状态」成立，但「均直接读 `Stages.Count`」的绝对表述不准确。
  该设置属 Q1 已裁定不存在的移动端一组，本项目无此分支。）
  `ManiaFilterCriteria` 用 `2 * MAX_STAGE_KEYS = 20` 而非 18 作搜索上限（注释：20K 只能靠 Dual Stages + 10K 叠加达成）。
- `DualStageVariantGenerator` 把 QWERTY 拆成上排与家排两组供单人双手打两个舞台，**全程无联机概念**。

## B. mania 专属 mod 逐条代价（重跑后的核实版）

| 类 | 行数 | 改什么 | 需要新渲染能力？ |
| --- | --- | --- | --- |
| `ManiaModInvert` | 79 | 谱面数据（按列在空档补 HoldNote，`duration = max(gap/2, gap - beatLength/4)`，并清空 Breaks） | 否 |
| `ManiaModHoldOff` | 65 | 谱面数据（HoldNote→Note）+ 按 `GetMostCommonBeatLength` 的变化反向缩放 `EffectPoint.ScrollSpeed` | 否 |
| `ManiaModNoRelease` | 114 | **改判定代码**（不是改窗口常量）：给尾音符换自定义 `DrawableHoldNoteTail` 子类，`CheckForResult` 里若仍按住且 `timeOffset >= 0` 直发 Perfect，提前松手才退回正常判窗 | 否（只换池化类型） |
| `ManiaModConstantSpeed` | 33 | 只改渲染：把 `IScrollingInfo.Algorithm` 从 `SequentialScrollAlgorithm` 换成 `ConstantScrollAlgorithm` | 否 |
| `ManiaModHidden` | 114 | 渲染 + 每帧读 Combo/IsBreakTime：`coverage = min(400, 160 + combo*0.5) / 768`，break 时归零 | 见下 |
| `ManiaModFadeIn` | 29 | 纯继承 Hidden，只把 `ExpandDirection` 翻成 `AlongScroll` | 见下 |
| `ManiaModCover` | 47 | 同机制的静态变体：`Coverage` 是玩家可调 `[SettingSource]`（0.2–0.8，步进 0.1，默认 0.5），方向也可选 | 见下 |
| `ManiaModWithPlayfieldCover` + `PlayfieldCoveringWrapper` | 60 + 171 | **真正的新渲染能力**：`BufferedContainer` + 手写减法混合（RGB `Zero`/`One`，Alpha `Zero`/`OneMinusSrcAlpha`）把已渲染内容「挖空」而非叠色块；渐变边（相对高度 0.25）柔和过渡；`Interpolation.DampContinuously(tau=25)` 平滑；两种展开方向靠 `Scale=(1,±1)` 翻转共用同一份代码 | **是** |
| `ManiaModFlashlight` | 64（+ 共用基类 `ModFlashlight` 355） | 渲染：横带宽度恒等于 playfield `DrawWidth`，只有高度随 combo 变；`DefaultFlashlightSize = 50`（四模式最小；osu! 125 / catch 203.125 / taiko 200） | **是**：`FragmentShader = "RectangularFlashlight"`，其余三模式是 `"CircularFlashlight"`。**两个 .fs 源码都不在 ppy/osu 源码树里**（属 osu-resources 包），自写是唯一路径 |
| `ManiaModMirror` | 26 | 谱面数据：`h.Column = availableColumns - 1 - h.Column` | 否 |
| `ManiaModRandom` | 31 | 谱面数据：带种子洗牌重映射列（`Seed.Value ??= RNG.Next()` 写回以便复现） | 否 |
| `ManiaKeyMod` / `ManiaModKey1..10` | 44 / 各约 19 | 改 `TargetColumns` | 否 |

接口时机差异：`Invert`/`HoldOff`/`NoRelease` 用 `IApplicableAfterBeatmapConversion`（转换后、后处理前），
`Mirror`/`Random` 用 `IApplicableToBeatmap`（后处理也完成后）。Invert/HoldOff/NoRelease 三者两两互斥；
Hidden/FadeIn/Cover 三者两两互斥，且整族与任意 `ModFlashlight<ManiaHitObject>` 互斥。

## C. 预先落定的连带（属于第二、三批的票，此处只记事实，不代拍板）

- **Q39（mania 键位数 mod 对原生谱面是否生效）**：`ManiaKeyMod.ApplyToBeatmapConverter` 带**同一句**
  `!mbc.IsForCurrentRuleset` 前提，注释理由与 `ManiaModDualStages` 相同。
  ⇒ 在不做转谱的前提下，`1K`–`10K` 十个 mod 对原生 mania 谱面同样恒无效。
  这直接影响已被列为「默认保留」的 F-MODS-015。
- **Q40（taiko 与 mania 的 `"CS"` 撞 acronym）**：两处 `Acronym => "CS"` 属实，但**官方根本没有全局 acronym 查找**。
  `Ruleset.CreateModFromAcronym` 只在 `this.AllMods` 内查，`AllMods` 按 `RulesetInfo.ShortName` 分桶缓存；
  `APIMod.ToMod(Ruleset ruleset)` 强制先拿到 Ruleset 实例；`.osr` 走 `ConvertToLegacyMods` 的位标志、压根不用字符串；
  `ModSelectOverlay.preselectMod` 只在当前 ruleset 的可见集里匹配。
  ⇒ 只要本项目也保持「先定 ruleset、再查 acronym」的两级查找，撞名不成立。

## D. 皮肤优先级链与可替换面（Q2 / Q7）

- 三层叠加：`SkinManager.AllSources`（当前皮肤 → 若是 legacy 则插 `DefaultClassicSkin` → 追加 `TrianglesSkin`）
  → `RulesetSkinProvidingContainer`（逐 source 套 `Ruleset.CreateSkinTransformer`）
  → `BeatmapSkinProvidingContainer`（**谱面皮肤在最高优先级**）。
- 三个开关**默认全部 `true`**：`BeatmapSkins`（管 drawable + texture + configuration）、`BeatmapColours`（管颜色）、
  `BeatmapHitsounds`（管采样）。回退是**逐查询类别**的，不是整套二选一。
- 第四项相关设置：`ComboColourNormalisationAmount` 默认 **0.2**，实现是朝 `HSPAColour{P=0.6}` 插值
  （同色相同饱和度、只换感知亮度），**不是调饱和度**。
- HUD 替换：`GlobalSkinnableContainers` 三目标；用户布局落盘为 `{target}.json` → `SkinLayoutInfo`（`LATEST_VERSION=1`，
  版本 0→1 的迁移是把 combo 计数器从 global 移到各 ruleset 的 HUD 目标）；
  **`Skin.GetDrawableComponent` 对用户未配置的目标返回 `null`**，注释明写
  `It is important to return null if the user has not configured this yet`，于是回落到内置皮肤的硬编码默认布局。
  ⇒ 「皮肤可整体重摆 HUD」与「默认版面由内置皮肤定死」是同一套机制的两端。
- 位图数字前缀/重叠默认值（`LegacySkinExtensions.GetFontPrefix` / `GetFontOverlap`）：
  ScoreEntry = `scoreentry` / 1（不可配置）；Score = `LegacySetting.ScorePrefix` 缺省 `score` / `ScoreOverlap` 缺省 0；
  Combo = `ComboPrefix` 缺省 `score` / `ComboOverlap` 缺省 0；HitCircle 数字 = `default` / −2。
- 谱面自带采样：`LegacyHitSampleInfo.CustomSampleBank` 由 `Suffix`（≥2 取数字）或 `UseBeatmapSamples` 决定；
  `FileHitSampleInfo` 强制 `customSampleBank: 1`（注释：`Force CSS=1 to make sure that the LegacyBeatmapSkin does not fall back to the user skin.`），
  `LookupNames` 把 [原文件名, 去扩展名] 拼在基类三级之前；`LegacyBeatmapSkin.GetSample` 对 `!UseBeatmapSamples` 直接返回 null。
- **已知上游 bug，移植时不要照抄**：`RulesetSkinProvidingContainer.RefreshSources` 用
  `sources.OfType<TrianglesSkin>().LastOrDefault()` 定位插入点（旁边就写着 `// TODO: check`），
  但 osu!/mania/taiko 的 `CreateSkinTransformer` 对 `case TrianglesSkin` 都包了一层 `XxxTrianglesSkinTransformer`，
  类型不再匹配 ⇒ 定位失效、`rulesetResourcesSkin` 被追加到链尾。只有 catch 不包这层、因而生效。
  osu!/mania 的 `Resources/` 目录实测为空（无害），**taiko 的 `Resources/Samples/Gameplay/` 下确有 8 个内置 WAV**，
  所以对 taiko 不是纯历史遗留。

## E. mania `[Mania]` 皮肤节的真实面（Q2 的 (c) 层）

- 解析器 `LegacyManiaSkinDecoder`；配置载体 `LegacyManiaSkinConfiguration`（`ColumnLineWidth=2`、`ColumnWidth=48`）；
  分发表 `LegacyManiaSkinConfigurationLookups` + `LegacySkin.lookupForMania`。
- **`Keys:` 分段是精确列数匹配、无就近回退**：`ManiaConfigurations.TryGetValue(TotalColumns, ...)`，
  找不到就 `new LegacyManiaSkinConfiguration(TotalColumns)`（出厂默认）。皮肤写了 4K 与 7K，5K 谱面两段都不生效。
- **9 个死键**（解析了但渲染侧零消费）：`ColumnStart`、`ColumnRight`、`UpsideDown`、`SeparateScore`、`SplitStages`、
  `StageSeparation`、`ComboBurstStyle`、`SpecialStyle`、`WarningArrow`。
- `NoteBodyStyle` 四个取值实际**只有两种效果**（`Stretch` vs 其余三个 Repeat 变体）；`LegacyBodyPiece` 注释：
  `honestly there's three modes to handle here but they seem really pointless? let's wait to see if anyone actually uses them in skins.`
- `StagePaddingTop` / `StagePaddingBottom` **没有 legacy 键**，只被内置 Argon 的 `ManiaArgonSkinTransformer` 硬编码消费。
- 滚动方向是 `ManiaRulesetSetting.ScrollDirection`（ruleset 设置，默认 Down），**与 `UpsideDown` 皮肤键无关**。
- 回落常量：`Stage.COLUMN_SPACING = 1`、`Column.COLUMN_WIDTH = 80`、`SPECIAL_COLUMN_WIDTH = 70`、
  `DEFAULT_COLUMN_SIZE = 48`。
- catch 的 HyperDash 只有三个**纯色**键（`HyperDash` / `HyperDashFruit` / `HyperDashAfterImage`，写在 `[CatchTheBeat]` 节，
  该节任意键值对都当颜色解析），无形状/贴图键；`DEFAULT_HYPER_DASH_COLOUR = Red`，三层回退。
  **更正一处常见误解**：`fruit-catcher-kiai` 由 `HitObject.Kiai`（谱面 kiai 段）驱动，
  与 `Catcher.HyperDashing` 完全无耦合——它不是「冲刺贴图」。

## F. 归档那 7 个观感元素的官方对应物（Q8）

有官方对应物的 5 项（常量逐字核对通过）：

- **音乐可视化器** `LogoVisualisation` / `MenuLogoVisualisation`：`bars_per_visualiser=200`、`visualiser_rounds=5`、
  `bar_length=600`、`time_between_updates=50`、`decay_per_millisecond=0.0024f`，kiai 时振幅倍数 0.5→1。
  挂在 `OsuLogo` 上，MainMenu 与 SongSelect 共用（`PlaylistsSongSelect` 反而显式 `ShowOsuLogo = false`）。
- **背景 dim / blur**：`DimLevel` 默认 **0.7**、`BlurLevel` 默认 **0**；`PlayerLoader.BACKGROUND_BLUR = 15`；
  `BackgroundScreenBeatmap.USER_BLUR_FACTOR = 25`。dim 的实现是灰阶 `FadeColour`。
- **过渡屏停留**：`PlayerLoader.PlayerPushDelay => 1800 + disclaimers.Count * 500`；`CONTENT_OUT_DURATION = 300`；
  `quick_restart_initial_delay = 500`。（归档 `GameplayTransition.svelte:60` 的 `durationMs = 3300` 与 `1800 + 3×500` 数值相等——归档实值已核对，
  但**是否由官方推导而来无从证实**，只是算术上的相等，不作为归档「对着官方改」的证据。）
- **静息脉动**：`BeatSyncedContainer` 在 `BeatSyncSource.Clock` 未运行时用 `TimingControlPoint.DEFAULT`
  （私有常量 `default_beat_length = 60000.0 / 60.0`，即 60 BPM）继续触发 `OnNewBeat`；类注释明写此行为。
- **kiai 视觉**：`MenuSideFlashes`、`KiaiMenuFountains`、`KiaiGameplayFountains`（受 `OsuSetting.StarFountains` 门控）、
  `KiaiFlash`（`flash_opacity = 0.25f`、`fade_length = 80`、Additive、`EarlyActivationMilliseconds = 80`，
  用在 `CirclePiece` 与 `ArgonMainCirclePiece`）、taiko 的 `LegacyKiaiGlow` 与 `DrawableTaikoMascot`、
  旧皮肤通用的 `LegacyKiaiFlashingDrawable`。

官方**确实没有**的 3 项：

- **playfield 两侧常驻斜切色带**：官方只有 `PlayfieldBorder`（四角线，`corner_length=0.05f`、`corner_thickness=2`）
  与低血量 `FailingLayer`（`gradient_size=0.2f`）。
  但**斜切语言官方有先例**：Argon 的 `ArgonWedgePiece`（`Shear = (0.8f, 0f)`、竖向渐变、`CornerRadius = 10f`），
  在 `ArgonSkin` 里被实例化两次，用作左上角计数器组的背板——位置不同，不是 playfield 氛围层。
- **得分数字 spin / 缩放跳动**：`RollingCounter` 全家（`ScoreCounter`/`DefaultScoreCounter`/`ArgonScoreCounter`/
  `LegacyScoreCounter`）只做数值插值，无 `ScaleTo`/`Rotation`；`LegacyScoreCounter` 的 `Scale = 0.96f` 是静态赋值。
  pop 效果（`ScaleTo` + miss 时 `FlashColour(Red)`）在**连击数** `ArgonComboCounter` 上。
- **背景饱和度滤镜**：全树无 saturation 实现，官方只有灰阶 dim + blur。

另：**官方没有任何「降低动效」总开关**（reduced motion / accessibility 全树 grep 零语义命中）。
官方的动效相关设置是一批**逐项开关**：`MenuParallax`、`MenuVoice`、`ShowStoryboard`、`HitLighting`、
`StarFountains`、`CursorRotation`、`LightenDuringBreaks`、`FadePlayfieldWhenHealthLow`、
`UIHoldActivationDelay`（200ms，0–500）、`ComboColourNormalisationAmount`（0.2），
以及 osu! ruleset 自己的 `SnakingInSliders`/`SnakingOutSliders`/`ShowCursorTrail`/`ShowCursorRipples`/`PlayfieldBorderStyle`。

## G. 官方内置外观（Q8 第二问）

5 套 Protected 内置皮肤，默认选中 `ArgonSkin`；`GetAllUsableSkins()` 固定顺序
Argon → ArgonPro → Triangles → Classic(2013) → Retro(2008) → `<Random Skin>` → 用户皮肤（按名排序）。

- **Argon**：一套完整外观，自己在 `GetDrawableComponent` 里硬编码组装 HUD 清单
  （`ArgonWedgePiece`×2、`ArgonScoreCounter`、`ArgonHealthDisplay`、`BoxElement`、`ArgonAccuracyCounter`、
  `ArgonPerformancePointsCounter`、`BarHitErrorMeter`×2、`ArgonSongProgress`、`ArgonKeyCounterDisplay`；
  ruleset 非空时另加 `DrawableGameplayLeaderboard`、`ArgonComboCounter`、`SpectatorList`）。
- **Argon Pro**：`: ArgonSkin`，不重写 `GetDrawableComponent`，只重写 `GetSample` 追加 `Gameplay/ArgonPro/` 音色。
- **Triangles**：**只提供 HUD 布局**，命中物件回落各 ruleset 的 Default 实现。
- **Classic 2013 / Retro 2008**：`LegacySkin` 子类，加载各自的 legacy 资源命名空间。
  → 对本项目而言这两套就是 osu-resources 二进制包，版权红线内不可带。
- 切换 UI 在 `SkinSection` 的 `FormDropdown<Live<SkinInfo>>`；填充走 realm 变更通知回调（不是 `LoadComplete` 一次性填充）。

## H. Q3 的跨 ruleset 核对（确认不误伤 mania）

- `No Scope` 只有 osu! 与 catch 子类，**taiko / mania 官方就没有**。
- `Autopilot` 只有 osu!；`Alternate` 只有 osu!；`Single Tap` 是 osu! 与 taiko 各自独立实现（无共同基类）；
  `Synesthesia` 只有 osu! 与 catch；`Touch Device` 只有 osu!（`sealed`，`Type => System`）。
- `Muted` / `Cinema` / `Flashlight` / `Hidden` 四模式齐全；`WindUp`/`WindDown` 四模式复用同一具体类；
  `AdaptiveSpeed` 在 osu!/mania/taiko 三家，catch 没有。
- 官方无字面「core 面板」概念；面板可见性由 `ModType.System`（`ValidForSelection`）与 `UserPlayable`
  两条正交规则决定，单机 `AvailableMods` 构建不按 `UserPlayable` 过滤。
- 官方 mania 面板 `GetModsFor` 全表：
  - DifficultyReduction：Easy、NoFail、(HalfTime/Daycore)、**NoRelease**
  - DifficultyIncrease：HardRock、(SuddenDeath/Perfect)、(DoubleTime/Nightcore)、**(FadeIn/Hidden/Cover)**、**Flashlight**、AccuracyChallenge
  - Conversion：Random、**DualStages**、Mirror、DifficultyAdjust、Classic、**Invert**、**ConstantSpeed**、**HoldOff**、(1K…10K)
  - Automation：(Autoplay/Cinema)
  - Fun：(WindUp/WindDown)、Muted、AdaptiveSpeed
  - System：ScoreV2

  ⇒ **Q3 砍掉的 20 条 novelty mod 里没有一条属于 mania**，Q3 与 Q5 不构成不对称。

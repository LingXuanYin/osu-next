# c-ss1 收尾批次段报告

分支 `impl/c-ss1`（基于集成分支 `9fd43737`，已合入集成分支当前提交 `<pruned>`，合并只带进 4 个票面 / 决策文档，没有源码差异）。四张票各一个提交：

| 票 | 提交 |
| --- | --- |
| 49a | `317d6983` |
| 49d | `7bd0ded1` |
| 49e | `9d434952` |
| 49c | `c0c768d4` |

证据目录：`c-ss1/<票号>/`（每票的红 / 绿 / 回归 / impeccable），`c-ss1/check-last20.txt`（`npm run check` 末 20 行），`c-ss1/e2e-green-49c-49e-regression.txt`（49c / 49e 的端到端与相关回归的整份输出）。

门禁：`npm run check` 退出 0（9077 / 9077，合并之后在 `impl/c-ss1` 上重跑）。

## 49a Mods 面板每个模式每一栏按官方 GetModsFor 排

**核实**：票面表对。官方 `GetModsFor` 对照 `OsuRuleset.cs:160-234`、`TaikoRuleset.cs:132-190`、`CatchRuleset.cs:112-169`、`ManiaRuleset.cs:236-307`，只保留本仓有的 mod，逐栏与票面一致。改前后的逐栏对照在 `49a/before-after-columns.txt`：变的只有 taiko Conversion（DA RD SW CS SG → RD DA SW SG CS）、mania Conversion（DA RD MR IN CS HO → RD MR DA IN CS HO）、osu / taiko / mania 的 Fun（AS 与 MU 对调），其余栏逐位不变。

**做法**：新增 `src/mods/panelOrder.ts`（每模式每栏的官方次序表 + `arrangePanelMods`）：面板的跨类型排布不动，每个类型占着的位置按该模式该栏的官方次序重填；表里没有的 mod 排在该栏末尾。`challengeCatalogue.ts` 新增 `panelModsForRuleset(mode)`，`SongSelect.svelte` 的 `availableMods` 与 `toggleModWithGroups` 的 `panelOrder` 都从它来（选中列表的次序随之一致，`withAutoplayMod` 同）。

**红**：`49a/red-unit.txt`（`panelOrder.test.mts` 逐模式逐栏手写期望，4 个模式 × 5 栏 + 并集 + 选中次序三条）。
**后**：`49a/green-unit.txt`；端到端 `tests/49a-mod-panel-column-order.spec.ts` 6 条（四个模式的 DOM 次序、taiko 先点 DA RD SG 底栏为 RD DA SG、mania 点选与取消的次序），`49a/e2e-49a.txt`。
**回归**：49a + 22e + 22m + 22j + 43j + 22f 共 60 条全过（`--no-build` 在 49d 之前的构建上，源码这一段与 49a 无交集）。
**impeccable**：`[]`（`49a/impeccable.txt`）。**截图**：三轮 `49a/{osu,taiko,mania}-mods.png`。

## 49d NC / DC 的 Frequency 钉默认速率、Tempo = 速度 ÷ 默认速率

**核实**：`ModNightcore.cs:41-58`、`ModDaycore.cs:31-48` 如票面：Frequency 取默认速率 1.5 / 0.75，Tempo = SpeedChange ÷ 默认速率。本仓 `trackTempoOf` 之前只认 DT / HT，NC / DC 的速度改了之后整份速率加在 Frequency 上、音高跟着变。票面的单测数值手算无误（1.2 ÷ 1.5 = 0.8，2 ÷ 1.5 = 4/3，0.6 ÷ 0.75 = 0.8）。

**做法**：`trackTempoOf` 增加 NC / DC：`speed_change ÷ 规则表里的默认值`（默认值从 `settingRulesFor` 读，不另抄常数）。`AudioClock` 本来就支持 `rate != tempo` 的时间伸缩音轨，不动。`pitchPreservation.ts` 的规则表、实现说明、状态原因同步（NC / DC 现在进「已做」，WU / WD / AS 仍是退化实现）。

**红**：`49d/red-unit.txt`（`modSettingsConsumers.test.mts` 的 NC / DC 用例 + `AudioClock.test.mts` 的 `rate 1.5 / tempo 0.8` 不变量）。
**后**：`49d/green-unit.txt`；端到端 `tests/23c-pitch-preservation.spec.ts`（正弦夹具测基频：NC 默认、NC 1.2、DC 默认、DC 0.6 四条新增，加 NC 1.2 的判定时钟对齐一条）共 13 条全过，`49d/e2e-23c.txt`。
**注意**：23c 里 NC 1.2 / DC 0.6 的基频期望是默认速率的音高（440 × 1.5 / × 0.75），出声缓冲时长 = 8 s ÷ 0.8，而不是随速度变的 440 × 1.2。

## 49e 选歌页预览音乐跟随速度 mod

**核实**：选歌页预览确实由点唱机（`HTMLAudioElement`）承载，`songSelectPreview.ts` 已不在播放路径上；官方 `SongSelect.cs:132` `ApplyModTrackAdjustments => true`、`MusicController.cs:555-591`、`OsuScreen.cs:200-230` 如票面。

**WU / WD：照官方（协调方裁定，2026-11-14，改动在 `d48fca34` 之后的提交）**：票面写「WU / WD：保持 1.0（`ModTimeRamp.cs:53`，选歌页不运行速率曲线）」，与官方不符。官方 `ModTimeRamp.cs:63-66` 的构造函数里 `rateAdjustHelper.HandleAudioAdjustments(AdjustPitch)`，接着 `FinalRate.BindValueChanged(_ => applyRateAdjustment(double.PositiveInfinity), true)`，注释就写着 "for preview purpose at song select"；`ApplyToTrack` 再 `FinalRate.TriggerChange()`（`:69-73`）。选歌页不跑 `ApplyToBeatmap`，`beginRampTime = finalRateTime = 0`，时刻 +∞ 时 `amount` 夹到 1、`ramp = FinalRate`，`SpeedChange = Math.Round(ramp, 2)`（`:80-98`），所以官方选歌页预览取的是**终止速率**（默认 WU 1.5、WD 0.75，InitialRate 不参与），Adjust pitch 缺省真（`ModWindUp.cs:34`、`ModWindDown.cs:34`）⇒ 变调。`:53` 说的是 `SpeedChange` 的默认值 1，确实，但它在构造时就被 `:66` 这一行改写。`previewTrackAdjustmentOf` 现在对 WU / WD 取 `timeRampRatesOf(...).finalRate`（设置值写入时已按 0.01 精度取整，等于官方的 `Math.Round(·, 2)`），`preservePitch` 仍由「速率 ÷ 时间伸缩 ≈ 1」得出（终止速率恰为 1 时不变调）。红：`49e/red-wuwd-official.txt`（单测新版 WU / WD 用例）；绿：`49e/green-wuwd-official.txt`；端到端 `tests/49e-preview-music-rate.spec.ts` 加一条 WU / WD（WU 1.5x 基频 × 1.5、改 InitialRate 不影响、终止速率 1.8 → 1.8x、WD 0.75x）。（早先版本的报告写的行号 `:56-60` 偏了，正确是 `:63-66`。）

**做法**：
- 点唱机 `src/shell/jukebox.ts`：`setTrackAdjustment({ rate, preservePitch } | null)`，对当前元素立即生效，对之后每个新元素（换曲、上一首、暂停后恢复、循环重播）在建元素时套上；元素接口加 `playbackRate` / `preservesPitch`。
- `src/mods/previewTrackAdjustment.ts`：`previewTrackAdjustmentOf(mode, mods, selected)`，速率 = `clockRateForMods`（游玩侧同一个函数；WU / WD 取终止速率），时间伸缩 = `trackTempoOf`（49d 的结果），`preservePitch` = 速率 ÷ 伸缩 ≈ 1；不另写 mod → 速率对照。
- `SongSelect.svelte`：一个 effect 在 mod / 设置变化时调用，`onDestroy` 清除（离开选歌页回到 1.0x 原调，再进来按当前 mod 重新施加）。官方 mod 是全局的、不看选中哪张谱面，没有选中难度时按 osu! 取。
- NC / DC：`HTMLMediaElement` 只有「`playbackRate` 带不带音高」一个开关，没有 Frequency 与 Tempo 各一路，所以非默认速度的 NC / DC 预览音高跟着速度走（默认速度时与游玩一致）。这是 49d 之后预览与游玩剩下的一处差异，票面 Out of scope 已写「NC / DC 非默认速度下官方 tempo 与 frequency 分开调」，注释里也记了。

**红**：`49e/red-jukebox.txt`（点唱机 4 条）、`49e/red-consumers.txt`（速率函数）。
**后**：`49e/green-unit.txt`；端到端 `tests/49e-preview-music-rate.spec.ts` 4 条（WU / WD 补改之后重跑 4 / 4 过，`49e/e2e-49e-wuwd.txt`；`npm run check` 退出 0、9077 / 9077，`check-last20.txt` 已更新）：DT（默认 1.5x 不变调、勾 Adjust pitch 后基频 × 1.5、速度改 1.2、取消回 1.0）、HT 0.75 / NC 1.5 变调 / AS 初始速率 1.3 → 1.3x、WU / WD 终止速率、带 DT 回主菜单 1.0x 再进选歌页恢复 1.5x 且同一个元素（不重开曲目）。速率三层读数：元素 `playbackRate` / `preservesPitch` 精确值，`currentTime` 相对墙钟 2 s 窗口的推进速率（容差 6%，写明来由），元素输出基频（正弦夹具，± 1%，同 23c）。
**回归**：38c、38g、43s、gameplay-rate-wiring、22i（见下）。

## 49c 应用预设不自动展开定制区；预设列占进出场错峰序号 0

**核实**：官方 `ModPanel.Select()` 才置 `PendingConfiguration = Mod.RequiresConfiguration`（`ModPanel.cs:79-83`），`Deselect()` 清（`:86-90`）；预设 `ModPresetPanel.Select()` 直接改 `selectedMods`（`ModPresetPanel.cs:91-101`），所以应用带 DA 的预设不展开（`ModSelectOverlay.updateCustomisation`，`:380-405`）。进出场：`PopIn`（`:489-506`）、`PopOut`（`:549-573`）遍历 `columnFlow` 的全部列，预设列不是 `ModColumn`，`allFiltered` 恒假，占序号 0；列出现音的 `delay` 同一个变量（`:497-531`）。票面一致。有一个票面没点到的现状：`SongSelect.svelte` 的列出现音早就把预设列当 columnNumber 0，而延迟却按「预设列与第一个类型列都不错开」给 0，音与动画已经有一点点错位；这次一并统一取 `modColumnPlan`。

**做法**：
- (a) `addedModsRequiringConfiguration(previous, next, picked)` 多一个「用户点选过的 mod」集合；`ModCustomisationPanel.svelte` 暴露 `notePickedMod(acronym)`，选歌页在点卡（`toggleModByAcronym`）与 classic 热键组循环时登记；选中集合变化时用掉并清空。预设、清空、换模式等别的来源不登记，所以预设带入的 DA 不展开；点选取消的不残留。选中变化时先收起的现有行为不变。
- (b) `planModColumns` 返回 `Map<'presets' | ModType, ModColumnPlan>`：预设列序号 0（延迟 0、从上方），可见类型列从 1 起（延迟 30n ms、上下交替，被过滤的列不占序号）。`ModPresetColumn.svelte` 的 `.mp-col` 本来就是 −700、400 / 500 ms、无延迟，不动；SongSelect 的列出现音改成按计划（序号、延迟）；进场落定的计时器随之多一档 30 ms。
- 官方预设列不受文本过滤影响（不是 `ModColumn`），计划里预设列恒在。

**红**：`49c/red-motion.txt`、`49c/red-customisation.txt`（单测）；`49c/red-e2e.txt`（改前的构建上：43u COLUMNS-ENTER / EXIT / MID、49c 两条端到端共 5 条红，红因分别是类型列延迟读到 0 而不是 30、退出方向反了、预设带 DA 定制区 `data-expanded` 读到 true）。
**后**：`49c/green-unit.txt`；端到端见 `c-ss1/e2e-green-49c-49e-regression.txt`：`tests/49c-preset-select-parity.spec.ts` 2 条（点预设卡与预设数字键都不展开；点 DA 卡展开、点掉再应用预设不展开）、43u COLUMNS 3 条（预设列从上方 −700u 延迟 0、第一个类型列延迟 30 ms 从下方，进 / 出 / 中段取样）、44b E15（延迟 = 30·k）。
**impeccable**：`ModCustomisationPanel.svelte`、`SongSelect.svelte` `[]`（`49c/impeccable.txt`）；`ModPresetColumn.svelte` 与 `modOverlayMotion.ts` 没改。
**截图**：三轮（1600×900、1280×720、1920×1080），见 `49c/r1-…`、`r2-…`、`r3-…` 的 PNG，都用具备读图能力的模型看过：进场中间帧（暂停全部过渡、拨到 60 / 120 / 150 / 260 ms）里预设列先到位、类型列依次从下 / 上错开进来；预设应用后「定制」头保持收起、选中集合里有 HD 与 DA；点 DA 卡后展开成「Hidden / Difficulty Adjust」两组设置、预设列变暗。三轮之间没有需要改的地方（动效与展开态是行为改动，布局没动）。

## 回归与红

见 `e2e-green-49c-49e-regression.txt`：49c、49e、43u、44b、22j、22f、22i、43s、38c、38g、gameplay-rate-wiring 加我的一次性截图 spec，共 146 条，144 过 2 红：

1. `tests/22i-mod-settings.spec.ts:224`「定制区的下拉：点菜单里的选项」红，**不是本段引起**：同一条在本分支上重复跑 4 次，3 红 1 绿（`22i-dropdown-rerun-branch.txt`）；在集成分支 `<pruned>` 的独立 worktree 里（源码就是基线，`22i-dropdown-rerun-baseline.txt`）同样重复 4 次，同样 3 红 1 绿。症状同 44 段 C 的记录（`44-evidence/segC/post-merge.txt`：Dropdown 点开后很快收回，`aria-expanded` 回到 false；`Dropdown.svelte:303-314` 在 window scroll 捕获 / blur / resize 时收起），原因没查，本机当下的环境偶发，与 `tests/helpers/dropdown.ts` 注释里记的门禁 S19a 同一条。
2. `tests/c-ss1-shots-49c.tmp.spec.ts:20`「49c 进场三个时刻」是我自己的一次性截图脚本：`finish()` 碰到了无限动画（`InvalidStateError`），脚本的问题，不是产品；改成只收尾 CSSTransition 之后重跑通过（两个视口），该脚本不入库，已删。

另：49d 的 23c 13 条全过（`49d/e2e-23c.txt`）；49a 的 60 条全过（`49a` 目录）。`npm run check` 在合并后的分支上退出 0、9077 / 9077（`check-last20.txt`）；本段只加了证据 / 报告文件，之后没有再改源码。

## 范围外发现（给派活方）

1. 49e 票面 WU / WD「保持 1.0」与官方 `ModTimeRamp.cs:63-66` 不符（官方预览取终止速率）：已按协调方裁定改成照官方，见 49e 一节。
2. `tests/22i-mod-settings.spec.ts:224` 在集成分支基线上就是 3 / 4 红（上文），需要有人查 Dropdown 为什么在这条用例里点开即收（`Dropdown.svelte:303-314`），它会一直污染 Mods 浮层相关的门禁。我没有查原因（超出本段）。
3. 49c 之外顺带见到的一个小不一致已一并修掉、不再是遗留：列出现音的延迟此前与列进场动画的延迟错位一档（见 49c 核实）。

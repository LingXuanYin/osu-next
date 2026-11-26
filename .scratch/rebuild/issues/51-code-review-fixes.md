# 51：整条重建的代码审查修复

**Status:** done

**来源**：`/implement-spec` 第 7 步，对集成分支 `8cfbbbb0` 相对 `archive/2026-09-06/restart-baseline`（`bd291d0`）跑的 `/code-review`（2026-11-13，6 个审查方：标准轴 T1–T3 按代码切片，spec 轴 P1–P3 按 spec 区域）。
**发现原文**：[`findings.json`](../lane-reports-2026-10-01/code-review-2026-11-13/findings.json)，每条有 `id`（如 `P1-37`）、对照的原文、`file:line` 与证据。审查范围不含夹具、单测与 e2e 本身。

## leader 裁定（逐条）

判据：在 spec / 票 / CLAUDE.md 范围内且查实的，改；做了没要的，删；结构性的坏味道（判断题、改动面大）本轮不改，转 52 号票分诊。

| 发现 | 裁定 | 段 |
| --- | --- | --- |
| P1-37 | 改：滑条追踪照官方迟滞（未追踪时用 1× 球半径判进入，追踪中用 2.4×；`SliderInputManager.cs:75`、`:139`、`:184-205`） | R1 |
| P1-38 | 改：osu! 实况判定把 `osuComboGroup` / `osuIsUnhitSliderTail` 传进 `JudgementResult`，连击组末端奖励血量生效（`OsuHealthProcessor.cs:28-65`）；`OsuRuleset.ts` 文件头那条「有意的范围缩减」随之删掉 | R1 |
| P1-39 | 改：taiko 小节线改走官方 `BarLineGenerator` 的移植，与 mania 共用一份（现 `src/modes/mania/barLines.ts`） | R1 |
| P1-40 | 改：taiko 同一帧的第二次按下丢弃（`DrawableHit.cs` 的 `lastPressHandleTime`，`DrawableSwell` 同款，位置照官方） | R1 |
| P1-41、T2-20、T2-23 | 改：AR→preempt、CS→scale、`DifficultyRange` 只留 `src/difficulty/difficultyRanges.ts` 一份，其余副本删掉、调用方改 import。`stacking.ts` 的取整与 AR>10 分歧照官方堆叠处实际用的公式核；现有数值夹具不得变，变了先停下写进报告 | R1 |
| P1-42 | 删：taiko Single Tap 的倒放重置分支（官方 `TaikoModSingleTap` 没有） | R1 |
| T2-17、T2-25 | 改：taiko 判定字颜色读 `--judgement-*` 令牌；osu / mania / taiko 共用现有的 `judgementColourVar` 一张表 | R1 |
| T2-18 | 删：catch 的 `FALLBACK_PALETTE`（不可达，且抄了官方蓝） | R1 |
| T2-26 | 改：`osuRandom` 改用 `src/difficulty/osu/vec2f.ts` | R1 |
| T2-27 | 改：银行家舍入的四份手写改用 `src/scoring/mathUtils.ts` 的 `roundHalfToEven` | R1 |
| P3-51 | 改：逐物件文件名打击音照官方 `FileHitSampleInfo`（bank 固定 normal、CSS 固定 1，候选名照它的 `LookupNames`；`ConvertHitObjectParser.cs:686-697`） | R2 |
| P3-52 | 改：皮肤层打击音候选名补上无 bank 的通用名，taiko 在每个候选名前插 `taiko-`（`LegacySkin.cs:608-632`） | R2 |
| P3-54 | 改：故事板触发组解析并保留（触发名、时间窗、分组号、组内命令挂在精灵上，照 `LegacyStoryboardDecoder.cs:206-213`、`StoryboardSprite.cs:17,131-134`），不实现任何运行时语义；以 spec 437 与 45 号票裁定 6 正文为准，36 号票「显式忽略」只对求值成立 | R2 |
| P2-44、P2-45 | 改：mod 面板热键风格与搜索框自动聚焦挪进设置页（`SETTINGS_SCHEMA` 已有的 `modSelectHotkeyStyle` / `modSelectTextSearchStartsActive`，位置照官方 `SongSelectSettings.cs`），mod 面板里的下拉与勾选去掉，`panelSettings.ts` 的独立存储去掉；谱面皮肤 / 颜色 / 打击音三个开关与成绩榜 mod 过滤也收进 `SETTINGS_SCHEMA`（spec 313 单一来源）。旧的独立 IndexedDB 不做迁移 | R2 |
| P2-46 | 改：选歌分组加「来源」「添加日期」（`BeatmapCarouselFilterGrouping.cs:185-186`、`:214-215`） | R2 |
| P2-47 | 改：`pauseGameplay`（默认中键）接到实况游玩的暂停（`HoldForMenuButton.cs`、`PauseOverlay.cs:29`）；`toggleNowPlaying`（默认 F6）接到点唱机弹层的开关（`ToolbarMusicButton.cs:30`） | R2 |
| P2-48 | 删：`exportReplay`、`increaseOffset`、`decreaseOffset`、`smoke`、`resetKeyBindings`（「重置输入设置」）这几个绑定项（spec Out of Scope：导出、谱面级偏移、桌面遗留设置、Smoke） | R2 |
| P2-49、P3-56 | 删：F12 一键截图整条（`src/shell/screenshot.ts`、全局分发、绑定、快门音、相应单测与 e2e 用例，含 `tests/38f-global-actions.spec.ts:405` T16）。所有者裁定 Q34「一键截图与日志导出不做」；38f 裁定 5 越过了所有者裁定，作废 | R2 |
| P2-50 | 不改代码：`[Mania] UpsideDown` 官方也只解码不消费，照官方；leader 记进 spec「裁定措辞与官方实现不符，按官方写」 | — |
| T3-28 | 改：首次运行向导「从文件夹导入」的 `#3399cc`（官方 Blue3）换成令牌 | R2 |
| T3-29 | 改：`SettingsScreen.svelte`、`VolumeOverlay.svelte`、`FileDropOverlay.svelte` 里自选的硬编码色进令牌 | R2 |
| T3-36 | 改一部分：故事板里无产品调用方的分配版插值删掉，命令组 span 两份合一；十个通道名的手写枚举不改（转 52） | R2 |
| T1-4、T3-32 | 改：`src/storyboard/easing.ts` 导出具名的缓动常量（名字照 osu-framework `Easing` 枚举），全仓本地声明的缓动序号常量改用它，`applyEasing` 的参数类型收紧到它 | R3 |
| T1-3、T3-35 | 改一部分：本地重写的 OutQuint / OutQuad / `clamp01` 改用 `officialEasing` / `applyEasing` 与一份共享的 `clamp01`；`SongSelect.svelte` 手写的 OutElastic `linear()` 串改用 `linearEasingCss` 生成。六套补间状态机的合并不做（转 52） | R3 |
| T1-5 | 改：`Gameplay.svelte` 的 `__ow*` 钩子改用 `registerHook`（安装即拿注销函数），去掉 :2881-2913 的手写 delete | R3 |
| T1-6 | 改：`var(--token, 字面色)` 的字面回退全部删掉 | R3 |
| T1-7 | 改：`trackForRow` / `trackFor` 合成一个共享函数，走带缓存的 `loadArchive` | R3 |
| T1-9 | 改：谱面元数据到 `ResultsBeatmapInfo` 的逐字段搬运合成一个函数 | R3 |
| T1-10 | 改：`roundDisplayValue` / `roundTo4` 改用 `roundHalfToEven` | R3 |
| T1-11 | 改：`BinarySearch` 两份合一 | R3 |
| T1-12 | 改：三份可注入时钟合成一个工厂 | R3 |
| T1-13 | 删：`loaderSettingsRules.ts` 里无调用方的版式与时序常量（以 CSS 里生效的值为准） | R3 |
| T1-14 | 删：`logoSlot.ts` 的模块级默认登记与三个包装函数（连同只测它们的单测） | R3 |
| T1-15 | 改：两座喷泉共用粒子出生参数与星形轮廓；`StarFountain` 的过期默认值与注释改掉 | R3 |
| T1-16 | 改：三处过期注释（「无 GPU 开发机」、framework 不在参照树） | R3 |
| P1-43 | 改：osu! Single Tap / Alternate 拦下按键时光标闪红，1000 ms OutQuint（`InputBlockingMod.cs`） | R3 |
| P3-55 | 删：`StarRangeSlider.svelte` 的 `prefers-reduced-motion` 分支（46j） | R3 |
| 门禁 44d E8 | 改：暂停菜单循环音点继续后，偶发在淡出到 0 之前约 2.5 ms 就被停掉（远端 H44 `tests/44d-ui-sounds-play.spec.ts:312` 1/5：停之前末次增益 1.56e-4）。官方是 `VolumeTo(0, 200, OutQuad).Finally(Stop)`，停的时候音量正好是 0。先查清是谁先停的：`src/screens/gameplayMenuLoop.ts` 卸载时的 stop，还是 `stopAtMs` 先于淡出终点；让停之前最后一次音量是 0 | R3 |
| R1 交回 1 | 改：`src/screens/songSelectMods.ts:5-25` 又一份 `DifficultyRange` / 反函数与 preempt 常量，改 import `src/difficulty/difficultyRanges.ts`（P1-41 同一条） | R3 |
| R1 交回 2 | 改：`src/storyboard/parser.ts:78` 第五份手写银行家舍入，改用 `roundHalfToEven`（T2-27 同一条） | R3 |
| R1 交回 3 | 改：`src/beatmap/parser.ts` 红线拍长照官方夹到 [6, 60000]（`TimingControlPoint.cs:65-68` `BeatLengthBindable` 的 MinValue / MaxValue）；NaN 的既有处理不变。数值夹具变了先停下写进报告 | R3 |
| R1 交回 4 | 改：`tests/24b-challenge-mods.spec.ts:486-493` 注释还说 SG 有倒放清锁，P1-42 之后过时 | R3 |
| R2 交回 1 | 改：音量浮层三个标签显示 `[object Object]`：`src/shell/VolumeOverlay.svelte:235` 写的是 `{meter.name}`，同文件 :204 用的是 `t(meter.name)`；端到端断言标签文字 | R3 |
| T1-1、T1-2、T1-8、T2-19、T2-21、T2-22、T2-24、T3-30、T3-31、T3-33、T3-34 | 本轮不改，转 [52](52-code-review-structural-smells.md) | — |

## 分段与文件所有权

- **R1**（游玩数值与四模式）：`src/modes/**`、`src/difficulty/**`、`src/scoring/**`、`src/beatmap/stacking.ts`、`src/mods/taikoSingleTapGate.ts`。
- **R2**（音频、皮肤、故事板、设置、壳层）：`src/audio/**`、`src/beatmap/parser.ts`、`src/skin/**`、`src/storyboard/**`、`src/i18n/**`、`src/settings/**`、`src/mods/panelSettings.ts`、`src/scores/scoreModFilter.ts`、`src/shell/**`、`src/App.svelte`、`src/screens/songSelectFilter.ts`，以及 `SongSelect.svelte` 里 mod 面板那两个控件、`Gameplay.svelte` 里中键暂停的接线。
- R1 与 R2 并行；**R3**（选歌、游玩屏等界面与全仓缓动常量）在 R1、R2 都并入之后做，不限文件。
- 某条发现上手核对后与代码不符（审查方看错了）：不硬改，把核对过程写进本段报告，跳过。

## 验收

- 行为改动（P 开头各条，以及 T2-17、P2-47 等用户可见的）按 `/tdd` 先红后绿：用例先写，接线前是红的。纯去重 / 删死代码靠现有单测与 e2e 保持绿。
- `npm run check` 全绿；本段动到的区域的 e2e 本机 `--gpu` 跑过；改到 `.svelte` / CSS 的，跑 impeccable `detect --json` 并逐条处置；用户可见的改动走截图三轮（CLAUDE.md「视觉验证循环」）。
- 报告写进 `../lane-reports-2026-10-01/code-review-2026-11-13/<段>.md`：逐条发现的处置与证据（先红、改后、回归）。

## Comments

- 2026-11-13 leader：R2 并入 `72453f03`（`fix/51r2` `11412612`），R1 并入 `8d3f8c3a`（`fix/51r1` `f775b8f6`）；并入后 check 9034/9034。报告见 `../lane-reports-2026-10-01/code-review-2026-11-13/R1.md`、`R2.md`。R1 的 P1-38 照官方数值、结算时刻有偏差：滑条容器的血量挂在尾判定上，尾命中时最多早 36 ms，接受。两段交回的接线点与新发现已加进上表（「R1 交回」「R2 交回」，归 R3）；范围外的两条开成 54 号票。

- 2026-11-11 leader 关票：并入集成分支 `9047efa8`。三段全部并入：R2 72453f03（fix/51r2 11412612）、R1 8d3f8c3a（fix/51r1 f775b8f6）、R3 9047efa8（fix/51r3 <pruned>）；并入后 check 9043/9043。最终远端全量回归 FF0–FF4（全部 225 份 tests/*.spec.ts，@9047efa8）：1845 过、44 跳、28 红。红逐条定性：19 条已知环境或已有票（05f U6/U14→53，17b E6/E7→47l，19f D65，27-2 :353→47n，36c 与 37b 读到纯黑→47d 一类，39d/39e/39j/39m，43m TR19a，16b-s4 :451，17e R1，19b :778→55）；39g :347 复跑 24/25、18b :637 复跑 5/5，偶发；17b E1 :69 与 28b-2 E9 :484 在 51 之前的版本上同样红，交替 A/B 分不出差别，并入 55。没有 51 带进来的回归。本票表里 52 号转出的结构性坏味道与 54 号的两条范围外发现另行分诊。

# 取回参照实现 b11b274d，或改钉 fc819e0

Type: task
Status: resolved

## Question
CLAUDE.md 与 `docs/SPEC.md` 都把参照实现锁定在 ppy/osu @ `b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`，
但本机唯一的 C# 副本 `$OW_REF_ROOT/osu` 是 **depth-1 浅克隆、`fc819e0`（2026-07-22）**，
`git cat-file -e b11b274d` 失败，取不到。

**这张票阻塞全部 14 张盘点票**：在参照基准确定之前盘点，等于可能对着错误的源码建清单。

要做的：
1. 尝试 `git fetch --depth=1 origin b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d`（需要网络）。
2. 若取得：跑 `git diff --stat b11b274d fc819e0 -- osu.Game osu.Game.Rulesets.*`，
   给出两者在**功能面**上的差异规模，判断盘点该用哪个。
3. 若取不到：给出改钉 `fc819e0` 的建议，并说明代价——`docs/ALGORITHMS.md` 里所有引用
   `b11b274d` 行号的地方需要重新校准。

答案要记录：最终钉哪个 commit、为什么、以及两者差异的量级。

## Answer

**钉回 `b11b274d`。参照树已切到它，两个 commit 都保留为本地 tag。**

`git fetch --depth=1 origin b11b274d1cb5c22eabe9dba5df14fa1e4ecc4e6d` **成功**——GitHub 允许按
任意 SHA 取，浅克隆不构成障碍。`$OW_REF_ROOT/osu` 现在 detached 在 `b11b274d`，并打了两个 tag：

- `pinned-b11b274d` —— 2026-07-17，`Fix skin editor reset button not working (#38324)`，文档权威
- `fetched-fc819e0` —— 2026-07-22，`Fix editor treating valid audio files with uppercase extension...`

**两者差异的量级：5 天，功能面 26 个文件 / +246 −112**（`osu.Game` + 四个 ruleset，排除 Tests）。

**为什么钉 `b11b274d` 而不是就近改钉 `fc819e0`：**

1. **golden 难度值逐字节相同**。`git diff b11b274d fc819e0 -- '*DifficultyCalculatorTest.cs'`
   输出为空——四个模式的期望星级与期望满连在两个 commit 之间完全一致。也就是说选哪个都不影响
   数值 parity 的验收线，这条最重要的顾虑不存在。
2. **`docs/ALGORITHMS.md` 与代码注释里的行号引用全部建立在 `b11b274d` 上**。改钉等于让那些引用
   集体失效，而收益为零。
3. **26 个文件里，落在本项目范围内的极少**。按去向分类：
   - **编辑器**（已判 out of scope）：`OsuHitObjectComposer`、`OsuHitObjectInspector`、
     `SamplePointPiece`、`Edit/Setup/ResourcesSection`、`Utils/TagLibUtils`
   - **在线 / 观战**（已判 out of scope）：`ISpectatorServer`、`OnlineSpectatorClient`、
     `SpectatorClient`、`Matchmaking/Queue/ScreenQueue`、`SpectatorPlayerClock`、
     `SubmittingPlayer`、`TestSpectatorClient`
   - **真正在范围内的**：taiko 新增了一个设置（`TaikoSettingsSubsection` +16、
     `TaikoRulesetConfigManager` +2、`TaikoPlayfield` +25、`Objects/Drawables/DrawableHit` +14、
     `Localisation/RulesetSettingsStrings` +10）、`Beatmaps/BeatmapManager` +21、
     以及 `DialogButton` / `PopupDialog` / `GameplayMenuOverlay` / `SongSelect` /
     `BeatmapSkinProvidingContainer` / `ResourceManagerLocalisationStore` 的小改动。

**因此产生的一条约束，盘点票必须知道**：`b11b274d` 比 `fc819e0` **早**，所以按它盘点会**漏掉**
上面列出的那个 taiko 设置。这是有意接受的代价，不是疏忽。taiko 盘点票需要额外核对
`git diff pinned-b11b274d fetched-fc819e0 -- osu.Game.Rulesets.Taiko` 这 4 个文件，
把新设置作为一条 `需要拍板` 的功能点补进去。

**怎么在两个基准之间来回**（参照树是 detached HEAD，两个 tag 都在）：

    cd $OW_REF_ROOT/osu
    git checkout --detach pinned-b11b274d     # 默认应停在这里
    git checkout --detach fetched-fc819e0     # 需要看新版时
    git diff pinned-b11b274d fetched-fc819e0 -- <path>   # 不切换也能比

**副作用**：`CLAUDE.md` 里那条「本地唯一的 C# 副本是 `fc819e0`，取不到 `b11b274d`」的说明
已经过期，需要改写。

# 35c：选歌页选中项为空 / 失效后的官方回落（隐藏 / 删除 / 空选随机 / 单结果自动选）（追加票）

**Status:** done

**阻塞于**：35b（`src/screens/SongSelect.svelte` 与 `src/screens/songSelectReacquire.ts` 在 35b 手上；35b 提交后开工）。
**性质**：功能 parity（用户可达）。**起因**：35b 实现时对照 `pinned-b11b274d:osu.Game/Screens/Select/SongSelect.cs:588-640`
发现五处本项目与官方不同（第 4、5 条由 advisor 复核时补出）、且都不在 35b 范围内（35b 只管「重导入替换」）。欠账登记 `.scratch/DEBTS.md` D51。

## 现状（开工第一步对着当前树复核）

1. **隐藏当前选中的难度**：本项目把 `selected` 置空；官方 `ensureGlobalBeatmapValid` 在选中项失效时
   优先选**同一集合**里另一个可选难度（`SongSelect.cs:618-633`；离线时推荐器返回 null ⇒ 取第一个可选难度）。
2. **删除当前选中的谱面集**：本项目把 `selected` 置空；官方 carousel 选显示顺序上最近的一项
   （`BeatmapCarousel.cs:160-234`，35b 实现方给的行号，开工时复核）。
3. **没有任何选中项时**：官方随机选一个（`SongSelect.cs:610-615`，`carousel.NextRandom()`）；本项目保持空选。
   ⚠️ `tests/library-management.spec.ts` 的 Delete 键用例**依赖**空选状态——改之前先读懂它断言的是什么，
   该用例要随官方语义一起改，不许为了保住它而不改行为。spec / 决策地图里**没有**「空选不随机」的裁定
   （2026-10-04 leader 检索 `.scratch/rebuild/spec.md`、`drafts/`、`restart-2026-09/` 未见），所以这是未登记的偏离，不是永久裁定。

4. **随机抽取的单位**：官方 `NextRandom` 在「同一集合的难度归在一起」时先抽**集合**，并保留 `RandomPermutation` 历史
   （`BeatmapCarousel.cs:976-1000`）；本项目在可见行上均匀抽**难度**（`songSelectFilter.ts:550-554`）。
   35b 的「替换版无对应难度 ⇒ 随机」分支已走这条路径。
   ⚠️ **出处订正（2026-10-04 实现时现场复核）**：本行原写「默认，`OsuConfigManager.cs:55`」，**引错了**——
   `:55` 逐字是 `SetDefault(OsuSetting.RandomSelectAlgorithm, RandomSelectAlgorithm.RandomPermutation)`（随机**算法**的默认值），
   而分组模式在 `:52`（`SetDefault(OsuSetting.SongSelectGroupMode, GroupMode.None)`）。「集合粒度」的真正判据是
   `ShouldGroupBeatmapsTogether`（`BeatmapCarouselFilterGrouping.cs:154-167`）：默认 sort=Title、group=None 落进它最后那句
   `return true`（只有 sort/group 取 Difficulty、或 group 取 RankAchieved 时才拆开）。**结论不变，依据换了。**
5. **单个筛选结果自动选中**：官方 `attemptSelectSingleFilteredResult`（`BeatmapCarousel.cs:519-545`）——「If we don't have a selection
   and there's a single beatmap set returned, select it」；本项目未移植。与第 3 条同属「无选中项」族。

## 官方怎么做

只认参照树源码（`git show pinned-b11b274d:<path>`，不许 checkout）。五条各给文件:行号写进报告；
复用 35b 的 `songSelectReacquire.ts` 纯函数风格（可单测、不读 UI 状态）。

## 验收条件

1. 🔴 五条各一条端到端用例，从真实入口操作（隐藏 / 删除 / 进入选歌页时无选中），断言**具体**选中了哪一项
   （行文本 + 面板数值），随机分支用可注入或打桩的随机源钉死。修复前必红（服务器副本用修复前代码证明），修复后绿，拔线红。
   ⚠️ **「进入选歌页时无选中」这个入口，2026-10-05 云上实测后订正——只有空库可达**（票面原写含糊，
     实现方与 leader 各栽了一次，记在这里）：
     - **整页刷新 + 重进选歌页**（`reloadToSongSelect`）**不是**这个初态：进选歌页必经主菜单，
       主菜单在库非空时 `bootstrapJukeboxFromLibrary()`（`src/screens/menu/MainMenu.svelte:400-414`）
       会 `jukebox.play(随机一首)` 垫底；SongSelect 一挂载就被 `syncSelectedFromJukebox`
       （`src/screens/SongSelect.svelte:423-428`）同步成那首 ⇒ `Beatmap.IsDefault` 到不了。
       实测该路径下**产品的可注入随机源调用 0 次**，选中项随**主菜单那次 `Math.random`** 走。
     - **可达的构造是「空库进选歌页 → 一次批量导入」**：库空时 bootstrap 无曲可播
       （`tracks.length===0` 直接 return），`selected` 真的为 null；`handleFiles`
       （`SongSelect.svelte:1137-1167`）是一次 `importOszFiles(payload…)` + 一次 `refresh()`
       ⇒ 批量导入后各集合同时进池。实测该路径下随机源**被调用 1 次**、选中随它走。
     - **这不是产品偏离**：官方 `SongSelect.cs:600-608` 进选歌页先 `checkBeatmapValidForSelection`，
       有效即 `carousel.CurrentBeatmap = current` 并 return，随机只在 `Beatmap.IsDefault`；
       而官方主菜单放音乐本就写全局 `Beatmap.Value` ⇒ 「带正在播的曲子进选歌页」走的正是**沿用**那条。
       `syncSelectedFromJukebox` 的反相同步与官方一致，**不是 35b/05b 埋的偏离，不要改它**。
   ⚠️ **随机分支的断言必须证明"产品读过那颗源"**：只断言测试自己的桩函数返回某值
     （旧写法）给的是假安全感——实测中它在三轮矛盾时**每次都通过**。前置要暴露调用计数并断言 ≥1。
   ⚠️ **固定随机源的用例，确定性本身是验收项**：同一条用例重放 ≥3 次须逐字同结果。
   ⚠️ **夹具要有判别力**（④）：原夹具（Cc 只 1 个难度）在固定随机值下"按集合抽的池尾"与
     "按难度行抽的最后一行"**恰好同一行** ⇒ 即使绿了也证明不了粒度。改成让池尾集合有多个难度。
2. 既有 `local-scores` / `library-management` / `35b-selection-after-replacement` spec 保持绿（**第 3、4 条**要求的语义变化除外，须在报告里逐条说明改了哪条断言、为什么）。
   ⚠️ **本条的例外原写「第 3 条」，太窄，2026-10-05 云上回归实测后订正为「第 3、4 条」**：
   第 ④ 条把随机抽取的单位从「可见难度行」改成「集合」、并保留**已抽集合的历史**
   （照官方 `BeatmapCarousel.cs:976-1000` 的 `NextRandom`），这会改变 `35b-selection-after-replacement`
   那条「无对应难度 ⇒ 随机重选」用例的**预期行**：它从 `DistractorDiff` 变成 `RenamedDiff`
   （旧断言编码的是"不带历史、按难度行均匀抽"的口径，那个口径已被第 ④ 条取代）
   ⇒ 该断言**应当**随第 ④ 条改，并在报告里写明为什么——这与第 3 条那处同性质，不是误伤。
   **判别依据**：两种口径在"有没有历史"上不同，而历史是官方 `NextRandom` 的既有语义
   （`randomHistory`，`BeatmapCarousel.cs:1114-1146`；本项目第 ④ 条明确"照历史、不照 `PreviousRandom()` 回退"）。
   ⚠️ **2026-10-05 leader 订正（我上一版在这里写错了一句，实测证伪）**：本行上一版写
   「首次导入后走随机时**抽中池尾集合**（`zz 35b distractor`）并把它记进历史……」
   ——把"①抽中 zz"当成了**必然**。**它是真随机、50/50**：第 ③ 条让这条用例多出**一次**随机调用
   （① 首次导入完成时的「无选中 ⇒ 随机」，35c 之前不存在），①抽中谁**决定 ②的池**：
   ①抽中干扰集合 ⇒ ②池只剩替换集合 ⇒ `RenamedDiff`；①抽中替换集合 ⇒ ②池只剩干扰集合 ⇒ `DistractorDiff`。
   原用例只在 ②之前钉随机源 ⇒ ①用真随机 ⇒ **同字节两轮结果不同**（00:54 那轮 12 passed、
   01:3x 那轮 11 passed/1 failed，红在 `:271`）。**35c 自己诊断并修好**：把钉法改成
   `addInitScript`（先于页面脚本、两次都钉死），修后 12 passed。
   ⇒ **纪律**：新增一次对共享随机源的调用时，**每一次调用都要钉**——只钉"被测的那一次"，
   前面那次未钉的抽中会通过历史影响被测的那一次。这条比"期望值该改成哪个"更要紧。
3. `npm run check` 退出 0。

## 顺带承接（2026-10-04 leader）

- **DEBTS D54**：1 个谱面集时选歌页筛选栏在 1280 宽下换行（HEAD 即如此）。本票动 `SongSelect.svelte` 时一并处理，用 1 集 / 12 集两种库截图验证（视觉循环 ≥3 轮）。

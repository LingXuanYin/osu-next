# 22m：选中的 mod 离开选歌页之后保留（追加票）

**Status:** done

**阻塞于**：**46f**（同改 `src/screens/SongSelect.svelte`）。28b-2 也改这个文件，排在本票之后（2026-10-27 leader 定：本票每局都碰得到，先做）。**性质**：功能 parity。**起因**：46e 第二阶段的视觉流程里，实现方看到打完一局回到选歌页后 mod 变成「无 Mod」，leader 读代码核实（2026-10-27，DEBTS **D289**）。

## 现象

- `src/screens/SongSelect.svelte` 的 `activeMods` 是组件里的 `$state<string[]>([])`（约 `:1933`）。
- `src/App.svelte` 进游玩时卸掉选歌页，回来时重新挂载（约 `:640-641`），只传回 `initialSelection`（谱面集与难度），不带 mod。
- 所以打完一局、从暂停层退出、看完回放，回到选歌页时选中的 mod 都清空了，玩家每局都要重选。
- 46e 第二阶段的 1920 视觉流程里，开着 EZ 打完一局回到选歌页，显示「无 Mod」（[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg2-report.md) 第 6 节）。

## 官方（leader 已核，`pinned-b11b274d`）

- 选中的 mod 是全局的一份：`osu.Game/OsuGameBase.cs:201` 的 `SelectedMods`。
- 各屏从 `OsuScreenDependencies` 拿到同一个 bindable（`osu.Game/Screens/OsuScreen.cs:110`、`:137-141`），所以离开选歌页再回来，选中的 mod 不变。
- 换模式时转换成新模式的 mod（`OsuGameBase.cs:743-756`）。

## 要做

1. 选中的 mod 放到选歌页之外，跨屏保留：游玩、结算、暂停层退出、回放回来之后都不变。
2. 先读官方从回放、从排行榜「看回放」回来时 mod 怎么处理（例如回放播放器是否借用、回来时是否复原），照官方做，出处写进报告。
3. 是否跨刷新页面保留（存进设置）：先查官方是否持久化 `SelectedMods`，照官方，出处写进报告。

## 验收

- 端到端从真实入口：选 EZ → 开局 → 暂停层退出 → 回到选歌页，EZ 仍选中；打完一局经结算回到选歌页，同样；看回放回来，照第 2 条的结论断言。
- 拔线（在 `mut-copy` 的副本里改）：回到选歌页时把 mod 清空 → 上面的断言红。
- 回归：选歌页与 mod 面板相关的 spec，由实现方 grep 出来写进报告。
- 检查链退出码 0。

## 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/22m-evidence/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/22m-evidence/seg1/)：检查链与单测的输出、单测层拔线、回归清单。两份全量单测日志各 600 KB，只留末尾。代码由 leader 按路径提交在 `lane/22m`（`ff67729`）。

**leader 复核**
- 直接：在工作树里重跑 `src/mods/activeMods.test.mts`，12/12（`seg1/leader/unit-activeMods.txt`）。
- 直接，回源（`pinned-b11b274d`）：
  - 回放借用 mods，退出时复原。`ReplayPlayerLoader.cs:24-31` 写入回放的 mods；`OsuScreenDependencies.cs:48` 对 `Mods` 用 `BeginLease(true)`，归还时复原。
  - 不跨重启：`OsuConfigManager.cs` 里与 mod 有关的只有面板设置（`BeatmapDetailModsFilter`、`ModSelectHotkeyStyle` 等），没有选中的 mod。
  - 换模式（`OsuGameBase.cs:743-756`）：按 acronym 重建，再用 `ModUtils.CheckValidForGameplay` 移除 invalid 的。`CheckCompatibleSet`（`ModUtils.cs:52-90`）把每个 mod 的 `IncompatibleMods` 列出的**对方**标成 invalid，所以双向声明的两个都会被移除。
  - 实现方说本仓的互斥组在官方都是双向声明的团。leader 逐组核过，成立：
    - EZ/HR：`ModEasy.cs:17`、`ModHardRock.cs:19`；
    - 变速组：`ModRateAdjust.cs:28` 列 `ModRateAdjust` 自身，`ModTimeRamp.cs:36`；
    - osu 的 AL/SG：`OsuModAlternate.cs:18`、`OsuModSingleTap.cs:18`；
    - 非 taiko 的 EZ/AC：`ModEasyWithExtraLives.cs:35`、`ModAccuracyChallenge.cs:33`，taiko 的 EZ 是 `ModEasy`，不互斥；
    - mania 的 FI/HD/CO/FL：`ManiaModFadeIn.cs`、`ManiaModHidden.cs`、`ManiaModCover.cs` 互列；`ManiaModWithPlayfieldCover.cs:17-19` 继承 `ModHidden` 并列 `ModFlashlight<ManiaHitObject>`；`ManiaModFlashlight.cs:16` 列 `ModHidden`。
- 间接（读 diff）：`SongSelect.svelte` 里写 `activeMods` 的三处都改走 `setActiveMods`，没有就地改数组的写法（grep `activeMods.push|splice|…` 无结果）。

**裁定**
1. **状态放在模块级 store，接受。** 本仓第一次用 `svelte/store`。别的共享状态（`settings/store.ts`、`shell/notifications.ts`）是自写的订阅表，`svelte/store` 的订阅约定与它们同形，`$store` 写法省掉手写订阅，不加依赖。
2. **换模式的转换与开局前的同步，接受。** 本仓没有官方那样的全局模式选择器，模式跟着选中的难度走，所以「选中的难度换了模式」就是官方的「换模式」。
3. **不跨刷新保留，接受**（见上面回源）。票面要做 3 就此定论。
4. **修复轮（不开浏览器）**：
   - **a. 选 mod 的测试 helper 与 22m 冲突，必须改。** `tests/helpers/visibility22h4.ts` 的 `reapplyChips`（`:382-392`）与 `tests/24b-challenge-mods.spec.ts:499-507` 的回调，在整局重开、选歌页重新挂载之后把芯片再点一次。原来那时 mod 已经清空，点一下就是选上；22m 之后 mod 保留，点一下反而取消选中，紧接着的 `toHaveClass(/active/)` 就红。只在精确打击需要重开时才触发，所以会是偶发红。这类改成「确保选中」：已经是选中的不再点，再断言选中。`tests/helpers/gameplayReady.ts:275-283` 那段说「重开会让 `activeMods` 回到空」的注释，一并改。
   - **b. 普查同类。** 列出测试里所有点 `mod-chip-*` 的地方（helper 与 spec），逐处判断：同一次页面加载里，点之前芯片会不会因为前面选过、又回到选歌页而已经是选中的。会的，照 a 改；本意就是取消选中的，不改。逐处写进报告。
   - **c. 回放那条不留 `test.skip`。** 夹具在用例里自己造：用 EZ 打完一局，产生一条带回放的本地成绩；回到选歌页，改选 HR；从排行榜看这条 EZ 成绩的回放；退出回到选歌页，断言 HR 仍选中、EZ 没选中。依据就是上面的 `BeginLease(true)`。拔线：副本里让回放路径把回放的 mods 写进 store、不复原，这条要红。
   - **d. 回归清单补上经 helper 选 mod 的 spec**（例如 `22h4-silver-rank` 经 `reapplyChips`、经 `startWithMods` / `beginPlay` 的那些）：先在 `tests/helpers/` 里找点芯片的函数，再找 import 它们的 spec。第二阶段跑 A、B 两级加这一批；开局路径那 33 个不在第二阶段跑，由并入后的全量门禁覆盖。

## 修复轮审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/22m-evidence/fix1-report.md)原样落盘，证据在 [fix1/](../lane-reports-2026-10-01/22m-evidence/fix1/)：普查脚本与逐处清单、Playwright 收集清单（`--list`）、检查链的首尾。只改了 `tests/` 下五个文件，由 leader 按路径提交在 `lane/22m`（`29ebefd`）。实现方报告检查链退出 0，单测 4120 过、1 todo。那条 todo 是 D277，已随 20e 关掉，这条道还没并进来。

**leader 复核**
- 读 diff：`reapplyChips`（`tests/helpers/visibility22h4.ts`）与 24b 的 SG 重开回调都改成「确保选中」：先读 class，已经选中就不点，最后断言选中。`gameplayReady.ts` 的头注释随之改。
- 读 `tests/16b-s4-shared-parts.spec.ts` 第二条用例全文。它测的是全局星级缓存跨选歌页重新挂载：末尾两条断言是 HR 与无 mod 都命中，没有新的计算。

**裁定**
1. **16b-s4 的改法：接受。** 回选歌页后 HR 还选着，所以先断言它仍选中（新增，正好测 22m），再点掉它看无 mod 的星级，再用 `ensureMods` 选回 HR 看 HR 的星级。HR 与无 mod 两次命中的断言照旧，用例的用意不变。
2. **第一阶段的缺陷，实现方自己查出并改正：接受。** mod 面板是条件挂载的，关上以后芯片不在 DOM 里，第一阶段几条「回来之后断言芯片」的断言会超时，或者什么也没断言就通过了。现在一律经 `expectChip`：打开面板，读芯片，再关上。
3. **回放用例：接受。** 夹具在用例里自造，不再 `skip`。端到端拔线 E4 在副本的 `App.svelte` 里让回放写进 store、不复原，预期红在「HR 仍选中」那一条。工作树的 `App.svelte` 不动（46g 在改）。
4. **普查：接受，是静态的。** 32 个文件里 131 处点芯片，逐处的判断在 `fix1/census12-chip-sites-all.txt`；A 级的几处实现方逐处读过。B 级的判断靠的是文件级的「先离开选歌页、再点芯片」检查，没有逐处读。第二阶段跑完 A、B 两级，就能证实或推翻这个判断。

**第二阶段**（浏览器通道排在 21b-1 之后，与 18h、46g 按交第一阶段的先后）
- 端到端 E1–E4 与它们的拔线（副本里做），回放用例的 30 s 超时实测。
- 回归：A 级 4 个、B 级 31 个，逐文件记 JSON 计数（清单在报告 (d)）。不跑的 33 个开局路径 spec 由并入后的全量门禁覆盖。

## 第二阶段审查与关票（2026-10-28，leader）

[报告](../lane-reports-2026-10-01/22m-evidence/seg2-report.md)原样落盘，证据在 [seg2/](../lane-reports-2026-10-01/22m-evidence/seg2/)（每次运行的 JSON 与日志、拔线的 diff 与失败现场、回归汇总 `reg/summary.txt`、集成分支对照）。这一段只改了 spec，由 leader 按路径提交在 `lane/22m`（`<pruned>`）。机器 10:37Z 硬重启、10:53Z 会话重接，回归循环从记录停下的那一份接着跑完，没有重跑也没有漏跑。

**leader 复核**
- 读 diff：`src/` 没动。spec 改了三处测试写法，都是测试本身的错，接受：
  - 换模式两条：已有选中项时，导入不换选中（`SongSelect.svelte` 的 `reacquireSelectionAfterImport`），所以要点开那张集合面板才是换模式；换模式由 `$effect` 完成，断言改成可重试。
  - 两条精确打击用例没装 trackTime 捕获；回放用例点回放之前要 reset 捕获，整条超时放到 90 s（回放约 25 s）。
- 端到端拔线（副本里做）：E1（`setActiveMods` 不写 store）六条全红；E2（`activeMods` 改回选歌页组件里的状态，即 D289 的原状）第 1–5 条红；E4（回放把自带的 mods 写进 store、不复原）只红回放那条。
- E3（删掉 `start()` 里的同步）六条全绿，E3b（同时去掉 `$effect` 的同步）红第 4、5 条。裁定：`start()` 那一处保留，作为同一帧里开局的防御。真实输入在 `$effect` 跑之前点不到开局，端到端测不到它；换模式的同步由 `$effect` 承担，E3b 证明它有覆盖。
- 回归 34 份（A 级 3、B 级 31），29 份全绿，5 份有红，逐条对照过集成分支：
  - `16b-s4-shared-parts:510`：前提「列表加载层可见 < 450 ms」，lane 640 ms、集成分支 749 ms，两边都红。登记 **D320 → [02k](02k-slow-period-reds.md)**。
  - `43i-songselect-mod-star-rating:417`、`43j-songselect-mods-panel:284`：两边都红，是 D263（02k）。
  - `16c-gameplay-start-time:387`、`43j-songselect-mods-panel:486`：各红一次，集成分支与 lane 复跑都绿。
  - `shell-toolbar-jukebox:1237`（用例 `:1204`）：D315（02k），照 brief 只记。

**并进集成分支之后**（`dbc3a6a`，leader 工作树；读数在 [seg2/leader-int/](../lane-reports-2026-10-01/22m-evidence/seg2/leader-int/)）
- 检查链退出 0：样式 56 个文件、svelte-check 1192 个文件 0 错 0 警告、三个 tsc、单测 4189/4189。
- 浏览器，独显，逐份一个 JSON，全过：`22m-selected-mods-persist` 6/6、`21b-1-fail-overlay` 18/18、`38g-jukebox-lock-during-play` 4/4、`43s-songselect-return-jukebox` 10/10、`24b-challenge-mods` 5/5、`22h4-silver-rank` 10/10、`16b-s4-shared-parts` 12/12（D320 这一次没红）。

**验收**
- 端到端从真实入口（开局后暂停层退出、打完经结算回来、换模式、看回放回来）：直接验证，6/6，集成态再过一次。
- 拔线「回到选歌页时把 mod 清空」：E2，直接验证。
- 回归：直接验证，34 份逐文件计数，红的逐条对照了集成分支。
- 检查链退出 0：lane 与集成态都是直接验证。

**关票**，核销 D289。

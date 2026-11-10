# 22e：失败条件类 mod：NF / SD / PF 与 EZ 的额外命（追加票）

**Status:** done

**阻塞于**：**22d**（同一份烤谱与失败路径：22d 在改 `applyModsToBeatmap.ts` 的 EZ 分支，本票的 EZ 额外命与它的 `applyDifficultyScalars` 相邻；两者的执行方必须串行或合并）。
**性质**：功能 parity（游玩失败条件）。**起因**：45 号对账（2026-10-14）查出 spec 故事 150、154、233、242、258、377（自动重开部分）从未开票、故事 147 的「额外命」部分缺失；DEBTS **D117**。

## 现象

- **面板上没有任何失败条件类 mod**：`src/mods/catalogue.ts:1-9` 的头注释自陈「尚未分票」的名单里列了 NF/SD/PF，此后无票承接。`CORE_MODS` 只有 EZ/HT/DC/HR/DT/NC/WU/WD/AS 九个（`src/mods/catalogue.ts:43-58`），挑战类是另一组。
- **倍率表早已有这两项**：`src/scoring/modScoreMultiplier.ts:107` 有 NF 的 0.5；SD/PF 的表项**也没有**（故事 154 的一半）。倍率是 11 号票的范围，与游玩是否生效是两件事。
- **失败否决钩子无人注册**：`src/scoring/healthProcessor.ts:37-50` 的 `addFailVeto` / `addFailCondition` / `triggerFailure` 三个入口在，**零调用方、无单测**（故事 258 直接要求这套钩子可插拔）。AC 的失败走的是 `Gameplay.svelte` 外接的另一条路。
- **EZ 的免死命完全没有**：故事 147 要求 osu!/catch/mania 各 2 条、0–10 可配，taiko 没有。现在 EZ 只做了属性减半。
- **XH/SH 在产品里触发不到**：评级逻辑与单测在（`src/scoring/rank.ts:29`、`src/scoring/scoreProcessor.test.mts:211`），但 HD/FL 不在面板（→ **22h**），所以银色的 XH/SH 打不出来（故事 233 的连带项；本票只负责「评级不会被失败条件改错」，HD/FL 的触发面在 22h）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Rulesets/Mods/ModNoFail.cs`：`PerformFail() => false` 的语义、`IncompatibleMods`（含 SD/PF/AC 一类的互斥链）。
   - `osu.Game/Rulesets/Mods/ModSuddenDeath.cs` / `ModPerfect.cs`：单次 miss / 非最高判定即失败；两者互斥关系与 `Perfect` 是否隐含 `SuddenDeath`（开工时亲读，不要从名字推）。
   - `osu.Game/Rulesets/Mods/ModEasyWithExtraLives.cs`：`[SettingSource("Extra Lives")] Retries` 的 `BindableInt(2)`、`MinValue = 0`、`MaxValue = 10`；`ApplyToPlayer` 的「同一实例只能应用一次」断言与 `PerformFail()` 的 `retries == 0 → true`、否则回满血并 `retries--`。
   - 哪些 ruleset 继承它：官方 **taiko 不继承**（`TaikoModEasy` 走另一支）——逐类核实并写表。
   - 自动重开：SD/PF 触发失败后官方是否自动重开、由谁触发（`Player.cs` 的 `onFail` 一带；故事 377 的「自动重开类 mod 不触发失败演出」依赖这条）。
2. **注册钩子**：NF 用 `addFailVeto(() => false)` 一类；SD/PF 用「判定事件即失败条件」的追加条件；EZ 额外命用「否决 + 消耗一次命数 + 回满血」。
   - 优先复用现成钩子；确需新入口才加，并在票面写明为什么现成的不够。
3. **EZ 的额外命**：设置项（0–10，默认 2）+ 三个 ruleset 的生效面；taiko 不生效。
   - 设置项的**数据模型与面板定制区归 22i**（`SettingSourceAttribute` 那一套）。本票先按默认值实现行为，22i 落地后接上定制控件；两票的执行方要串行（同改 mods 目录）。
4. **面板项**：NF / SD / PF 三个 acronym 进 `catalogue.ts`，各自带官方倍率与互斥组；**挂面板与实效必须同一次落地**（22 号票红线：「面板里没有可勾选但无效的 mod」）。
5. **失败演出不触发**：SD/PF 触发失败时，官方那一整套音频演出不跑（故事 377）。与 **28b** 的失败音效接线协调。
6. **钩子单测**：`addFailVeto` / `addFailCondition` / `triggerFailure` 三个入口各一条，含「否决器抛错」与「多个否决器」的边界。

## 验收条件

1. 规则表逐条带出处。
2. 单测：NF 下血量归零不失败；SD 下单次 miss 即失败；PF 下非最高判定即失败；EZ 的命数按 0/2/10 三档走完（`retries == 0` 才真失败）。
3. 🔴 **端到端从真实入口**（首页 → 选歌 → 游玩）：选一张低 HP 谱面，开 NF 打完血量归零的段落、游玩不结束；开 SD 打出一个 miss、游玩立即结束；开 EZ 让血量归零两次、第三次才结束。三处各自拔线必须红（拔线做法：让对应钩子不注册）。
4. 失败演出：SD/PF 触发失败时失败音效与频率补间不发生（读真实状态，不是只读配置）。
5. 回归：`tests/gameplay-pause-fail.spec.ts`、`tests/gameplay-four-modes.spec.ts`、`tests/24b-challenge-mods.spec.ts`（AC 与 NF 的互斥面）、`src/scoring/healthProcessor` 相关单测；`npm run check` 退出 0。
6. 视觉循环 ≥3 轮：面板上三个新 chip 与它们与既有成员的比例（`node tools/local/shot.mjs`）。

## 红线 / 约束

- port 块：**42200**（`node tools/local/e2e.mjs 22e 42200 --gpu tests/<spec>`；拔线槽位 `22e-mN` 另取同块内的端口，如 42201/42202/42203）。
- mods 目录（`src/mods/catalogue.ts`）与 22f/22h/22i/22k/22l **同一批文件**，五票之间必须串行。
- 面板不得出现可勾选但无效的 mod：三个 mod 的**行为**与**面板项**同一次提交。

## 第一段派发（2026-10-29，leader）

只读：官方规则表（NF、SD、PF、EZ 额外命、失败入口、重开与失败演出）、本仓失败链路与 mod 目录普查、设计、与在制道的冲突面。[brief](../lane-reports-2026-10-01/22e-evidence/seg1-brief.md)，haiku max，工作树 `.claude/worktrees/22e`，起点 `lane/22e` = `8c97f3d`。22d 已关，阻塞解除。

## 第一段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记在 `lane/22e` 工作树的 `.tmp/22e/evidence/seg1/`（`notes-01-rules.txt` 规则表、`notes-02-census.txt` 普查、`notes-03-design.txt` 设计、`notes-04-ticket-edits.txt` 票面改法）。leader 已拷进 [22e-evidence/seg1/](../lane-reports-2026-10-01/22e-evidence/seg1/)。

**leader 回源核过的**（`pinned-b11b274d`）
- `Player.cs:178`：`CheckModsAllowFailure` 是 `Mods.OfType<IApplicableFailOverride>().All(m => m.PerformFail())`，按选中顺序问、遇 false 即停。`:956-966` `onFail` 先问它，`:972-1005` `PerformFail`：`restartOnFail` 为假才 `failAnimationContainer.Start()`；`Schedule` 里先 `ConcludeFailedScore`，为真再 `Restart(true)`。
- `ModFailCondition.cs:14-28`：互斥 NF、Cinema；`Restart` 默认 false；`PerformFail() => true`；`FailConditions += FailCondition`。`ModPerfect.cs:24-33`：另斥 SD、AC，构造里 `Restart` 默认改成 true，不是 SD 的子类。`ModSuddenDeath.cs:24-28`。`ManiaModPerfect.cs:14-27`、`OsuModSuddenDeath.cs` 的 `FailOnSliderTail`。四个模式的 NF、SD、PF 其余子类都是空的。
- `ModNoFail.cs:21-30`：互斥 `ModFailCondition`、Cinema；`PerformFail() => false`。
- `ModEasyWithExtraLives.cs:19-69`；taiko 的 `TaikoModEasy : ModEasy`，osu、catch、mania 继承额外命。`ModAccuracyChallenge.cs:33`：另斥 EZ 额外命、PF。
- `ReplayPlayer.cs:55-69`：非 autoplay 回放在帧用完之前直接返回 false，不问 mod。
- 倍率：四个模式的 `*ScoreMultiplierCalculator*.cs` 里 SD、PF 只有注释、没有表项，即 1.0；NF 0.5。
- 面板：`UserModSelectOverlay.ComputeNewModsFromSelection` 新加一个 mod 时，移除所有与它不相容的已选 mod（`ModUtils.CheckCompatibleSet`），不是只看一组。`ModSelectOverlay.cs:354` 把 `MultiMod` 拆开，SD、PF 各是一块面板。各模式 `GetModsFor` 的顺序：减难 EZ、NF、HT、DC；加难 HR、SD、PF、DT、NC……AC 在最后。
- 热键：`ClassicModHotkeyHandler.cs:20-31` W = NF，S = SD、PF；`SequentialModHotkeyHandler` 按列里可见面板的序号给键。

**裁定**
1. **规则表、普查、设计的主体：接受。** 不加新入口：NF、EZ 额外命走 `addFailVeto`，SD、PF 走 `addFailCondition`。
2. **失败演出照官方的 `restartOnFail`，票面原写法作废。** SD 默认（Restart 关）照常跑失败演出；PF 默认、以及开了 Restart 的 SD，不跑演出、不放失败音效，直接重开。本票的重开走现有的 `requestRestart`；经过渡屏的快速重开（`Restart(true)`）归 16d（D215，16d 票面「官方」第 2 条已列 `:1004-1005`）。
3. **钩子挂载收进一个函数。** 新建 `src/mods/failMods.ts`，导出一个函数：入参是 HP 处理器、选中的 mod（按选中顺序）、模式、可选的回放门；四个 ruleset 把现在的 `if (options?.failVeto) …addFailVeto(options.failVeto)` 那一行换成调它。顺序照官方：回放门先挂；mod 的否决按选中顺序挂（NF 在 EZ 前面时不扣命，EZ 在前时扣一条、回满血）。顺序要用单测钉住。
4. **EZ 额外命**：命数在 `loadBeatmap` 里随每一局新建；回满血写 `health = 1`。taiko 不挂。EZ 与 SD 同开时，SD 的 miss 也会被额外命挡下、扣一条命（SD 的 `PerformFail` 为真，EZ 的为假），照官方，单测钉住。
5. **互斥的点击路径改成取所有组的并集**：照官方 `ComputeNewModsFromSelection`。`toggleCoreMod` 与 `toggleModWithGroups` 是同一个算法的两份，改成一份，另一份调它。新组：`['NF','SD','PF']`；AC 与 NF、AC 与 PF 各成一对；SD 与 AC 可以同开。
6. **面板顺序照官方**：`CORE_MODS` 里 NF 排在 EZ 之后，SD、PF 排在 HR 之后。按序号给键的那一套随之变成官方的键位（HT 从 W 挪到 E，以此类推），这是改对，不是副作用。经典热键 W = NF，S 在 SD、PF 之间循环。
7. **倍率不加表项**：SD、PF 是 1.0，现有的 `calculateFor` 对没登记的乘 1。`MOD_RANKED` 登记三项：NF 用「默认配置才 ranked」，SD、PF 恒 ranked。
8. **PF 的条件要用到 `MinResult`**：本仓 `JudgementResult` 只有 `maxResult`，最低判定用 `hitResult.ts:179` 的 `defaultMinResultFor`。第二段先查四个模式里有没有物件覆写了官方的 `MinResult`，有就停下来报 leader。
9. **否决器抛错照官方冒泡**（`Failed?.Invoke` 不捕获），单测钉住。
10. **设置项**：SD、PF、AC 的 Restart，osu SD 的 `FailOnSliderTail`，mania PF 的 `RequirePerfectHits`，本票按官方默认值写死，界面归 22i：登记 **D325 → 22i**，22i 票面补一节。EZ 的命数本来就在 22i 的清单里，本票先写死 2。
11. **票面的过时与错处**（`notes-04` 第 1–23 条）：照上面的裁定，在下面「勘误」里改，原文不动。

### 勘误（第一段审查）

- 「阻塞于」：22d 已关（2026-10-14），阻塞解除。新的排法见下面「第二段」。
- 「现象」第 1 条：`CORE_MODS` 现在有 13 个（EZ、HT、DC、HR、DT、NC、FI、HD、CO、FL、WU、WD、AS）。
- 「现象」第 2 条：SD、PF 没有倍率表项是对的（官方 1.0）。
- 「现象」第 3 条：`addFailVeto` 已有调用方（四个 ruleset 的回放门）和单测（`healthProcessor.failVeto.test.mts`）；没有调用方、没有单测的是 `addFailCondition`。
- 「现象」第 5 条：HD、FL 已经上了面板（22h 已关），银色评级打得出来。NF、SD、PF、EZ 官方都不改评级。
- 「要建什么」第 1 条：NF 的 `IncompatibleMods` 是 `ModFailCondition` 与 Cinema，SD、PF、AC 是经基类互斥的；PF 不隐含 SD。自动重开由 `Restart` 决定，SD 默认关、PF 默认开。
- 「要建什么」第 5 条与「验收」第 4 条：以裁定 2 为准。验收改成：PF 默认、开了 Restart 的 SD，失败时失败音效与失败演出都不发生；SD 默认两者都发生。读真实状态（`__owLiveFailProbe`）。
- 「验收」第 2 条补：mania 的 PF 默认 Great 不失败，Great 以下才失败。

### 第二段（拆成三份）

- **22e-2a（写代码，不开浏览器，现在派）**：裁定 3–9 里不碰 `Gameplay.svelte`、`gameplayPlayState.ts`、`SongSelect.svelte` 的部分：`catalogue.ts`、`challengeCatalogue.ts`、`failMods.ts`、四个 ruleset 各一行、单测。PF 的自动重开不在这一份，代码留在 `lane/22e`，三份都做完才并入集成分支（面板上不出现行为不全的 mod）。
- **22e-2b（写代码，不开浏览器）**：裁定 2 的 `restartOnFail`，改 `gameplayPlayState.ts` 与 `Gameplay.svelte`。排在 21e 并入集成分支之后（21e 正在改失败演出的同一段）。
- **22e-3（浏览器）**：端到端 E1–E7、回归、视觉循环 ≥ 3 轮。排在 22e-2b 与 32c 之后（32c 改选歌页的热键入口）。

## 22e-2a 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据入库在 [22e-evidence/seg2a/](../lane-reports-2026-10-01/22e-evidence/seg2a/)（`notes-01-minresult.txt`、`notes-02-readers.txt`、`keys-before-after.txt`、拔线 u1–u8 的 diff 与红的用例、检查链摘要）。代码由 leader 按路径提交在 `lane/22e`（`83be3ac`），不并入集成分支。

**leader 复核**
- 直接：逐文件重跑，`failMods` 23/23、`healthProcessor.failCondition`（新）10/10、`healthProcessor.failVeto` 7/7、`catalogue` 18/18、`challengeCatalogue` 21/21、`modRanked` 10/10。读了 `failMods.ts` 全文与 `catalogue.ts`、`OsuRuleset.ts` 的 diff。
- 实现方的数：检查链退出 1，单测 4290 里红 2 条（下面第 3 条）；svelte-check 与三个 tsc 0 错误。拔线 u1–u8 都红。
- 回源：`ModUtils.cs:51-88` 的 `CheckCompatibleSet` 先查同类型的重复，再查互斥（下面第 2 条用到）。

**裁定**
1. **接受**：`attachFailMods` 的挂法与顺序、SD 用 `SliderTailHit` 认滑条尾、PF 的最低判定现算（mania 长条身体与官方的 `MinResult` 不同，实现方逐类推出对 PF 的结果相同，单测钉住两种 type）、点击路径收成 `toggleModInGroups` 一份、面板顺序与经典热键、`MOD_RANKED` 三项、改过的精确断言（报告第 3 节逐条列了）。
2. **选中列表的顺序与官方不同**（实现方未核项 i，leader 读码查明）：
   - 官方点一个 mod 时，`UserModSelectOverlay.ComputeNewModsFromSelection` 从面板顺序的候选列表出发，把新加的那个当作重复项移除，再放到末尾（`ModUtils.cs:56-70` 的重复检查）。所以加入后的顺序是「其余按面板顺序，新加的在最后」，移除后是纯面板顺序。
   - 本仓 `activeMods` 一直按点击先后排，移除后保留原来的先后。
   - 只在 NF 与 EZ 同开时看得出来：官方 EZ 排在 NF 前面时，EZ 先扣命、回满血，HP 条会回满两次。例：先点 NF、再点 EZ、最后点 HR，官方是 EZ 在前，本仓是 NF 在前。（这个例子错了：EZ 与 HR 互斥，点 HR 会把 EZ 去掉。更正见「22e-2b 审查」。）
   - 进 22e-2b：选中列表的顺序照官方。先普查读 `acronyms` 先后的地方（成绩、回放、底栏的 mod 显示一类），写清每处变不变。
3. **检查链红的两条，进 22e-2b**：
   - `oracle.test.mts:115` 的覆盖面要每个面板 mod 都有 oracle 行，NF、SD、PF 还没有。2b 在并入最新集成分支之后跑一次 oracle 补上。20c 也在改 oracle 的产物，先并进集成分支的那一方之后，另一方重跑。
   - `scoreMaxCombo.test.mts:116` 的 mod 清单从 18 个改成 21 个，下面那组「每个 mod 的 maxCombo 与无 mod 相同」会自动把 NF、SD、PF 算进去。
4. **mania 的 AC 没有按序号给的键**：官方 mania 加难那一栏是 HR、SD、PF、DT、NC、FI、HD、CO、FL、AC，十块面板、九个键（`SequentialModHotkeyHandler.cs` 的 A–L），官方的 AC 同样拿不到键。本仓与官方一致，不改。osu 那一栏官方还有 TC、BL、ST，本仓没有，AC 的键位本来就与官方不同，不在本票。
5. 报告第 5 节：`24b-challenge-mods.spec.ts` 里没有 AC 与 NF 的断言。22e-3 的端到端补上（E6）。

## 22e-2b 派发（2026-10-29，leader）

- 21e 已并进集成分支（`d1cdcd47`）。集成分支 `80c3eb01` 已并进 `lane/22e`（合并提交 `45856fe0`，`OsuRuleset.ts`、`TaikoRuleset.ts` 自动合并）。合并态检查链：svelte-check 与三个 tsc 0 错误，单测 4494 条红 2 条，正是「22e-2a 审查」裁定 3 交给本段的那两条（oracle 覆盖面、`scoreMaxCombo` 的 mod 清单）。
- 照 [brief](../lane-reports-2026-10-01/22e-evidence/seg2b-brief.md) 做，haiku max，不开浏览器：失败即重开（裁定 2）、选中列表的顺序照官方（2a 审查裁定 2）、检查链两条。

## 22e-2b 审查（2026-10-29，leader）

实现方的报告写在返回文本里，证据入库在 [22e-evidence/seg2b/](../lane-reports-2026-10-01/22e-evidence/seg2b/)：两份普查笔记、四根拔线、oracle 的运行日志与新旧比对、官方源码副本、检查链（截断）。代码由 leader 按路径提交在 `lane/22e`（`6cc79aba`）。

**leader 复核**
- 直接：六份单测逐个重跑，`oracle` 243/243、`failMods` 26/26、`catalogue` 23/23、`challengeCatalogue` 23/23、`gameplayPlayState` 28/28、`scoreMaxCombo` 14/14；`difficulty.json` 的 diff 是 37 行加、1 行改（`jobCount` 246 → 282）；读了 `Gameplay.svelte` 与 `failMods.ts` 的 diff。
- 回源（`pinned-b11b274d`）：`Player.cs:988-1005`：选中的 mod 里有 `RestartOnFail` 为真的，就不起失败演出，下一帧先结算失败的成绩再 `Restart(true)`。`UserModSelectOverlay.cs:32-51` 从面板顺序的候选出发；新加的那个因为在候选里重复出现，被 `ModUtils.cs:51-89` 的重复检查判为无效，先移掉再追加到末尾。`ModEasy.cs:17`：EZ 与 HR 互斥。
- 实现方的数：拔线 m1–m4 都红；oracle 用官方工具重跑，校准全过，旧的 246 行逐字节不变，新增 36 行都是 NF、SD、PF 单开，星级与最大连击都等于同一夹具的无 mod 行；检查链退出 0，单测 4537 条全过（第一次 `tsc -p tsconfig.tests.json` 段错误退出 139，单独重跑 0，整链重跑 0）。

**裁定**
1. 失败即重开接受。状态机多一个 `restarting` 状态，效果是停循环音、发起重开，不出失败层、不放失败音效。偏离 1：状态机收一个布尔（`restartOnFail`），由 `Gameplay.svelte` 用选中的 mod 算出，与 `usesResumeGate` 同一写法。偏离 2：官方用 `Schedule` 推到下一帧再重开，本仓在失败那一帧同步发起；当帧的判定已经处理完，没有待处理的判定，看得到的结果相同。
2. 选中顺序接受。**例子更正**：「先 NF、再 EZ、最后 HR」不成立，EZ 与 HR 互斥，官方结果是 NF、HR。换成「先 NF、再 EZ、最后 HT」：官方是 EZ、NF、HT（第二步之后是 NF、EZ），本仓改前是 NF、EZ、HT，单测钉住了。
3. oracle 覆盖面：照官方工具重跑补齐，不手写期望值。工具缓存是 leader 从 `20i` 的工作树挪进 `22e` 的工作树的（避免再下载约 2 GB），记在 `<leader-scratch>/moves.txt`。
4. 22e-3（开浏览器）照实现方列的用例补端到端：PF 打出非最高判定立即重开、不出失败层与失败音效；SD 照旧失败；先 NF、再 EZ、再 HT 时底栏显示 `EZ NF HT`；回放里的 PF 不重开；mania 的 PF：Great 不失败，Good 及以下重开。另加 2a 审查第 5 条的 AC、NF 断言。排在浏览器队列里。

## 22e-3 brief（2026-10-30，leader）

[brief](../lane-reports-2026-10-01/22e-evidence/seg3-brief.md) 已写好：新 spec E1–E8。其中 E1–E7 是第一段设计的 E1–E6 加「22e-2b 审查」裁定 4 的几条，E8 是回放里的 PF 不重开。另有每条一根拔线、impeccable 视觉循环、九份回归。本票有意改动的断言（面板顺序、热键、互斥并集）造成的红单列给 leader。工作树已删，派发前 leader 从 `lane/22e` 重建，再并进集成分支。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `8dbc7db8`。验收全过：E1–E8 端到端 8/8、×3 24/24（37edab83）；基线跑（7d73e73b，不含 22e 的 src）8/8 红，作拔线即红证据；视觉三轮逐轮（osu! 1280×720、mania 4K 与悬停与 AC 互斥、osu! 1920×1080 与经典热键），无需改动；impeccable Gameplay.svelte []；npm run check 5851/5851（a5e48bc7）。回归九份由 leader 门禁跑。

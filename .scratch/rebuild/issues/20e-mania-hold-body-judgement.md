# 20e：mania 长条的身体与长条本身照官方各判一次（追加票）

**Status:** done

**阻塞于**：~~**27**~~（27-2 已于 2026-10-27 并进集成分支 `<pruned>`）、**46e**（只挡要做 5：那条 `todo` 单测在 46e 的分支上，46e 并入之后才进集成分支，所以要做 5 放到第二阶段；2026-10-27 补）。**性质**：功能 parity（判定的记账）。**起因**：46e 第一阶段 b 第四轮，实现方查出，leader 核实（2026-10-24，DEBTS **D277**；[报告](../lane-reports-2026-10-01/46-impeccable/46e/seg1b4-report.md)）。

## 现象

- 46e 的结算页有一行「判定次数 x / y」：x 是 `scoreResultCounts` 之和，y 是 `maximumResultCounts` 之和（46e 票面裁定 11）。通过且全部判完的局，应当 x = y。
- 本地 mania 的长条身体只在断开时发判定（ComboBreak）。满中时不发，只把 `bodyJudged` 置真：`src/modes/mania/ManiaRuleset.ts` 的 `judgeTailAndBody` 末尾那个 else 分支，类头注释写着「`HoldNoteBody` 命中（`IgnoreHit`）从不生成 `JudgementResult`」。
- 所以断过身体的通过局，x 比 y 多一次。46e 的单测驱动真实的 `ManiaRuleset`，读到 x = 3、y = 2（`src/screens/resultsBreakdown.test.mts`），结算页会显示「判定次数 3 / 2」。
- 长条本身（父物件）也不发判定。这一项 x、y 两边都缺，不破坏 x = y，但两边都比官方 `ScoreResultCounts` 的和少，每个长条少一次。
- 类头注释说不发 IgnoreHit「除了让调用序列看起来更像官方之外没有任何可观察效果」。46e 把 `scoreResultCounts` 之和显示出来之后，这句不再成立。

## 官方（leader 已核，`pinned-b11b274d`）

- **结构**：`osu.Game.Rulesets.Mania/Objects/HoldNote.cs:104-118` 嵌套头、尾、身体；`:126` 长条本身的判定是 `IgnoreJudgement`（满 IgnoreHit，最低 IgnoreMiss）。
- **身体**：`Judgements/HoldNoteBodyJudgement.cs:10-11` 满 IgnoreHit，最低 ComboBreak。`Objects/Drawables/DrawableHoldNoteBody.cs:24-32` 的 `TriggerResult(hit)` 只判一次：hit 为真时 `ApplyMaxResult`，否则 `ApplyMinResult`。
- **谁来触发**（`Objects/Drawables/DrawableHoldNote.cs`）：
  - `:278-293` 尾判完之后：尾命中，长条本身 `ApplyMaxResult`，否则 `MissForcefully`；身体还没判的，`Body.TriggerResult(Tail.IsHit)`。
  - `:338-360` 按住时松手：先 `Tail.UpdateResult()`，再 `Body.TriggerResult(Tail.IsHit)`。
- **都进计数**：`osu.Game/Rulesets/Scoring/ScoreProcessor.cs:247` 每个判定都加进 `ScoreResultCounts`；`:455-456` 满数取自模拟全中时的 `ScoreResultCounts`。
- **对分数、连击、HP 没有影响**：
  - `Scoring/ManiaHealthProcessor.cs:31-67` 只给 Miss / Meh / Ok / Good / Great / Perfect 算 HP，IgnoreHit、IgnoreMiss、ComboBreak 都是 0；`:18-25` 的 `ComputeDrainRate` 返回 0。
  - `osu.Game/Rulesets/Scoring/HitResult.cs` 的 `AffectsCombo`（`:183`）、`IsScorable`（`:328`）。
  - 身体与长条本身的判定窗都是 `HitWindows.Empty`（`HoldNoteBody.cs:20`、`HoldNote.cs:128`），所以不进 UR、平均偏差这类按判定窗过滤的统计。

## 要做

1. **身体满中时发一次 IgnoreHit**。时刻规则与现在的 ComboBreak 相同（尾判定的真实时刻），`hasHitWindows: false`。它进判定栈，倒回时可撤销（26 号票的不变量：判定栈每条都有自己的 undo，`bodyJudged` 不再靠尾判定的 undo 顺带复原）。
2. **长条本身在尾判完时发一次**：尾命中发 IgnoreHit，否则发 IgnoreMiss。时刻与尾判定相同，`hasHitWindows: false`，同样进判定栈。
   - 主动松手和被动到期两条路径都要发。
   - 先读官方这两条路径上三次判定的先后，照它排；排法和出处写进代码注释。
3. **现有判定的类型、时刻、先后一律不动**，包括头、尾、ComboBreak。新发的两种判定不影响分数、连击、HP。用现有的计分与 HP 单测证明这一点：数值一个不变。
   - **满数也要跟着改**（2026-10-27 leader 补）：`maximumResultCounts` 来自 `buildDescriptors()` 喂给 `applyBeatmap` 的全中模拟，那里现在只有头、尾两条（注释写着「`HoldNoteBody` 不参与模拟」）。照官方，每个长条在全中模拟里还要有身体与长条本身各一条，满数是 IgnoreHit，否则 y 照样比 x 少。
   - **HP 的模拟不受影响**：官方 `DrainingHealthProcessor.cs:137-141` 只排除奖励类判定，IgnoreHit 也会进 `healthIncreases`，但增量是 0（`ManiaHealthProcessor.cs:31-67`）；mania 的 `ComputeDrainRate` 返回 0（`:18-25`）。`CheckDefaultFailCondition` 不让 IgnoreHit 触发失败（`DrainingHealthProcessor.cs:145-149`）。~~所以本地 HP 模拟加不加这两条，数值都不变，用单测证明。~~ **这句不成立**（2026-10-27 第一阶段查出）：本地拟合的顶层物件由描述符派生，多两条就改了 `hpMultiplierNormal`。HP 模拟不收这两条，见「第一阶段审查」裁定 1。
4. **类头注释**里「从不生成 `JudgementResult`」那一条改成现在的做法，并写明为什么要发：结算页显示判定次数。
5. **46e 留下的待办单测**（`src/screens/resultsBreakdown.test.mts` 里标 `todo: 'D277 → 20e…'` 的那条）：去掉 `todo`，断体局 x = y。
6. **同类一并查**：四个 ruleset 各用一个覆盖全部物件类型的夹具，跑三种输入（全中、全不按、交错），读判完之后的 x 与 y。
   - 不能失败（失败之后的判定不计数）。用 NF，或者用本仓已有的不触发失败的办法；用了哪种写进报告。
   - 断言判完时 x = y。别的 ruleset 也有不对称的，在报告里列出来，leader 另开票，本票不改。

## 验收（直接证据）

- 单测：
  - 要做 1、2：发出的判定类型与条数；倒回到长条中间、尾之后各一次，再前进，计数与从零播放到同一时刻逐项相同。
  - 要做 3：计分、HP 的现有单测全过，数值不变。
  - 要做 5、6 的断言全过。
- 拔线（在 `mut-copy` 的副本里改，工作树源码不为变异而改）：
  - 身体满中不再发 IgnoreHit → 要做 5 的单测红；
  - 长条本身只在一条路径上发 → 要做 2 的单测红。
- 端到端：mania 的游玩、seek、回放 spec，加上 `tests/46e-results-structure.spec.ts`、`tests/results-screen.spec.ts`。完整清单由实现方 grep 出来写进报告，leader 审的时候核对。
- 检查链退出码 0。

## 不做

- 其余三个 ruleset 里同类的不对称，只查不改，见要做 6。
- 现有判定（头、尾、断体）的时刻与先后。27 号票刚定了被动判定取规范时刻，这里不动它。

## 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/20e-evidence/seg1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/20e-evidence/seg1/)。没入库的：实现方的 `official-*.cs.txt` 是参照树文件的拷贝，用 `git show pinned-b11b274d:<路径>` 看；两份重复的全量单测日志。代码提交在 `lane/20e`。

**leader 复核**
- 直接：在工作树里逐文件重跑单测，holdJudgements 11/11、judgementCountSymmetry 12/12、seek 7/7、ManiaRuleset 13/13、healthProcessor 32/32（TAP 在 `seg1/leader/`）。
- 直接：读 golden 对照（`seg1/golden-compare.txt`），48 项相同，差异只在 IgnoreHit、IgnoreMiss 两档的计数。
- 间接（读 diff）：
  - 三次判定的先后与上面「官方」一节一致：主动松手是尾、身体、长条本身；被动到期是尾、长条本身、身体。
  - `bodyBroken` 只在身体判定里写（`ManiaRuleset.ts:617`），撤销时复原（`:635`）。早松手时 `bodyJudged` 已经为真，尾判定不会再发身体的 IgnoreHit，所以不会清掉早松手留下的 `bodyBroken`。
  - 新判定不动连击。断连音按判定前后的连击值判（`SamplePlayer.ts:766-771`），不受影响；IgnoreMiss 不算命中，不进打击音；IgnoreHit 传空样本表，不发声。
  - mania 满连击的判据 `maniaAchievableCombo`（`src/scores/scoreMaxCombo.ts`）按物件数，不读判定数，不受影响。

**裁定**
1. **HP 模拟不收身体与长条本身的描述符：接受。** 要做 3 那句「加不加数值都不变」的前提错了。官方的身体与长条本身是长条的嵌套物件，拟合时只给它们加血，增量是 0，也不算顶层物件（`ManiaHealthProcessor.cs:23-25`、`LegacyDrainingHealthProcessor.cs:63-108`）。本地拟合的顶层物件由描述符派生，多两条描述符就多两个顶层物件，`recovery` 的分母跟着变（M5：golden 血量 0.9702 → 0.9992）。所以不收这两条，结果才与官方一致。要做 3 那句已划掉，指向这里。代价：mania 的 HP 处理器在模拟里数到的判定数（`maxHits`）比实际少，每个长条少两条。读 `maxHits` 的只有 taiko 的失败条件（`healthProcessor.ts:538`），mania 看不到；20g 传了真实顶层物件之后，HP 改回与计分同一份描述符。
2. **拟合的顶层物件数与官方不一致：确认是改动前就有的偏离，登记 D284，新开 [20g](20g-mania-hp-fit-top-level.md) 承接，本票不改。** 本地把长条的头、尾当两个瞬时顶层物件（`ManiaRuleset.ts:250` 不传 `topLevelObjects`）；官方一个长条是一个顶层物件，先扣它持续时长的血，再给嵌套物件加血。
3. **主动松手路径上三次判定的先后在结果里看不出来：接受。** 照官方写进代码注释。M6 只在被动路径的三条用例上红，原因在此。
4. **普查：接受。** mania 改动前 4 行不等，差额正是断体的 ComboBreak；改动后全等。osu、taiko、catch 改动前后都相等，不开票。普查脚本没有留下；`judgementCountSymmetry.test.mts` 是同一写法（`failVeto: () => false`，`:112`；断言没有失败，`:120`），留在仓库里，可以重跑。

**第二阶段**（46e 并入、leader 放行浏览器通道之后）
- 先做要做 5。
- `Gameplay.svelte:1080-1092` 的 `__owHitSoundLog` 每个判定事件记一条，长条现在多出两条空样本的记录。按条数断言的 spec 如果因此变红，先看它要测什么，再照官方改断言（官方的身体与长条本身不发声），逐条写进报告。

## 第二阶段审查与关票（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/20e-evidence/seg2-report.md)原样落盘，证据在 [seg2/](../lane-reports-2026-10-01/20e-evidence/seg2/)：27 个 spec 逐个跑的 JSON 与日志（`e2e/`）、单测逐文件读数与四根拔线的输出（`unit/`）、leader 的复核（`leader/`）。没入库的：实现方的全量单测日志（每份约 600 KB，只留末尾）、46e 视觉取证的截图（46e 的证据，本票不改画面）。代码由 leader 按路径提交在 `lane/20e`（`2f0422f`），并进集成分支 `e0f5b08`。

**leader 复核**
- 直接：在 20e 工作树里重跑 `src/screens/resultsBreakdown.test.mts`，16/16，todo 0（`seg2/leader/unit-resultsBreakdown-b63ccf1.txt`）。
- 直接：集成态（`e0f5b08`）检查链退出码 0，svelte-check 0 错误，单测 4132 条全过，todo 0（`seg2/leader/check-chain-b3b38f5.txt`）。46e、46f 关票时留下的那 1 条 todo 就是要做 5，至此清零。
- 直接：逐个读 27 份 JSON 的 `stats`：expected 合计 257，unexpected 0，flaky 0，skipped 2（`46e-results-structure` 的视觉取证，只在 `OW_46E_SHOTS` 下跑；实现方另设上单跑，2/2）。补跑的 `46f-icon-fonts` 8/8。27 份 GPU 记录的 LUID 都是 `0,86649`。
- 直接：四根拔线的输出逐份读过，读数与报告一致：
  - m1，实际侧身体满中不发 IgnoreHit：红 1/16，全中通过局；
  - m1b，满数侧不含身体：红 2/16，断体通过局与全中通过局；
  - m1c，身体一律不发：红 3/16；
  - m1ab，两侧都不含身体：红 1/16，只有断体通过局。
  - m1ab 的副本差异没写进 `stage2-mutation-diffs.txt`，只有输出。
- 间接：`__owHitSoundLog` 的条数，实现方逐处核过读它的 spec（19c 只收带采样名的事件，39b 只点圆圈），这次 27 个 spec 都没变红。

**裁定**
1. **验收「身体满中不再发 IgnoreHit → 要做 5 的单测红」，按字面做不到：前提是 leader 写错的。** 要做 5 是断体局，身体的实际判定是 ComboBreak，不经过满中那条路径，所以 m1 只让全中通过局红。断体局的 x = y 靠满数侧的身体 IgnoreHit 把守，m1b、m1ab 都让要做 5 红。m1ab 还说明：两侧同时拔时，全中用例看不出来（x、y 少同一个身体），只有要做 5 抓得住。两条用例合起来，身体判定的实际侧与满数侧各有一根会红的拔线，验收的用意满足。
3. **`tests/results-screen.spec.ts` 头注释过时**：写着「只写不跑、接线尚未落地」，但这份 spec 现在跑、而且过。不在本票范围，登记 **D293 → 46g**，46g 第二阶段要跑这份 spec 做回归，顺手改注释。
4. **工区外写入：不是本批写的。** 实现方列出的全局 npm 缓存 `_logs`（2026-10-27T17:51:47Z 两份），leader 用遮罩工具读了 argv 与 cwd：是本机其他程序写的，不是本批写的（查 `@anthropic-ai/claude-code`、`@openai/codex` 的版本，`npm view … version`）。系统临时目录里的 `dd_BackgroundDownload_*` 等，名字不像本批的工具产物，来源没核实。都没删。

**关票**：要做 1–6 与验收全部满足（拔线按裁定 1 的分工）。D277 核销。`ManiaRuleset.ts` 交给 20g（README「文件归属」）。

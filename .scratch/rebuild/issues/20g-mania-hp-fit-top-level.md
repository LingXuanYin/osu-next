# 20g：mania 的 HP 拟合照官方，一个长条算一个顶层物件（追加票）

**Status:** done

**阻塞于**：**20e**（同改 `src/modes/mania/ManiaRuleset.ts`）。与 20f 也改同一文件，两张不并行，先后由 leader 排。**性质**：数值 parity（HP）。**起因**：20e 第一阶段实现方查出，leader 读官方源码核实（2026-10-27，DEBTS **D284**；20e 票面「第一阶段审查」裁定 2）。

## 现象

- `ManiaRuleset.loadBeatmap` 调 `healthProcessor.applyBeatmap` 时不传 `topLevelObjects`（20e 之后在 `:250`）。
- `LegacyDrainingHealthProcessor.applyBeatmap`（`src/scoring/healthProcessor.ts`）于是把每条描述符当成一个起止相同、没有嵌套的顶层物件。那里的注释（`:645-660`）写明这是近似，调用方可以传真实值。osu、catch 已经传了（`OsuRuleset.ts:639-646`、`CatchRuleset.ts:245`），mania 没有。
- 所以 mania 的长条在拟合里是头、尾两个瞬时物件，与官方有两处不同：
  - 顶层物件数：每个长条本地算两个，官方算一个。`recovery` 除以这个数。
  - 扣血与加血的先后：本地是头加血、扣头到尾那段的血、尾加血；官方先扣完长条整段的血，再给头、尾加血。最低血量与 overkill 的检查因此读到不同的值。
- 拟合的副产品 `hpMultiplierNormal` 乘在 mania 每次 Good、Great、Perfect 的加血上（本地 `ManiaHealthProcessor.legacyHealthIncreaseForResult`，官方 `ManiaHealthProcessor.cs:63`），所以 mania 的加血量与官方不同。
- 拟合对顶层物件数很敏感。20e 的探针给每个长条再加两个顶层物件，100 份随机谱面里 80 份的 `hpMultiplierNormal` 变了，例如 7.32 → 11.00（[probe-hp-topLevel.txt](../lane-reports-2026-10-01/20e-evidence/seg1/probe-hp-topLevel.txt)）。
- 20e 为了不改拟合，HP 的判定模拟不收身体与长条本身的描述符，HP 处理器的 `maxHits` 因此比实际判定数少（20e 票面「第一阶段审查」裁定 1）。

## 官方（leader 已核，`pinned-b11b274d`）

- `osu.Game.Rulesets.Mania/Scoring/ManiaHealthProcessor.cs`：
  - `:14-21`：`ComputeDrainRate` 调基类只为算出 `HpMultiplierNormal`，返回 0；
  - `:23`：顶层物件是 `Beatmap.HitObjects`，即音符与长条；`:25`：嵌套物件是 `NestedHitObjects`；
  - `:27-63`：加血表，正的增量乘 `HpMultiplierNormal`。
- `osu.Game/Rulesets/Scoring/LegacyDrainingHealthProcessor.cs:63-108`，对每个顶层物件依次：
  1. 跳过休息段（`:67-74`）；
  2. 扣它与上一个物件之间空档的血（`:76`），`lastTime` 记成它的结束时间（`:78`）；
  3. 血量不高于 `lowestHpEver` 时，这一轮失败（`:80-89`）；
  4. 扣它自身持续时长的血，记下 overkill（`:91-93`）；
  5. 给每个嵌套物件加血（`:95-96`）；
  6. 检查 overkill（`:100-106`）；
  7. 给它自己加血（`:108`）。

  `:122`：`recovery` 除以顶层物件数。
- 先后：`osu.Game/Beatmaps/BeatmapConverter.cs:73` 把顶层物件按开始时间稳定排序；`osu.Game/Rulesets/Objects/HitObject.cs:130` 把嵌套物件按开始时间排序。
- 长条的嵌套物件是头、尾、身体（`osu.Game.Rulesets.Mania/Objects/HoldNote.cs:104-118`）。满结果：头、尾都是 Perfect，身体是 IgnoreHit；长条本身也是 IgnoreHit（`:126`）。IgnoreHit 在加血表里是 0，所以嵌套物件之间的先后不影响数值。
- 判定模拟：官方 `ApplyBeatmap` 对每个物件（含嵌套）都按满结果判一次，身体与长条本身也在内。
- 测试向量：`osu.Game.Rulesets.Mania.Tests/ManiaHealthProcessorTest.cs` 只测掉血率恒为 0，以及五类物件判最低、最高结果后会不会失败，没有 `HpMultiplierNormal` 的数值。

## 要做

1. `ManiaRuleset.loadBeatmap` 给 `healthProcessor.applyBeatmap` 传 `topLevelObjects`，用 `healthProcessor.ts` 现有的 `LegacyDrainObject`：
   - 音符：起止都是它的时刻，满结果 Perfect，没有嵌套；
   - 长条：起止是头、尾的时刻，满结果 IgnoreHit，嵌套满结果是头 Perfect、尾 Perfect、身体 IgnoreHit；
   - 按开始时间稳定排序，同一时刻保持谱面里的先后。
2. 传了 `topLevelObjects` 之后，拟合不再从描述符派生。HP 的判定模拟改回与计分同一份描述符（含身体与长条本身，即 20e 的 `withHoldAux: true`），与官方的判定模拟一致，`maxHits` 等于实际判定数。
3. 只改 mania 的调用点。要改 `src/scoring/` 才做得到时，先停下来报给 leader。
4. 动手前在参照树里找有没有 `HpMultiplierNormal` 或 `LegacyDrainingHealthProcessor` 的数值向量（`git -C "$OW_REF_ROOT/osu" grep -n -E 'HpMultiplierNormal|LegacyDrainingHealthProcessor' pinned-b11b274d -- '*Tests*'`）。有就照它写单测；没有就在报告里写明，验收按下一节。

## 验收

- 单测：
  - 接线：音符 + 长条的谱面，传给 HP 处理器的顶层物件逐个核对个数、起止、满结果与嵌套满结果。
  - 拟合：同一份谱面，`hpMultiplierNormal` 等于在测试里照官方结构手写顶层物件、直接喂给 `ManiaHealthProcessor` 得到的值，且与改动前（每条描述符一个顶层物件）不同。只有长条的谱面也测一次。
  - `maxHits`：等于这局实际发出的判定数。
  - 现有单测里随之改变的期望值（例如 20e 的 golden 血量 0.9702…），逐个列出改动前后的值与原因，不能只改数字。
- 拔线（在 `mut-copy` 的副本里改，工作树源码不为变异而改）：
  - 不传 `topLevelObjects` → 接线与拟合两条单测红；
  - 长条只给头、不给尾的嵌套满结果 → 拟合单测红；
  - HP 的判定模拟改回不收身体与长条本身 → `maxHits` 单测红。
- 端到端：mania 里读血量或失败的 spec。完整清单由实现方 grep 出来写进报告，leader 审的时候核对。
- 检查链退出码 0。

## 不做

- `src/scoring/` 里拟合的循环本身：它与官方逐行对应，osu、catch 已经在用。
- 其余三个 ruleset 的 HP。

## 第一阶段审查（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/20g-evidence/seg1-report.md)与[修复轮报告](../lane-reports-2026-10-01/20g-evidence/seg1-fix1-report.md)原样落盘，证据在 [seg1/](../lane-reports-2026-10-01/20g-evidence/seg1/)。换构造之前的 r2、r3 两批读数已作废，没有入库。代码提交在 `lane/20g`（`d57511e`）。

**leader 复核**
- 直接：在工作树里逐文件重跑单测，hpTopLevel 8/8、holdJudgements 11/11、seek 7/7、ManiaRuleset 13/13、judgementCountSymmetry 12/12、healthProcessor 32/32（TAP 在 `seg1/leader/`）。
- 间接（读 diff）：顶层物件照票面构造。按开始时间稳定排序，同一时刻保持 `beatmap.hitObjects` 的先后（`loadBeatmap` 按谱面顺序建 `objects`），与官方 `BeatmapConverter.cs:73` 的稳定排序一致。

**结论：接受。**
- golden 谱面的拟合系数 6.689 → 4.493，血量 0.9702… → 0.9504…。实现方用独立公式回放判定序列，新旧两个值都逐位对上（`seg1/probe-golden-hp.out.txt`）。方向也对：顶层物件少了，每个物件分到的 `recovery` 多，满足条件所需的系数就小。
- 参照树里没有 `HpMultiplierNormal` 的数值向量（grep 无输出）。拟合按上面「验收」验：照官方结构手写顶层物件喂给处理器，与接线后的值相等。
- 修复轮（leader 加的两条）：
  - 休息段也传给拟合：官方 `LegacyDrainingHealthProcessor.cs:67-74` 读 `Beatmap.Breaks`。实现方造了一份照编辑器规则合规的谱面（`EditorBeatmapProcessor.cs:70-95`、`BreakPeriod.cs:9-31`），休息段确实改了系数（4.5378 → 4.4929），离阈值的余量远大于浮点误差，断言进了单测。
  - 删掉 `withHoldAux`：计分与 HP 收同一份描述符，HP 的 `maxHits` 等于实际判定数（20e 裁定 1 留下的代价就此消掉）。
- 拔线 M1–M4 全红。
- D284 等第二阶段端到端过了再核销。

**第二阶段**：端到端回归，清单见报告第 5 节：核心是 `gameplay-real-input`，另有 8 个只查游玩屏就绪的 spec。排在 20e 第二阶段之后（`lane/20g` 含 20e 的代码）。

## 第二阶段审查与关票（2026-10-27，leader）

[报告](../lane-reports-2026-10-01/20g-evidence/seg2-report.md)原样落盘，证据在 [seg2/](../lane-reports-2026-10-01/20g-evidence/seg2/)：27 个 spec 逐个跑的 JSON、日志与 GPU 记录（`e2e/`），合并后逐文件重跑的单测（`unit/`），检查链首尾，驱动与汇总脚本。这一段没有改代码，`lane/20g` 仍是 `0e18cc9`，并进集成分支 `5b1b748`。

**leader 复核**
- 直接：逐个读 27 份 JSON 的 `stats`：expected 合计 257，unexpected 0，flaky 0，skipped 2，读数在 `seg2/leader-json-counts.txt`。skip 的两条是 46e 的视觉取证，只在设了 `OW_46E_SHOTS` 时跑，与 20e 那次相同。27 份 GPU 记录的 LUID 都是 `0,86649`。
- 直接：集成态（`5b1b748`）检查链退出码 0，svelte-check 0 错误，单测 4140 条全过、todo 0（`seg2/leader/check-chain-27a3f19.txt`）。
- 间接：实现方逐文件对照了 20e 第二阶段同一批 spec 的 JSON，27/27 计数相同。

**裁定**
1. **端到端回归：接受。** 这批 spec 里没有读 mania 血量数值的断言，所以端到端只证明没有回归。HP 拟合本身由第一阶段的单测与拔线证明（「第一阶段审查」）。
2. **第一阶段报告第 5 节的归类，实现方订正一处：接受。** `22h4-mania-exclusion` 不进游玩屏，只在选歌页的 mod 面板里点芯片，不算「只查游玩屏就绪」。逐个核过、真的跑了 mania 游玩屏的有 7 个：16c、19c、22d、22h4-flashlight、22h4-silver-rank、39b、gameplay-four-modes。另外 22h4-mania-cover 也进了。

**关票**：要做 1–4 与验收全部满足。D284 核销。`ManiaRuleset.ts` 交给 20f（README「文件归属」）。

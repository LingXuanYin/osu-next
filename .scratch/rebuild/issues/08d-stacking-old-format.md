# 08d：osu 的堆叠照官方区分谱面格式版本，版本 < 6 走旧算法（追加票）

**Status:** done

**阻塞**：无（08c 已并入，同改 `src/beatmap/stacking.ts`）。**文件**：`src/beatmap/stacking.ts`，加单测；要用 diffcalc-oracle 出 golden。
**性质**：数值 parity 缺口。**起因**：DEBTS **D360**（2026-10-30 08c 的实现方查出，leader 回源核实）。

## 现象

- 官方 `OsuBeatmapProcessor.ApplyStacking`：`BeatmapVersion >= 6` 走 `applyStacking`，否则走 `applyStackingOld`（`osu.Game.Rulesets.Osu/Beatmaps/OsuBeatmapProcessor.cs:52-66`）。
- 本仓 `src/beatmap/stacking.ts` 只实现了前者（文件头写着「format version >= 6」），版本 < 6 的谱面也按新算法堆叠。
- 旧算法（`:224-266`）与新算法的差别：
  - 正序遍历，不是倒序；
  - 滑条末端用 `Position + Path.PositionAt(1)`，**不看来回次数**，总取路径终点；
  - 叠在滑条末端的物件逐个往右下推（`sliderStack` 递增）；
  - 内层用 `StartTime`，不用 `EndTime`（官方注释解释了为什么）。
- 本仓解析器已经读出格式版本（`Beatmap.formatVersion`）。
- 仓库里唯一的旧版本夹具 `src/beatmap/fixtures/legacy-decoder/beatmap-version-4.osu` 没有物件，测不到堆叠。

## 要做

1. `computeStacking` 按 `formatVersion` 分两路，版本 < 6 照 `applyStackingOld` 逐行移植。`calculateStackThreshold` 与新算法共用（官方也共用）。
2. `stacking.test.mts` 文件头 `:5-15` 写的「分支与官方逐行一致」改成照实说：两种算法各对应官方哪个方法。
3. 写一份格式版本 5 的自写夹具，覆盖：圆叠圆、圆叠在滑条末端、来回偶数次的滑条（旧算法仍取路径终点，新算法取起点）、超出堆叠时间阈值的情况。

## 验收

- golden：这份夹具加进 diffcalc-oracle 默认的 osu 可玩谱面作业清单（不带 mod 与带 HR 各一个作业），产出的 `playable-osu.json` 里已有的作业逐个不变，只多出新作业。
  - 本仓 `computeStacking` 的 `stackHeight` 逐个比对，要相等。
  - 难度物件模型的堆叠后位置与官方比对，容差照 08c：套 `Math.fround` 后逐位相等。官方默认产出没有堆叠后的坐标，用 `x`、`y`、`stackHeight` 与半径照官方的 `StackOffset` 算出来。
- 同一份夹具把版本行改成 v6 也加进作业清单，得到的高度与 v5 不同（证明夹具对两种算法有区分力）。
- 拔线：
  - 版本 < 6 也走新算法，v5 那条要红；
  - 旧算法的滑条末端改成看来回次数，偶数次滑条那条要红。
- 星级 golden 仍全过，`npm run check` 退出 0。
- 档位 haiku max，一段，不开浏览器。oracle 照 README 跑，NuGet 包目录用 `OW_ORACLE_NUGET_DIR` 复用主仓那份；跑完删掉本道 `.tmp/diffcalc-oracle/` 下的构建产物，省磁盘。

## 审查与关票（2026-10-30，leader）

**代码**：leader 按路径提交在 `lane/08d`（`8f5c68bb`），并进集成分支 `3e5846b6`。证据入库在 [08d-evidence/seg1/](../lane-reports-2026-10-01/08d-evidence/seg1/)。
- `src/beatmap/stacking.ts`：`computeStacking` 按 `formatVersion` 分两路。
  - 版本 < 6 走新增的 `applyStackingOld`，照官方逐行移植：正序；滑条末端取路径终点（`pathEndPos`），不看来回次数；往右下推；内层比 `StartTime`；不跳过转盘。
  - `calculateStackThreshold` 两路共用。
- `stacking.test.mts` 文件头改成照实说，并加一条 v5 / v6 对照用例。
- 新单测：`stackingOracle08d.test.mts`（5 条）、`stackedPositionOracle08d.test.mts`（4 条，套 `Math.fround` 逐位比较）。
- 夹具 `src/difficulty/osu/fixtures/ow-old-stack-v5.osu`、`ow-old-stack-v6.osu`：26 个物件，正文相同，只差版本行。
- 两份夹具进了 oracle 默认作业；README「自造夹具」下加了一节，没有删改别处。

**leader 核过的**
- 读了 `stacking.ts` 的 diff，对照官方 `OsuBeatmapProcessor.cs:224-266` 逐条看：跳过条件、扫描窗口、两种距离判断、`sliderStack`。
- oracle 重跑后已有作业逐个不变（leader 另写脚本按 `fixture + mods` 配对，深比较 HEAD 版与新版）：
  - `difficulty.json` 246/246 相同，新增 44 行；
  - `playable-osu.json` 15/15 相同，新增 6 行；
  - 新增的行只来自两份新夹具。
- 两份夹具的正文逐字相同（`diff` 第 2 行起）。
- 逐文件重跑：
  - `stackingOracle08d` 5/5、`stackedPositionOracle08d` 4/4、`stacking` 7/7；
  - 08c 的两份 oracle 比对 8/8；
  - `difficulty/oracle` 257/257、`oraclePlayable` 49/49。
- 实现方的数（没逐条重跑）：
  - 校准全过；
  - v5 与 v6 在第 7–10、19 个物件上高度不同；
  - 拔线 M1–M3 都红。M3（内层改比 `EndTime`）只有 oracle 作业抓得到，内联用例抓不到。
- 合并态（`3e5846b6`）的检查链结果见 [close/check.txt](../lane-reports-2026-10-01/08d-evidence/close/check.txt)。

**实现方查出、leader 核实的一处**：`src/difficulty/osu/objectModel.ts:124` 的 `stackOffsetOf` 乘的是 double 的 `-6.4`。
- 官方是 `StackHeight * Scale * -6.4f`，float32 相乘（`OsuHitObject.cs:92`）。
- 本仓 `Math.fround(fround(h × scale) × -6.4)` 与 `fround(… × fround(-6.4))` 在 606 组乘积里有 110 组差 1 ulp（`fround-check.txt`）。
- 现有四个 oracle 作业里没有撞上。
- 登记 **D361**，承接方 **12c**（同是 osu 难度这一侧的 float32 parity，12c 本来就要重跑 oracle）。
- 游玩渲染那边的 `OsuRuleset.ts:94` 只用来摆画面，不算数值 parity，不改。

**DEBTS**：承接方是本票的只有 D360，核销。

# 08d：osu 的堆叠照官方区分谱面格式版本，版本 < 6 走旧算法（追加票）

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

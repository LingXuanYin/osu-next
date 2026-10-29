# 09b：音频偏移：全局值 + 建议值 + 节拍器敲击向导（追加票）

**阻塞于**：**32c**（设置页抽屉的音频分区，同改 `SettingsScreen.svelte`，必须串行）；**29 已关**（本地成绩里要有命中误差——开工时先确认它从哪来）。
**性质**：功能补漏（功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 341、342、369、370、371、372、520 从未开票。Q9 裁定。

## 现象

- **播放偏移的管道在，零调用方**：`src/engine/AudioClock.ts:246` 的 `setUserOffsetMs(ms)` 与 `:250` 的 `userOffsetMs` getter 都在，文件头注释写着「设置校准向导/设置页写入的全局偏移。不分谱面/曲目集，全站只有这一个值」——**全仓没有调用方**，所以用户偏移恒为 0。
- **设置里没有音频偏移项**，没有节拍器敲击向导，没有「按近期命中误差算建议偏移 + 手动采纳」，也没有历史散点。
- DEBTS 和任何票面都没有一行提到这些故事。
- **谱面级偏移已被 Q9 裁掉**（`spec.md:1856`），只做一个全局值（故事 372）。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Overlays/Settings/Sections/Audio/OffsetSettings.cs`：音频设置分区里偏移项的位置与顺序。
   - `osu.Game/Overlays/Settings/Sections/Audio/AudioOffsetAdjustControl.cs`：控件形态——当前值、调整步进、重置按钮、**建议值怎么展示、采纳按钮的语义**（故事 371：必须手动点一次）。
   - `osu.Game/Screens/Utility/LatencyCertifierScreen.cs`：**独立的顶屏向导**（已核实它在 `Screens/Utility/` 下，是独立屏，不是弹窗——这与 `restart-2026-09/issues/25-*.md` 的裁定五「历史统计 + 一键采纳做成设置页内的控件；节拍器向导做成从设置进入的独立屏」一致）。
     - 覆盖：节拍器怎么发、敲击怎么判定「准」、多少次敲击后给结果、算法是什么（均值？去掉离群的均值？）、结果怎么回填。
   - `osu.Game/Screens/Play/PlayerSettings/BeatmapOffsetControl.cs`：**建议偏移由命中误差统计得出**的那套算法（平均误差？中位数？样本筛选？），以及历史散点的形态。**谱面级那一半不做**（Q9），只借它的算法。
2. **实现**：
   - 全局偏移设置键 + `AudioClock.setUserOffsetMs` 接上调用方；
   - 设置页音频分区的偏移控件（当前值 + 建议值 + 采纳按钮）；
   - 独立向导屏（从设置进入）；
   - **建议值的来源**：近期几局真实游玩（不受计时类 mod 干扰、样本量足够）的命中误差滚动平均——开工时先确认命中误差从哪里取（29 号票的本地成绩里有没有？还是得从回放重算？plan.tsv 的 filenote 点名「需先确认回放重算是否可得」）；
   - 历史散点图。
3. **绝不自动生效**：故事 371 明确要求必须手动点一次。
4. **音源**：向导的节拍器复用 `src/mods/metronome.ts` 的合成音源，不新写一份。

## 验收条件

1. 规则表逐条带出处，含建议值的采样与筛选规则。
2. 单测：向导的判定算法在已知敲击序列上给出已知结果；建议偏移的滚动平均在已知误差序列上等于手算值；「样本不足不给建议」的边界。
3. 🔴 **端到端从真实入口**（设置页 → 音频分区）：
   - 改全局偏移后，读 `AudioClock` 的实际输出偏移跟着变（读真实状态）；拔线必须红。
   - 从设置进入向导屏、敲 N 次、得到一个偏移值、确认后回填到设置里（走完整往返）；拔线必须红。
   - **建议值出现后，不改设置页的值，直接开局游玩，读实际偏移仍是旧值**（证明没有自动生效）；拔线（让它自动生效）必须红。
4. 回归：`tests/gameplay-rate-wiring.spec.ts`、`tests/32b-settings-reach-game.spec.ts`、09 号票的时钟单测；`npm run check` 退出 0。
5. 视觉循环 ≥3 轮：偏移控件、向导屏、散点图。

## 红线 / 约束

- port 块：**42520**。
- `src/settings/SettingsScreen.svelte` 排在 32c 之后串行。
- **素材边界**：节拍器音源是自写合成的 16-bit PCM WAV（`CLAUDE.md`），不得引用官方音效名。

## 第一阶段派发（2026-10-29，leader）

- 只读，不开浏览器，haiku max；借 leader 的工作树，笔记写在 `.tmp/09b/`。[brief](../lane-reports-2026-10-01/09b-evidence/seg1-brief.md)。
- 阻塞改写：32c 已关；设置页的分区与搜索正在 **32d** 照官方重排（`lane/32d`），本票改 `SettingsScreen.svelte`、`settingsSearch.ts` 的那一段排在 32d 并入之后。
- 票面「要建什么」第 1 条把 `osu.Game/Screens/Utility/LatencyCertifierScreen.cs` 当成节拍器敲击向导，这一点没核过。第一阶段先核它是什么；官方没有敲击向导的话，向导照 spec 故事 341、369、520 设计，并写明哪些是推的。
- 建议值的统计在官方是 `osu.Game/Configuration/SessionAverageHitErrorTracker.cs`，票面没点名，补进规则表。

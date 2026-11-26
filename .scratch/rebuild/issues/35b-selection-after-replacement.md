# 35b：重导入替换后，选歌页的选中项要重新取（追加票）

**Status:** done

**阻塞于**：05b（`src/screens/SongSelect.svelte` 在 05b 手上；05b 提交后开工）。
**状态**：✅ 2026-10-04 完成（证据见 `.scratch/DEBTS.md` D14；转出 35c / D51）。
**性质**：功能正确性修复（用户可达）。**起因**：02b 第 3 次终态核实（opus，2026-09-23）在查 `local-scores` 用例的竞态时
实测到，见 `.tmp/02b-report.md`「终态核实（第 3 次）」。欠账登记 `.scratch/DEBTS.md` D14。

## 现状（核实方实测，开工第一步对着当前树复核）

先在选歌页选中某谱面集的一个难度，再导入**同一谱面集的替换版**（35 号票的重导入替换）：导入完成后
- 详情面板仍指向**已被删除**的旧难度；

根因：列表 `refresh()` 之后不重新绑定 `selected`。

## 官方怎么做（参照树逐行复核后再动手）

`pinned-b11b274d:osu.Game/Screens/Select/SongSelect.cs` 约 588–620 行 `ensureGlobalBeatmapValid`：谱面库变化后重新取当前选中项；
选中项已失效时按官方规则回落。**回落规则只认源码**（选同集新版本的对应难度？还是随机？写进报告并给行号）。

## 验收条件

1. 既有 `local-scores` / `library-management` spec 保持绿。
2. `npm run check` 退出 0。

## 2026-10-04 关票说明（leader）

- **证据**：见 `.scratch/DEBTS.md` D14（云端修复前红 / 修复后绿 / 拔线 M1–M3 按预期红，回归 2 份绿，提交树 `npm run check` EXIT=0）。
  官方规则出处已由 leader 与 advisor 各自独立复核：钉住的提交上 `MainMenu.cs:486` 推的是 `Screens/Select/SoloSongSelect`，
  `SelectV2/` 目录不存在，所以 `Screens/Select/SongSelect.cs:588-640` 与 `BeatmapCarousel.cs:240-290` 就是在用的行为。
- **两个已知、不登记欠账的空白及理由**：
  1. **「切到新版本后预览照常播放」没有断言**：`select` 分支走的是 `selectRow`——与点击同一条路径——所以预览行为是**按构造继承**的；
     `keep` 分支只是重新赋值、身份不变，不重启预览，这也正是期望行为。音频不在本票验收条件里。
  2. **「导入进行中玩家点了旧行」没有端到端用例**：重新取选中项发生在 `await tick()` 之后、读的是那一刻的 `selected`，
     所以玩家中途的点击会被尊重而不是被覆盖；这是代码层面的论证，本票验收条件不含该竞态。
- **转出**：35c / D51（隐藏、删除、空选随机、随机抽取单位、单结果自动选——五处都在本票范围之外）。

# 46g：结算页剩下的官方观感缺口（追加票）

**阻塞于**：**46e**（同改 `src/screens/Results.svelte`）。**性质**：观感 parity。**起因**：46e 第二阶段的视觉循环里实现方查出，leader 读官方源码核实（2026-10-27，DEBTS **D286**、**D287**、**D288**；46e 票面「第二阶段审查」）。

## 现象与官方（leader 已核，`pinned-b11b274d`）

1. **计时直方图的空桶**（D286）
   - 本地：计数为 0 的桶画成整格宽、1 px 高的绿线（46e 第二阶段报告第 6 节）。
   - 官方 `osu.Game/Screens/Ranking/Statistics/HitEventTimingDistributionGraph.cs`：
     - 空桶画一个灰点，正中那一桶是白色（`:258-271`）；
     - 每根柱子最矮也有图高的 2%（`minimum_height = 0.02f`，`:213`；`heightForValue`，`:351-353`）；
     - 柱子是圆角的 `Circle`（`:245-251`）。
2. **评级字母的出场动画**（D287）
   - 本地：没有。
   - 官方 `osu.Game/Screens/Ranking/Expanded/Accuracy/RankText.cs` 的 `Appear()`（`:100-135`），由 `AccuracyCircle.cs:320` 在准确率圈的动画之后调用：
     - A 以下：从上方 20 落下，200 ms，OutBounce（`:106-108`）；D 及以下在 700 ms 后再转 5°、下移 3，150 ms，In（`:110-115`）；200 ms 淡入，OutQuint（`:117`）。
     - A 及以上：等级色的闪光层（同一个字母，模糊 35、放大 1.8、加法混合，`:73-96`）从 1 淡出：X 及以上 3000 ms、线性，其余 1200 ms、OutQuint（`:121`、`:126-134`）。
     - S 及以上：字母从 1.05 缩回 1，3000 ms，OutQuint（`:123-124`）。
     - X 及以上：另有一层白色大光晕（150 见方的白块，模糊 85，加法混合，`:54-72`）800 ms 淡出，OutQuint（`:129`）。
3. **滚动条**（D288）
   - 本地：结算页的滚动区没设滚动条样式，Windows 上的真 Chrome 露出浏览器默认的滚动条（无头截图里看不到）。选歌页、排行榜各自设了样式（`SongSelect.svelte` 的 `scrollbar-width: thin`，`LeaderboardPanel.svelte` 隐藏）。
   - 官方 `osu.Game/Graphics/Containers/OsuScrollContainer.cs` 的 `OsuScrollbar`（`:88-127`）：圆角 5、两侧留 3 的细条，平时 `Gray8`，悬停 `GrayF`，拖动时高亮色。

## 要做

1. 三项照官方实现，参数照官方；颜色用本仓的令牌，不抄官方色值（`CLAUDE.md`「素材版权边界」里的设计规则）。
2. 滚动条：先列出本仓所有可滚动区域，各自现在是什么样；结算页照官方改，其余不一致的写进报告，由 leader 定是否一并改。
3. 动效遵守 `prefers-reduced-motion`，照本仓现有的做法（46b 的约定）。

## 验收

- 端到端从真实入口进结算页：
  - 空桶：读空桶的颜色、高度与形状；
  - 出场动画：A 以下、A、S、X 四档各一局，在几个时刻读字母的位移、旋转、缩放与闪光层的不透明度，对照官方曲线；
  - 滚动条：读计算样式。
- 视觉循环 ≥ 3 轮，1280×720 与 1920×1080，亲眼看 PNG。
- 拔线（在 `mut-copy` 的副本里改）：每项各一根，对应的断言必须红。
- 检查链退出码 0。

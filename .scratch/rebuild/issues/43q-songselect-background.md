# 43q：选歌页背景：模糊、按住揭示、面板缩略图（追加票）

**阻塞于**：**43g 已关**，无未关的阻塞票；但 `SongSelect.svelte` 排在 43 系列串行链末尾。
**性质**：功能 parity（观感 + 功能）。**起因**：45 号对账（2026-10-14）查出 spec 故事 212、217、486 从未开票。

## 现象

- **SongSelect 不渲染任何谱面背景**：`src/screens/SongSelect.svelte:13` 的头注释自陈「**仍未搬**的只有稿子的舞台外壳（`.ss-stage` 固定 1280×780 画布 + **背景大图揭示动效**）与谱面集两级轮播」。
- 现在只把 `backgroundBytes` 往游玩屏幕传（`SongSelect.svelte` 的 `onStart` / `onWatch` payload），选歌页自己不显示。
- **37 号票只管游玩内的 dim/blur**，与选歌页无关。34 与 06 的票面都没写这一条。
- 故事 212（固定强度模糊 + 按住揭示）、217（缩略图 + 选中后大背景）、486（按固定强度模糊）三条都没有承接。

## 要建什么

1. **官方规则表**，逐行带 `file:line`（`pinned-b11b274d`）：
   - `osu.Game/Screens/Select/SongSelect.cs`：选歌页背景与 dim/blur 的设置读取（它是 `UserDimContainer` 的使用者吗？模糊量是多少？）；
   - `osu.Game/Screens/Backgrounds/BackgroundScreenBeatmap.cs`：背景屏幕的装配、模糊与压暗的数值；
   - `osu.Game/Beatmaps/Drawables/UpdateableBeatmapBackgroundSprite.cs`：背景精灵怎么随选中项更新、淡入淡出的时长；
   - `osu.Game/Screens/Select/Carousel/DrawableCarouselBeatmapSet.cs`：面板缩略图的取用（哪张图当缩略图）；
   - **「按住揭示」**：官方是怎么实现的？它是 `SongSelect` 的一个动作还是 `BackgroundScreenBeatmap` 的？**逐行核实**——`plan.tsv` 的 filenote 没点到具体行号，这一条必须自己找。
2. **复用 `BackgroundLayer`**（37b 的产物）：选歌页与游玩用同一套背景渲染，不新写一份。注意两者的相位不同（选歌页不是 `loading`/`playing` 二相）。
3. **实现**：
   - 选中项变化时背景大图更新（带过渡）；
   - 固定强度的模糊（数值照官方）；
   - 按住空白区域临时揭示（模糊降低或取消）；
   - 谱面集面板的缩略图。
4. **设置**：故事 212、486 说的是「固定强度」，不是用户可调——**先核官方是不是设置项**。若是，归 32c/32d 的设置页；若否，写死并在票面写明。

## 验收条件

1. 规则表逐条带出处，含模糊的数值与「按住揭示」的实现位置。
2. 🔴 **端到端从真实入口**（首页 → 选歌）：选中一份有背景图的谱面，读选歌页背景层真的显示了那张图（读实际的图片资源，不是只读状态）；拔线必须红。
3. 按住揭示：按住页面空白处读模糊量下降、松手恢复；拔线必须红。
4. 缩略图：谱面集面板上出现缩略图，且与选中后的大图是同一份素材；拔线必须红。
5. 切换选中项：背景更新且无闪烁/无残留（连续快速切换 ≥10 次，断言无内存或 URL 泄漏——参照 38c 的 URL 撤销契约）。
6. 回归：43 系列全部选歌页 spec、`tests/36b-storyboard-gameplay.spec.ts`（若背景层有耦合）；`npm run check` 退出 0。
7. 视觉循环 **≥3 轮**，亲眼看 PNG：有背景图 / 无背景图（谱面没带封面）、模糊态、按住揭示态、缩略图。

## 红线 / 约束

- port 块：**42510**。
- `src/screens/SongSelect.svelte` 排在 43 系列串行链末尾（43l → 43o → 43m → 43n → 43p → 43i → 43j）；**34c / 34d 也在同一条链上**，开工前确认谁先。
- **素材边界**：谱面背景来自用户导入的 `.osz`，不进仓库。夹具用本仓自造的合成谱面（**不得提交真实社区谱面**）。
- 若复用 `BackgroundLayer`，其 URL 生命周期的撤销顺序契约（38c / 37b）必须保持。

## 范围追加（2026-10-19，leader 分拣 46 号票 B 段时，DEBTS D238）

- **本仓**：展开的谱面集面板整块叠一层强调色横向渐变（`src/screens/SongSelect.svelte:4914-4916`：`--accent` 25% → 透明，压在 `--surface-2` 上）。46 号票 B 段报为 `ai-color-palette` 真阳性（[报告](../lane-reports-2026-10-01/46-impeccable/B-seg2-report.md)）。
- **官方** `PanelBeatmapSet`（leader 回源核过）：底色 `colourProvider.Background5`（`PanelBeatmapSet.cs:104`），上面是这一集的背景图（`PanelSetBackground`，`:117`；取 `OnlineID` 最小的难度，`:201-202`）；展开时只有折角处的白色底块淡入（`chevronBackground.FadeIn(DURATION / 2, Easing.OutQuint)`，`:181`；收起 `FadeOut(DURATION, Easing.OutQuint)`，`:187`）。没有强调色叠底。
- 这一条与本票的「面板缩略图」（故事 217）是同一块面板背景，一起做：去掉强调色叠底，换成背景图、`Background5` 底色与折角淡入。
- 端到端：在展开面板的左缘取渲染像素，改 `--accent-h` 前后色相不变；拔线必须红。关票时核销 D238。

## 第一阶段派发（2026-10-29，leader）

- 第一阶段只读、只写笔记，haiku max，借 leader 的工作树：现行选歌页（参照树里的新选歌页目录）的背景、模糊与压暗、按住揭示、面板背景图（D238）的官方规则，本仓 `BackgroundLayer` 与 URL 契约的现状，设计与分段，与在制分支的文件重叠。[brief](../lane-reports-2026-10-01/43q-evidence/seg1-brief.md)。

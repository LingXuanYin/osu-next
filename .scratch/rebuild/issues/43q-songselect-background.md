# 43q：选歌页背景：模糊、按住揭示、面板缩略图（追加票）

**Status:** done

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

## 第一阶段审查（2026-10-29，leader）

实现方的报告写在返回文本里，笔记与官方源码副本入库在 [43q-evidence/seg1/](../lane-reports-2026-10-01/43q-evidence/seg1/)（`notes-01-official.txt`、`notes-02-local.txt`、`notes-03-design.txt`）。

**leader 回源核过的**
- 钉住的参照树里，现行选歌页就是 `osu.Game/Screens/Select/SongSelect.cs`（没有 `SelectV2` 目录）；票面写的 `Select/Carousel/DrawableCarouselBeatmapSet.cs` 不存在。
- 模糊是设置项：`OsuSetting.SongSelectBackgroundBlur`，默认关（`Configuration/OsuConfigManager.cs:68`）；开着时固定 20、揭示时归 0（`SongSelect.cs:853`）。选歌页忽略用户的压暗与模糊等级（`:844`），压暗固定 0.1（`:846`）。
- 按住揭示在 `SongSelect.cs:944-1023`：屏幕本身被悬停（面板上按下不算）、不是触屏、轮播不在绝对滚动时，按下 200 ms 后若没在拖动，主内容宽与缩放到 1.2（600 ms OutQuint）、淡出（200 ms OutQuint），页脚隐藏，模糊归 0；松手恢复（500 ms OutQuint），页脚显示。
- 面板背景：集合面板取 `OnlineID` 最小的难度（`PanelBeatmapSet.cs:200-202`）；纹理只取图的中心条带，宽不变、高 `ceil(W × 80/512)`（`Beatmaps/BeatmapPanelBackgroundTextureLoaderStore.cs:21`、`:59-88`）；面板底色是 `Background3` → `Background4` 的横向渐变，上面叠三段黑色渐变（`PanelSetBackground.cs` 的 `load`）。票面「范围追加」写的「底色 `Background5`（`PanelBeatmapSet.cs:104`）」不对，`:104` 是折角图标的颜色。
- 本仓：`BackgroundLayer` 已在 36c 删掉；游玩画面的背景在 Pixi 的 `src/engine/backdrop/Backdrop.ts` 里；过渡屏的背景是 DOM 的图片加 CSS `filter: blur(15px)`（`PlayerLoader.svelte:418`、`:572`），数值模型是 `src/screens/background/backgroundVisuals.ts`。选歌页的选中已有 150 ms 防抖（`songSelectGlobalSelection.ts`）。

**裁定**（Q 号对应实现方报告的编号）
1. **模糊照官方是设置项**（Q1）：开关，默认关，开着时固定 20；放在设置里官方的同一节（界面 → 选歌）。spec 212、486 的「固定强度」指强度不可调，与官方一致。设置项等 32d 并入后加（同改 `schema.ts`、`SettingsScreen.svelte`）。
2. **按住揭示照官方**（Q2）：主内容 1.2 倍的宽与缩放、淡出、页脚隐藏、模糊归 0，时长与缓动照上面；触发条件照官方（面板上、控件上按下不触发，触屏不触发，拖动取消）。
3. **背景层用 DOM，不用 Pixi**（推翻实现方的推荐）：选歌页没有 Pixi 画布，为一张背景图新起 WebGL 上下文不值；过渡屏已经是 DOM 图片加 CSS 模糊，选歌页与它同一种做法，数值都走 `backgroundVisuals.ts`。段 1 把过渡屏的背景块抽成一个共用组件，过渡屏与选歌页都用它（同一个概念只留一份实现）；过渡屏的 spec 是回归面。换图照官方交叉淡化（旧图淡出、新图从 0 淡入），两张图两层，不扩展 `Backdrop`。
4. **面板背景照官方**（Q3、Q4）：集合面板与独立面板有图，难度行没有；只取中心条带。条带在客户端裁出来（`createImageBitmap` 带裁切与缩放），按背景文件的哈希缓存、引用计数，出屏释放、撤销 URL；同时解码的大图不超过两张（新旧交叉淡化）。
5. **没有背景图**（Q5）：大背景用游玩画面 `Backdrop` 的同一个渐变兜底（同一份常量，不另画一份）；面板没有兜底，只有底色渐变（照官方）。
6. **D238 的底色更正**（Q7）：去掉强调色叠底，换成 `Background3` → `Background4` 渐变、三段黑色渐变、背景条带与折角处的白块淡入。分组标题上同样的强调色叠底（`SongSelect.svelte` 里分组标题那一段）照官方 `PanelGroup.cs` 一起改，段 3 回源读它。
7. **「同一份素材」的验收**（Q8）：面板条带与大背景来自同一个文件（同一个哈希），条带像素与大图中心条带的对应位置一致（允许缩放误差）。
8. **选图规则**（Q9）：谱面 id 最小的难度，没有 id 的按 −1，并列取顺序里第一个（`MinBy`）。
9. 揭示期间官方由系统接管光标，网页里不需要对应。43i 已于 2026-10-14 关票（`d7c8d703`），它票面开头的「未开工」是开票时的状态，已更正。选歌页串行链只剩 43n 未开工：本票不等 43n，段 3 与 43n 都改面板，谁后并入谁先并集成分支。

**分段**
- **段 0**（不开浏览器，现在派，haiku max）：纯函数——选歌页的压暗与模糊数值、换图时长、按住揭示的状态机、中心条带、选图规则，各带单测与拔线。[brief](../lane-reports-2026-10-01/43q-evidence/seg0-brief.md)，工作树 `lane/43q`。
- **段 1**（开浏览器，等 10b、28b-2 并入，同改 `SongSelect.svelte`）：共用的背景组件（从过渡屏抽出）、选歌页挂上大背景与交叉淡化、兜底；端到端（显示所选谱面的图、无图兜底、快速切换 10 次后资源回到基线且无控制台错误）与拔线；视觉循环 ≥ 3 轮。端口 42510。
- **段 2**（开浏览器，段 1 之后，等 32d 并入）：模糊设置项、按住揭示；端到端（模糊开关、揭示与它的反例：右键、面板上按、拖动）与拔线；视觉循环。
- **段 3**（开浏览器，段 1 之后）：面板背景条带与缓存、D238 与分组标题；端到端（条带与大图同源、展开面板左缘色相不随 `--accent-h` 变）与拔线；视觉循环；关票时核销 D238。

## 段 0 审查（2026-10-29，leader）

- 代码由 leader 按路径提交在 `lane/43q`（`38e9df20`）：`backgroundVisuals.ts` 加 `selectBackgroundVisual`（压暗恒 0.1，模糊 = 开关开且未揭示时 20，否则 0）与换图的四个常量（旧图淡出 250 ms 线性，新图从 0 淡入 500 ms OutQuint）；新文件 `src/screens/songSelectBackground.ts`：`createRevealMachine`（`idle` / `pending` / `revealed`，转移返回效果、不起计时器；模糊的过渡用 800 ms OutQuint）、`panelStripRect`、`pickPanelBackgroundDifficulty`。
- leader 回源核了：换图 `BackgroundScreenBeatmap.cs:104-118`（`FadeOut(250)`、`FadeInFromZero(500, Easing.OutQuint)`）；揭示 `SongSelect.cs:970-986`（拖动中到点取消；宽与缩放 1.2、600 ms，淡出 200 ms，都是 OutQuint；页脚隐藏；延迟 200 ms）；模糊过渡 `BackgroundScreenBeatmap.cs:202` 的 `BlurTo(…, BACKGROUND_FADE_DURATION, Easing.OutQuint)`，常量 800（`Graphics/Containers/UserDimContainer.cs:24`）。
- leader 逐文件重跑单测：`songSelectBackground` 23/23、`backgroundVisuals` 17/17。实现方的拔线 M1–M7 都红在对应用例上（揭示不清模糊、`fire` 不看拖动、触屏进 `pending`、条带取顶部、并列取最后、ceil 改 floor、缺 id 按 Infinity）；检查链退出 0，单测 4580 过、1 跳过。证据入库在 [43q-evidence/seg0/](../lane-reports-2026-10-01/43q-evidence/seg0/)（检查链输出入库时裁到首尾）。
- **实现方的问题：谱面 id 为 0 要不要当「没有 id」**。裁定：不另作处理，照 `MinBy` 字面比较。本仓解析器缺 `BeatmapID` 时默认 −1（`src/beatmap/parser.ts:171`），与官方本地谱面的 `OnlineID` 相同；文件里写着 `BeatmapID:0` 时两边都解析成 0，官方也按 0 比较。`import.ts` 里 `<= 0` 的判据是集合替换用的（`beatmapSetId`），不是选图规则。

## 05e 转来（2026-10-29，leader 审 05e 第一阶段时）

- 官方的 logo 跟踪页脚，按住揭示把页脚隐藏时 logo 跟着走（`SongSelect.cs:768-785` 的 `StartTrackingLogo`）。05e 的共享 logo 每帧重读选歌页登记的占位；段 2 做页脚隐藏时，让 logo 的占位随页脚一起移动。若段 2 先于 05e 段 C 并入，就在现有的 `ss-logo-facade` 上同样处理，并写进交接说明。

## 段 1 brief（2026-10-30，leader）

- [brief](../lane-reports-2026-10-01/43q-evidence/s1-brief.md)，开浏览器，haiku max，端口 42510（拔线 42511 起）。浏览器队列 37，等 28b-2 并入；开工前 leader 从 `lane/43q` 重建工作树、并进集成分支。
- 内容：从过渡屏抽出共用的背景组件（两层交叉淡化、无图兜底），过渡屏改用它、观感不变；选歌页挂上大背景，换图挂在全局选中上；兜底渐变的颜色从 `src/engine/backdrop/layout.ts` 的常量算，过渡屏写死的同一段渐变一并改用它（裁定 5 的「同一份常量」）；交叉淡化每刻的 alpha 写成纯函数，单测在它上面；URL 在解码后才淡入、淡出移除后才撤销，同时存在的图不超过两张。
- 段 2、段 3 的 brief 在段 1 审查之后写（都要用段 1 的组件与钩子）。

## Comments

- 2026-11-10 leader 关票：并入集成分支 `c13087ab`。验收过：大背景（含兜底渐变、交叉淡化、快速切换）、定强度模糊、按住揭示及反例、面板缩略图同源、D238 底色、过渡屏背景替身；43q spec ×3 共 45/45（合并前）；视觉三轮（1280×720、1920×1080）；impeccable 四文件 []；npm run check 5851/5851。拔线由先红后绿满足（四个单测模块先红）。设置页里的模糊开关入口按「后落地的一方接线」交给 32d（43q 先落地，期间以测试钩子 __owSetSongSelectBackgroundBlur 驱动）。回归由 leader 门禁跑。

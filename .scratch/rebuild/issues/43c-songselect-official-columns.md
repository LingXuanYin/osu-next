# 43c：选歌页骨架 → 官方三列结构（列序 + 比例列宽 + 弹性中列 + 筛选栏归位）（追加票）

**Status:** done

**阻塞**：**43b**（同一文件 `src/screens/SongSelect.svelte`；43b 只改注释，关票后释放）。
**性质**：观感 parity 的**结构**层（「照结构不照像素」里的「版式、比例」），不是 CSS 微调——预期是 06 号票量级的重排。
**起因**：DEBTS **D58**（宽度模型不同）+ **D60**（列序镜像）。两者与筛选栏位置、`list top` 是**同一个几何系统**，故合并为一票、一次改完、一次验证。

## 官方结构（2026-10-05 leader 与 43b 实现方、advisor 三方各自独立读过；实现方开工时仍须亲验每一行）

| 环节 | 出处（`pinned-b11b274d`） | 内容 |
| --- | --- | --- |
| 外框 | `osu.Game/Screens/Select/SongSelect.cs:203-205` | `mainGridContainer` `RelativeSizeAxes = Axes.Both`，注释 `// used for max width implementation` |
| 左列 | `:210-250` | 标题楔形 + `BeatmapDetailsArea`（`:242-246`），`Shear = OsuGame.SHEAR`（`:217`） |
| 中列 | `:251` | `Empty()`——吸收余量的弹性列 |
| 右列 | `:252-296` | 轮播 + **`FilterControl` 在本列内**（`:290-296`，`Anchor/Origin = TopRight`、`RelativeSizeAxes = Axes.X`）；轮播 top padding = `FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`（`:269`；常量 `FilterControl.cs:38` = `141 − 10` = 131） |
| 列尺寸 | `:409-416` | `bonus = Math.Max(0, DrawWidth / DrawHeight − 2f)`；左 `Relative 0.5, maxSize: 700 + bonus*100`；右 `Relative 0.5, minSize: 500, maxSize: 700 + bonus*300` |
| 尺寸语义 | framework `GridContainer.cs:270-271` / `:310` | `Relative` 先算 `Size × span`，**之后**才 clamp 到 `[min, max]`；余量分给 `Distributed`（中列） |
| 坐标空间 | `OsuGame.cs:942` / `:940` / `Graphics/Containers/ScalingContainer.cs:86,90` / framework `DrawSizePreservingFillContainer.cs:43-71` | 逻辑空间基准 1024×768，`scale = min(W/1024, H/768)`（`Strategy` 默认 `Minimum`） |
| 工具栏扣除 | `OsuGame.cs:1722` | `ScreenOffsetContainer.Padding = { Top = toolbarOffset }` ⇒ 屏幕区高度 = 逻辑高 − 工具栏高；`:409` 的 `DrawHeight` 是**扣除后**的高度 |
| 筛选栏形态 | `FilterControl.cs:108-201` | 竖向 `FillFlow`（`:112`/`:120`），多行、行高 30（`:164`/`:172`） |

~~⇒ 16:9 下逻辑宽 1365.33，左右列 `0.5 × 1365.33 = 682.67 < 700` ⇒ 上限不咬合，中列 = 0，两内容列各为窗口宽的一半（1920/1440/1280 下 960/720/640 px）。~~
（**2026-10-05 r2 就地订正**，本票未开工故改正文：上句漏了工具栏让位导致的**内层再归一**，见文末「前提订正 r2」与 DEBTS D58 尾。）

⇒ 缩放是**两层**：外层 `ScalingContainer(Everything)` 给 `s1 = min(W/1024, H/768)`；屏幕栈所在的 `ScalingContainer(ExcludeOverlays)`（`OsuGame.cs:1108`）的父被 `:1722` 加了 `Padding.Top = toolbarOffset`（选歌页默认显示工具栏 = 40 单位），framework `CompositeDrawable.cs:1688` 的 `ChildSize` 扣掉它，内层 `DrawSizePreservingFillContainer.cs:47` 以 `728/768` 再归一。⇒ **工具栏显示时** 16:9 的 `SongSelect` 空间是 **1440.35 × 768** 单位，`0.5 × 1440.35 = 720.18 > 700` ⇒ **上限咬合**：两列各 700 + 中列 40.35（≈ 48.6% | 2.8% | 48.6%），列 px **933.1 / 720.0 / 622.1**（1920×1080 / 1440×900 / 1280×720；16:10 不咬合、中列 0）。
**以上请实现方逐行亲验**（leader 的阈值读数：咬合在窗口宽高比 > 1.728，`bonus > 0` 在 > 1.896——仅供对照，不得照抄）。

## 我方现状（43b 关票时的树；行号已含 43b 的注释改动）

`main { max-width: 1280px }`、`.ss-body = minmax(0,1fr) 340px`，`.ss-list`（`:1455`）在前 = **左**、`.ss-details`（`:1577`）在后 = **右**——与官方及本仓设计稿**相反**。
三档视口 `list` 恒 856 px（= min(视口, 1280) − 36 padding-left（logo 让位 `max(32, --ss-logo-clearance 36)`）− 32 padding-right − 340 − 16 gap，无残差），与官方的差 −104 / +136 / +216（**随视口变号**；D58 原记的「+156、方向明确」是单位错配，已订正）。
筛选栏 `.ss-controls`（`:1359`）在 `<header>`（`:1323`）里横跨整个 `main`，不在轮播列内。

## 要建什么

1. **列序**：详情左、轮播右，中列弹性。
2. **列宽**：两内容列按官方比例与上限，在 **DOM 的物理像素**里表达（不引入整页缩放容器——那是另一件事）：
   列宽 = `clamp(0.5 × 屏幕空间宽, minSize, maxSize) × s1 × s2`（**两层**缩放，见上；2026-10-05 r2 就地订正，原写单个 `scale`）。纯 CSS 可表达（advisor 给过草案，**仅作提示，须自己推导**）。
   ⚠️ 必须说明：`:409` 的 `DrawHeight` 是**内层再归一后**的 768 单位，而工具栏 40 单位是在**外层**空间扣的——依据哪几行官方源码，逐行写出。
3. **筛选栏归位**：搬进轮播列内；轮播顶 = 筛选栏下沿 + 官方的 5。
4. ⚠️ **取代设计稿的 420 决定**：`design/screen-song-select.html:201-203` 的 `.ss-wedge { width: 420px; flex: 0 0 420px }`（06 号票稿，已验收）是**固定宽左楔形 + 弹性右**，既非官方也非现状。本票以官方为准，**须在稿尾或本票关票记录里写明「已被 43c 取代、理由」**，否则下一位会拿稿子反驳本票。

## ⚠️ 已知会被重新打开的东西（必须在验收里处理，不能和它们对抗）

- **05b 的 C4 不变量**（`list top = 153`）与 **W 不变量**（筛选栏单行）都是按「筛选栏横跨 `main`」的旧几何定义的。筛选栏进了 50% 列后，1280 下列宽约 640，现在约 980 宽的 controls 行**必然换行**——官方 `FilterControl` 本身就是多行竖向。
  ⇒ 本票须**按新几何重新定义** W（例如「每一行不溢出列宽」）与 C4（`list top` 由筛选栏实际高度决定），**写明原值 → 新值与理由**；不要为了保住旧的「单行」去压缩控件。
- **D54**（1280 宽下筛选栏换行，35c 已核销）的修法（`main { width: 100% }`）会被本票的新几何取代，须在关票时说明它的状态。

## 不在本票范围（已登记，勿顺手做）

- **详情列的内容**（标题楔形 + Details/Ranking）→ **D61 → 43d**。本票只做**几何**；验收量**结构框**（列的位置与宽度），不量内容。
  左列在 43d 之前会显得稀疏——**这是接受的中间态**，在关票记录里写一句即可。
- 官方左列的 `Shear`（斜切）——属于 43d 的楔形外观，本票不做。

## 验收条件

1. 官方规则表逐行带 `file:line`（**亲验**，不得照抄本票）。
2. 视口至少四档：1920×1080 / 1440×900 / 1280×720，**外加一档 `bonus > 0` 的宽屏**（例如 2560×1080）——
   ~~16:9 下上限永不咬合，只有宽屏档能区分「有上限」与「无上限」两种实现。~~（2026-10-05 r2 就地订正）**1920×1080（咬合，933 px）与 1440×900（不咬合，720 px）本身就能区分「有上限 / 无上限」**；宽屏档区分的是 `bonus` 项。每档给出预测值（先落盘）与实测值；官方值按**工具栏显示**的默认态取，并写明。
3. 拔线对照轮：槽位副本里去掉列上限（或去掉中列）⇒ **1920×1080 与宽屏档**读数必须变。
4. 视觉循环 ≥3 轮（改 → 截图 → 用能读图的模型亲眼看 PNG → 再改），PNG 入 `<shared-evidence>`，预测先落盘。
5. 05b C4 / W 按新几何重定义并通过；回归：`tests/05b-*.spec.ts`、`tests/35b-selection-after-replacement.spec.ts`、
   `tests/35c-selection-fallbacks.spec.ts`、`tests/library-management.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`。
   任何既有断言的改动列成「原值 → 新值 + 理由」表。
6. `npm run check` 退出 0。

## 红线

- 不许把「合理推断」当依据——每处判定要有官方 `file:line`。
- 不许把官方逻辑单位的数（700、500、131）直接当 px 用（这正是 D58 原记录犯的错）。
- 云槽位、本机浏览器禁令照 `CLAUDE.md`；DEBTS / README / 票面由 leader 落（单写者），实现方只给可粘贴文本。

## 前提订正 r2（2026-10-05，leader；只追加）

- 上文「官方结构」表下那段「16:9 下逻辑宽 1365.33 … **上限不咬合**，中列 = 0，两内容列各为窗口宽的一半（960/720/640 px）」与验收 2 的「16:9 下上限永不咬合，**只有宽屏档能区分**」**不成立**：工具栏让位使 16:9 的屏幕空间为 **1440.35 × 768**，上限**咬合**——两列各 700 单位 + 中列 40.35（≈ 48.6% | 2.8% | 48.6%），列 px **933.1 / 720.0 / 622.1**（推导与出处见 DEBTS D58 尾「推导订正 r2」与 43b 票面同名节）。⇒ **1920×1080 本身就能区分「有上限 / 无上限」**（933 vs 960）；宽屏档（如 2560×1080，bonus > 0）仍要测，它区分的是 bonus 项。
- 「要建什么」2 里「取的『高』是哪一个」现有答案：`:409` 的 `DrawHeight` 是**内层再归一后**的 768 单位，而工具栏 40 单位是在**外层**空间扣掉的——实现方须照此推导并亲验，不得照抄本节。
- 官方列宽是**状态相关**的：工具栏显示 933、隐藏 960（1920×1080）。验收按默认态（工具栏显示）取值，并写明。
- 官方工具栏 40 单位 = 1920×1080 下 **56.25 px**（1280×720 下 37.5），我方 40 CSS px——与列宽无关，但与任何 `list top` 的官方对照有关。
- **阻塞追加**：**43e**（D63，同一文件；可读性缺陷先修）。

## 范围订正（2026-10-06，leader 裁定；advisor 独立复核，出处 leader 亲读）

> 本节**扩展并部分取代**上文「要建什么」「不在本票范围」：骨架从「三列」扩为官方的「**工具栏 / 三列 / 页脚**」，并含**纵向铺满**。

1. **页脚带**：官方 `mainContent.Padding.Bottom = ScreenFooter.HEIGHT`（`osu.Game/Screens/Select/SongSelect.cs:188`；`osu.Game/Screens/Footer/ScreenFooter.cs:39` HEIGHT = 50）；logo 不在列里而在页脚——`SongSelect.cs:776/781` `Footer?.StartTrackingLogo(logo…)`，`ScreenFooter.cs:141-143` `LogoFacade` 锚 `BottomRight`。⇒ 我方 logo 移到页脚右（位置 / 尺寸按官方，常数出处由实现方亲验），导入入口做页脚按钮（官方按钮位）；页脚常驻、与库状态无关。「选歌」h1 官方无此元素（删或视觉隐藏保留，先查 spec 依赖）。
2. **空库 / 加载态进右列**：官方 `NoResultsPlaceholder` 在右列（`SongSelect.cs:284-287`），本仓设计稿空库态同样「只取右侧列……轮播区域换成拖入引导」（`design/screen-song-select.html:1808-1815`）。
3. **纵向铺满**（原拟另开 43f，并入本票）：列在工具栏与页脚之间铺满；`.ss-list` 不再固定 `560px`（`src/screens/SongSelect.svelte:2027`）而吃列高（`bind:clientHeight` 已在 `:1458`）；`main` 不再靠 `#app { place-items: center }`（`src/app.css:565`）垂直居中。**本屏无滚动条须硬保证**（屏幕包装层 `overflow-y: auto`，`src/App.svelte:598`；1280×720 下今天 `main` 745 > 720 已有内层滚动条，会使 `.ss-body` 宽与 `100vw` 口径不一）——结构上装得下，或 `u` 改用以 `.ss-body` 为准的 `cqw`；**不改全局包装层**。右列顶 = 我方工具栏底（绝对量，所有视口）。
4. **筛选栏行结构**：controls 用**设计好的固定行**（参照官方 `FilterControl.cs:116-201` 的分行），不用 `flex-wrap` 自由换行；W 断言**行成员**（哪个控件在哪一行，各视口相同）。
5. **C4(a)「list 顶 = controls 底 + 5u」是结构类比**，不是官方规则（`SongSelect.cs:269` 是常数 131 + 5 = 136 单位，与筛选栏实际高度无关）。
6. **左列在 43d 之前**：详情内容块的宽度策略须写明（例：照稿子 `.ss-wedge` `max-width: 420` 左对齐）；不做 wedge（43d）。
7. **验收追加**：1024×768（`shell-toolbar-jukebox` 用）给出关键可点元素的预测位置；Tab 焦点序变化须查 spec 依赖；05b-r11 两条 logo spec 的采样点按「改既有断言：原值 → 新值 + 官方出处」重推；新 spec `tests/43c-songselect-columns.spec.ts`（四档 + 1024×768 对照 official()、C4、W、无滚动条；拔线去上限 / 去 bonus ⇒ 红）。
8. **不在本票**：官方页脚按钮 mods / random / options（`SongSelect.cs:349-377`）——**D66 → 43d**（43d 把详情列改成官方内容时 mod 面板必须移出详情列）。本票页脚只承载 logo / 导入。

## 订正与追加（2026-10-06，leader；v2 方案审查）

- **订正**：上节第 3 条「屏幕包装层 `overflow-y: auto`，`src/App.svelte:598`」**错**——`:594-601` 是 `.settings-overlay`（只在设置打开时存在），选歌页直接挂在 `#app` 下（`:463-474`）。今天 1280×720 的溢出是**根滚动**；云端无头浏览器带 `--hide-scrollbars`（Playwright），故 43b 测得 `main` = 1280、桌面浏览器则约少 15 px。结论不变：无滚动条按 **overflow** 断言（`scrollingElement` 的 scrollHeight ≤ clientHeight、scrollWidth ≤ clientWidth），不按「可见滚动条」。（43c 实现方 v2 方案指出，leader 亲读核实；此误由 leader 转述 advisor 时写入。）
- **追加**：空库态**显示禁用态筛选栏**而非隐藏——官方 `FilterControl` 常驻右列（`SongSelect.cs:290-296`），稿子空库态「筛选栏保留但禁用（灰态）」（`design/screen-song-select.html:1808-1815`）；凡以「controls 可见」作「导入完成」信号的 spec 改用更强信号，列「原值 → 新值」。
- **不在本票**：官方点击 logo = 开始当前谱面（`SongSelect.cs:787-791`）与页脚返回按钮（`osu.Game/Screens/Footer/ScreenFooter.cs:122-128`）——**D67 → 43d**；43c 里 logo 保持 `pointer-events: none`。

## 2026-10-06完成记录（Codex leader）

代码710f5fd，最终9文件与云验输入逐SHA一致；最终20份回归132 passed（含几何5条）+新增3布局接缝passed，r4真NVIDIA195检查全过、尾部拔线5红、26PNG逐图看；云端check退出0（2100pass/1网络可选skip）、严格spec类型检查退出0。

视觉实际为r1/r2/r4三份产品版本、两次看图驱动修复，r3无改复拍不计编辑；前三批部分看图、r4全看。严格三次看后编辑不足作为流程偏离保留并由leader接受，不声称该次数硬规则达标。

D58/D60核销，D52/D54旧几何正式由本票取代；设计稿420左列宽决定被本票取代，420仅留作43d前详情块上限。D61/D66/D67、D69/D70不核销，分别交43d/43f/43g。完整报告及提交说明顺序订正在[43c-report.md](../lane-reports-2026-10-01/43c-report.md)；证据目录 <shared-evidence> 的511项已冻结核验。

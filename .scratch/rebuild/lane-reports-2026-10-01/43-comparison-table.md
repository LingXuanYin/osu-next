# 43 号票调研：宽屏版式对照组

**调研方产物。⛔ 未改任何 `src/` / `tests/` / `docs/` / `design/` 文件。**
本表只登记与判定，**不做任何修改**（票面明令「只登记，不要顺手都拉平」）。

- 工作树：`<remote-workdir>`，分支 `rebuild/lanes-2026-10-01`，HEAD `<pruned>`
- 参照树：`$OW_REF_ROOT/osu`，detached `b11b274d`（tag `pinned-b11b274d`），**全程只读**，
  一律 `git -C $OW_REF_ROOT/osu show pinned-b11b274d:<path>`，未执行任何 checkout/switch/reset/stash
- 「我们的值」= **当前工作树**的行号与字面值（不是某个提交）

---

## 0. 全局结构差异（判定的共同前提）

在逐处判定之前必须先钉住一件事：**官方工具栏根本不在被缩放的屏幕容器里。**

- `osu.Game/OsuGame.cs:1151` —— `topMostOverlayContent = new Container { RelativeSizeAxes = Axes.Both }`，
  它是 `OsuGame.AddRange(...)` 直接挂到游戏根上的一个兄弟节点。
- `osu.Game/OsuGameBase.cs:408-419` —— 被缩放的那一层是 `SafeAreaContainer > CreateScalingContainer()`
  （`OsuGame.cs:942` 覆写为 `new ScalingContainer(ScalingMode.Everything)`），**里面装的是光标与屏幕栈**。
- `osu.Game/OsuGame.cs:1184-1193` —— `Toolbar` 被 `loadComponentSingleFile(..., topMostOverlayContent.Add)`
  挂进的是**上面那个未缩放的容器**，与 `ScalingContainer` 平级。

⇒ 官方工具栏既不受 `Scaling`/`UIScale` 影响，也没有任何宽度上限；它的可用宽 = 整个窗口宽。
**这正好避开票面提示的那个混淆**：本票的判据不是"该不该做 UI 缩放"（本项目已裁定不做，
`.scratch/rebuild/drafts/10-settings-i18n.md:289`），而是"固定 px 路线下容器该不该全宽"。
两件事在官方源码里本来就是分开的两层。

我们的对应结构：`src/App.svelte:551` 的 `<Toolbar>` 挂在 `#app`（grid）外，`.toolbar` 自己是
`position: fixed; inset: 0 0 auto 0`（`src/shell/Toolbar.svelte:379-380`）⇒ **外层已经是全宽**。
问题只出在里面那一层 `.toolbar-inner`。

---

## 1. 对照表

| # | 位置 | 我们的值 | 官方对应 | 官方语义 | 判定 | 理由 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `src/shell/Toolbar.svelte:395` | `max-width: 90rem;`（+`:396 margin: 0 auto`，`:397 padding: 0 var(--space-md)`） | `osu.Game/Overlays/Toolbar/Toolbar.cs:49` | **全宽**：`RelativeSizeAxes = Axes.X`，`Size = new Vector2(1, HEIGHT)`（`:48-50`）。内部 `GridContainer` 是 `RelativeSizeAxes = Axes.Both`（`:76-77`），左栏 `AutoSizeAxes = Axes.X` 贴左（`:87-90`），右栏 `Anchor/Origin = TopRight` 贴右（`:146-148`）。整个 `osu.Game/Overlays/Toolbar` 目录**零处 `MaxWidth`**（只有 `Toolbar.cs:135 Width = 50` 的渐隐 Box、`ToolbarButton.cs:74 Width = Toolbar.HEIGHT` 的按钮尺寸） | **偏离** | `Toolbar.cs:49` 的外框是 `Axes.X` 全宽、目录内零 `MaxWidth`；`90rem` 使内容在 >1440px 视口下横跨不足整个视口（1920 下左沿 240 + `--space-md`16 = 256，与 D55 实测 268 同量级），且 `margin: 0 auto` 是官方没有的居中语义 |
| 2 | `src/screens/SongSelect.svelte:1799` | `max-width: 1280px;`（同规则 `:1798 width: 100%`、`:1800 margin: 0 auto`） | `osu.Game/Screens/Select/SongSelect.cs:411-416`（`mainGridContainer` 的 `ColumnDimensions`） | **无整体封顶、按视口比例两栏**：左列 `GridSizeMode.Relative, 0.5f, maxSize: 700 + widescreenBonusWidth * 100`；中列 `new Dimension()`（弹性）；右列 `Relative 0.5f, minSize: 500, maxSize: 700 + widescreenBonusWidth * 300`，其中 `widescreenBonusWidth = Math.Max(0, DrawWidth / DrawHeight - 2f)`（`:409`）。外框 `mainContent` 是 `RelativeSizeAxes = Axes.Both`（`:187`）。**没有 1280 这个常量，也没有居中** | **前提待 35c 提交后复核**（见下 §2；**不对本行下"我们偏离了"的结论**） | 从 `SongSelect.cs:411-416` 可读出官方两栏在宽屏下继续变宽（1920×1080 时右列上限 700+0.777×300≈933），确实没有 1280 封顶；但本行几何正被 35c 改动，判定必须等 35c 提交后的新基准 |
| 3 | `src/settings/SettingsScreen.svelte:356` | `max-width: 60rem;`（+`:357 margin: 0 auto`） | `osu.Game/Overlays/SettingsPanel.cs:93`（内容侧 `Width = PANEL_WIDTH`） | **固定宽度、贴右侧滑出的抽屉**：`SettingsPanel.cs:44 PANEL_WIDTH = 400`、`:49 WIDTH = sidebar_width + PANEL_WIDTH`（`SettingsSidebar.cs:23 EXPANDED_WIDTH = 170` ⇒ 右移位置 −570）；`:91-92 RelativeSizeAxes = Axes.Y; AutoSizeAxes = Axes.X`（**不是 `Axes.X` 全宽**）。宿主 `OsuGame.cs:1227` 挂在 `leftFloatingOverlayContent`（未缩放层，`OsuGame.cs:1147`）；`CreateFooter()` 的 `RelativeSizeAxes = Axes.X`（`SettingsOverlay.cs:64-66`）只是页脚自身 | **保留**（但 `60rem` 这个数本身无官方出处） | 官方设置面板**不是**全宽容器，`SettingsPanel.cs:91-92` 明确只 `Axes.Y` + `AutoSizeAxes = Axes.X`、`:93 Width = PANEL_WIDTH`（400px 固定）；⇒ 「收窄」这个方向与官方一致，不能按 D55 同款判偏离。**但**：① 该处注释自己写明 `max-width` 的真实动因是躲 `NotificationTray` 的右上角而不是 parity，② 官方是贴右的固定 570px 抽屉，我们是从左到右流式的 960px 居中列，**结构不同**——这一层差异见开放问题 Q1 |
| 5a | `src/screens/Results.svelte:279` | `main { max-width: 640px; margin: 0 auto; }` | `osu.Game/Screens/Ranking/ResultsScreen.cs:108-114`（`PopoverContainer` 外框）+ `:152`（底部按钮条） | **全宽**：外框 `RelativeSizeAxes = Axes.Both`（`:108`）；`VerticalScrollContent` `Axes.Both`（`:114`）；底部按钮条 `RelativeSizeAxes = Axes.X`（`:152`）铺满整宽、按钮组 `Anchor/Origin = Centre` / `AutoSizeAxes = Axes.Both` 居中（`:156-160`）。内部的居中感来自 `ScorePanelList`（`ScorePanelList.cs:78-91` 全宽 Scroll + 居中 Flow），**不是屏幕级 `max-width`** | **偏离** | `ResultsScreen.cs:108/114/152` 三处都是全宽（`Axes.Both` / `Axes.X`），官方没有屏幕级封顶；`640px` 使结果页在大视口下是一条窄列。⚠️ 但我们的结果页与官方内容集合差异很大（本项目不做 pp、不做 `ScorePanelList`），见开放问题 Q2 |
| 5b | `src/screens/Results.svelte:455` | `.heatmap { max-width: 300px; margin: 0 auto; }` | `osu.Game/Screens/Ranking/ResultsScreen.cs:201`、`:213` | `Width = 300` —— 但那是**按钮**宽（`ReplayDownloadButton` / `RetryButton`），不是图表宽 | **保留**（判定按"无全宽对应容器"，数值巧合不作依据） | 官方没有"命中时序热力图"这个东西（`HitEventTimingDistributionGraph.cs` 是直方图、尺寸走 `RelativeSizeAxes`，没有 300 这个宽）；`300px` 是该正方形容器的自身边长限制，非屏幕容器收窄。**不能**把 `ResultsScreen.cs:201` 当成本处的出处——那是按钮，只是数值撞上 |
| 6b | `src/screens/menu/MainMenu.svelte:856` | `.mm-ticker { max-width: 280px; }` | `osu.Game/Screens/Menu/SongTicker.cs:32`、`:68-69` | **`AutoSizeAxes = Axes.Both`（内容自适应）**，外层 `MainMenu.cs:183-187` 是 `Anchor/Origin = TopRight` + `Margin { Right = 15, Top = 5 }` | **保留** | `SongTicker.cs:32` 是 `AutoSizeAxes = Axes.Both`，官方完全没有宽度上限（长标题会向左长）；我们给 280px 是**加**了官方没有的限制——但这是文本块不是屏幕容器，且改它会动 MainMenu 已验收的几何，本票范围外。见开放问题 Q3 |
| 6c | `src/screens/menu/MenuTipDisplay.svelte:80` | `.mm-tip { width: 520px; max-width: calc(100% - var(--space-xl) * 2); }`（`:80` 主宽 + `:81` 视口兜底上限） | `osu.Game/Screens/Menu/MenuTipDisplay.cs:65` | `textFlow` 的 `Width = 600` + `AutoSizeAxes = Axes.Y`（固定文本宽）；宿主 `MainMenu.cs:200-204` 里这个子项是 `Anchor/Origin = TopCentre`（`:202-203`）——⚠️ 表内初版把宿主锚点写成 `BottomCentre`，那是**外层**容器的（`:195-196`） | **保留** | 官方给的是**固定 600px** 文本宽（`MenuTipDisplay.cs:65`），我方主声明是**固定 520px**（`:80`）+ 一条小视口兜底上限（`:81`）⇒ **方向一致**（都不是全宽），数值 520 < 600，**我方更窄**。⚠️ 表内初版只引了兜底那条 `max-width`、漏引主声明 `width: 520px`，并据此写成「方向相反（我们更宽）」——**结论错**；2026-10-05 复核订正，原文见文末存档。 |
| 6d | `src/settings/SettingsScreen.svelte:431` | `.slider-row input[type='range'] { max-width: 16rem; }` | 官方无对应（音量控制整体） | 官方音量控件是 `VolumeOverlay` 的 `VolumeControl`，滑块自身宽度随所属容器 | **保留** | 表单控件自身宽（配合 `:421 .slider-label width: 5rem` 的对齐修正），不是屏幕级容器；`SettingsScreen.svelte:420-423` 注释已写明「纯视觉一致性修正，不是 parity 断言」 |
| 6e | `src/storyboard/StoryboardView.svelte:256` | `.sb-sprite { max-width: none; }` | 官方无对应（故事板元素） | 故事板 sprite 按谱面 .osb 指令定位缩放 | **保留** | 这条是**解除**默认约束（`none`），不是收窄；与 D55 同类问题无关，登记只为穷尽 |
| — | `src/screens/SongSelect.svelte:1786`、`:1792` | 仅在注释里出现 `max-width` 字样 | — | — | **不是声明** | 这两处是 35c 写的解释性注释文本，非 CSS 声明，不参与判定 |

**穷尽性检查**：`grep -rn 'max-width' src/ --include=*.svelte --include=*.css` 在当前工作树返回
16 行，其中 14 行是 CSS 声明，2 行是注释文本（`SongSelect.svelte:1786/1792`）。
`src/app.css`（566 行，令牌层）**零处 `max-width`** ⇒ 不存在"令牌层面还有一个全局封顶"的漏网。
`90rem` / `1440px` 在整个 `src/` + `design/` 里只出现在 `Toolbar.svelte:395` 一处，
与票面「该值无出处」的查证一致。

---

## 2. `SongSelect.svelte` 那一行：前提待 35c 提交后复核

**我读到的是当前工作树（`<pruned>` + 未提交的 35c 改动）的值：`src/screens/SongSelect.svelte:1799 max-width: 1280px;`。**

- 票面写的 `:1775` 是**登记那一刻**的行号（2026-10-04）。35c 在 `main` 规则里插入了大段注释，
  现在 `main` 规则体从 `:1727` 开始，`max-width: 1280px` 落在 **`:1799`**；`:1775` 现在是一行注释文本。
  ⇒ 实现方按行号定位时**不要**用 `:1775`，也不要盲信本表的 `:1799`（35c 提交后还会再动）。
- **35c 的未提交改动已经在同一条规则里加了 `width: 100%`（`:1798`）**，`git diff --stat` 显示该文件
  未提交改动 208 插入 / 23 删除。这正是票面第 3 条警告的几何前提变化。
- ⇒ **本行标为「前提待 35c 提交后复核」，本表不对它下任何"我们偏离了"的结论。**
  上面 §1 第 2 行「判定」列的官方语义部分（`SongSelect.cs:411-416` 无 1280 封顶）是**可直接引用的
  官方事实**，与 35c 无关；但「我们这边是不是偏离」要等 35c 提交、在 `width: 100%` 生效后的新基准上重做。
- 另外注意：本项目 `design/screen-song-select.html:124` 的 `width: 1280px`（配 `:126 max-width: none`）
  是**设计稿舞台框**的固定像素画布（05b 那条"固定画布"路线，`:115-124` 注释写明），
  不是"屏幕容器应封顶 1280"的依据。⇒ `1280` 这个数在设计稿里出现，**不构成**它是刻意收窄的证据，
  也不构成它不是。这条留给复核时一并处理。

---

## 3. 汇总

- 表内**判定行 14 条**，另 1 条（`SongSelect.svelte` 注释行）标为「不是声明」、
  1 条（`SongSelect.svelte:1799`）标为「前提待 35c 提交后复核」。
- 判 **偏离**：**2 处** —— `Toolbar.svelte:395`（`90rem`，D55 根因）、`Results.svelte:279`（`640px`）。
- 判 **保留**：11 处。
- 判 **前提待 35c**：1 处（`SongSelect.svelte:1799`）。

---

## 4. 开放问题（需 leader 或实现方决定）

**Q1 — 设置页：方向相同但结构不同，算不算偏离？**
官方是 `SettingsPanel.cs:91-93`（`Axes.Y` + `AutoSizeAxes = Axes.X` + `Width = PANEL_WIDTH`=400）
经 `SettingsOverlay.cs:116` 从右侧滑入的**570px 固定宽抽屉**；我们是从左到右流式、`max-width: 60rem` 居中的整屏。
两者都不是全宽，所以「收窄」这个方向没问题；但**结构**不同（贴右抽屉 vs 居中列）。
`60rem` 无任何官方出处，且该处注释自陈动因是躲 `NotificationTray` 而不是 parity。
⇒ 「保留」是否够，还是应当另外开票把设置页改成官方的贴右抽屉式？
**无法从 `file:line` 判定**——这是范围裁定问题，需要 leader 定。

**Q2 — 结果页 `640px`：内容集合不同，偏离标准怎么套？**
官方 `ResultsScreen.cs` 的全宽是**给 `ScorePanelList`（横向滚动的成绩卡带）和居中按钮条用的**
（`:114-153`）。本项目不做 pp、不做 `ScorePanelList`，结果页本体是一条纵向信息列。
`ResultsScreen.cs:108/114/152` 确实是全宽，按机械判据算偏离；但"改全宽"对一个纵向列来说
等于把内容拉散，未必读作更像官方。
⇒ **本处判"偏离"是按票面机械判据得出的**；实际怎么改（全宽 / 官方那样的居中卡片组）、
还是登记为"结构不同故不适用"，需要实现方或 leader 定。

**Q3 — `MainMenu.svelte:856` 的 `.mm-ticker` 280px：官方是 AutoSize，我们是加限。**
`SongTicker.cs:32` 是 `AutoSizeAxes = Axes.Both`，官方**没有**任何宽度上限（长标题向左生长，
只受 `MainMenu.cs:185-186` 的 `Right = 15, Top = 5` 约束）。我们固定 280px ⇒ 长标题会换行/截断。
这与 D55 是**同向**的"官方无上限、我们加了上限"，但对象是文本块不是屏幕容器，
且 `MainMenu.svelte:838-864` 那段是 05b 已验收的几何（`right: 15px` 照抄官方）。
⇒ 算不算本票范围？**需要 leader 定**（本表按票面「面板自身宽度」的界线暂判"保留"，并在此登记）。

**Q4 — 有没有官方出处能支撑「全局再加一层封顶」？**
我按机械判据扫了官方侧：`git grep -nE 'Width = 640|maxSize|MaxWidth' -- 'osu.Game/Screens/'`
在选歌/结果相关处只命中 `SongSelect.cs:413/415`（那是列上限，不是容器上限）与各处
`MaxWidth`（几乎全是文本换行宽）。**没找到任何"屏幕级容器封顶"的官方对应**。
⇒ 若实现方打算把某处收窄保留下来，本表的 `file:line` 里**没有**能支撑它的官方出处；
需要人判而不是推断。（这条是票面红线「不许把合理推断当依据」的直接后果，如实登记。）

**row 6c 订正存档（2026-10-05，leader 复核官方源码后；保留原文，不覆写）**

> 原「位置」栏：`MenuTipDisplay.svelte:74`；原「我们的值」栏：`.mm-tip { max-width: calc(100% - var(--space-xl) * 2); }`；
> 原「官方语义」栏：宿主 `MainMenu.cs:200-203` 是 `BottomCentre` 流程项；
> 原「理由」栏：官方固定 600px，我们用视口自适应上限——**方向相反（我们更宽）**。
>
> 四处错误：① 行号 stale（`:74` → `:80`）；② 漏引主声明 `width: 520px`（`:80`）；
> ③ 宿主锚点是 `TopCentre`（`MainMenu.cs:202-203`），`BottomCentre` 是**外层**容器（`:195-196`）；
> ④ 「方向相反 / 我们更宽」不成立——有效宽 520 < 官方 600，**我们更窄**。
> 判定「保留」不变（两边都不是全宽），但理由由「方向相反」改为「方向一致、数值不同」。

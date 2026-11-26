# 43：全局版式在宽屏下与官方不符（工具栏被收窄居中、屏幕内容各自封顶）

**Status:** done

**阻塞**：**已解除（2026-10-05）**。原本阻塞于 35c 的提交——本票要动的 `src/screens/SongSelect.svelte` 的
`max-width: 1280px` 正被 35c 改着。**35c 已于 `f2fd3e3` 提交关票**（DEBTS D51/D54 核销见 `6030717`），
文件所有权已释放 ⇒ **本票可直接开工**。

⚠️ **开工前必读（35c 留下的新基准）**：35c 给 `main` 加了 `width: 100%`（治 D54），这**改变**了本票要复核的
几何前提——35c 之前 `main` 按内容收缩（`#app` 的 `place-items: center`），之后才铺满。本票的对照表必须在
**那个新基准**上做，否则会把 35c 刚修好的东西又读成「收窄」。
（`max-width: 1280px` 现在落在 `:1799` 附近——35c 在规则体里插入了大段注释，行号见票面下方「判定汇总」一节。）
**性质**：版式 parity（三维 parity 里的「观感」层——「照结构不照像素」；这条连**结构**都不同）。
**起因**：2026-10-04 05b 视觉轮 r2（1920×1080）的一组图里，工具栏首个条目「主菜单」落在 x≈268 而非贴近左沿。leader 查证官方源码后登记 `.scratch/DEBTS.md` **D55**。

## 观察到的事实（已查证，2026-10-04）

1. **工具栏被收窄居中**：`src/shell/Toolbar.svelte:395` 的 `.toolbar-inner` 有
   `max-width: 90rem`（1440px）+ `margin: 0 auto` + `padding: 0 var(--space-md)`。
   1920 视口下 ⇒ 左沿 = (1920−1440)/2 = 240，首项 ≈ 268。
   **官方**：`Toolbar : OverlayContainer` 外框 `RelativeSizeAxes = Axes.X`
   （`pinned-b11b274d:osu.Game/Overlays/Toolbar/Toolbar.cs:49`），且 `osu.Game/Overlays/Toolbar`
   目录下**零处 `MaxWidth`** ⇒ 内容横跨整个视口，首项贴左。
2. **该值无出处**：`90rem` / `1440px` 在 `design/`、`src/app.css`（令牌）里都搜不到；
   引入提交是 `2192f16`（第 4 波旁路批），票面与设计稿都没有写它。`design/*.html` 里的
   1100/1200px 是**静态稿页面**的框，不是工具栏。
3. **同类收窄还有几处**（本票开工时**逐处按同一判据**复核，不要一并拉平）：
   `src/screens/SongSelect.svelte:1775`（`max-width: 1280px`，`:1765` 注释说「照旧封顶」）、
   `src/settings/SettingsScreen.svelte:356`（`60rem`）、
   `src/screens/Results.svelte:279/455`（结果页列宽）。
   ⇒ **判据**：官方对应容器是否 `RelativeSizeAxes = Axes.X`（或等价的全宽语义）。
   是 ⇒ 收窄是偏离；否（官方本身就有 `Width` 常量 / 居中卡片）⇒ 保留并写明官方出处。

## 官方怎么做（只读参照树）

`git show pinned-b11b274d:<path>` 取（树在 `$OW_REF_ROOT/osu`，**只读，绝不 checkout/switch/reset/stash**）。
重点看：
- `osu.Game/Overlays/Toolbar/Toolbar.cs`（外框尺寸语义、内部 `GridContainer` 的分栏；
  `:135/:145/:155` 附近有若干 `Width = 50` + `Anchor/Origin = TopRight` 的固定宽子项）。
- `osu.Game/Screens/ScalingContainer.cs`（若存在）与窗口缩放的关系——本项目已裁定**不做**官方
  的 `Scaling`/`UIScale` 设置（`.scratch/rebuild/drafts/10-settings-i18n.md:289` 明确排除），
  所以本票**不是**要移植 UI 缩放，而是「在固定 px 的既定路线下，容器该不该全宽」。
- 各屏幕容器的宽度语义（选歌页、设置页、结果页）。

## 要建什么

1. 逐处给出「官方对应容器的宽度语义 + 官方出处行号 + 判定（偏离/保留）」的对照表。
2. **偏离**的处理：按官方改成全宽（或官方那种居中方式），并在源码注释里写下官方出处
   （行号 + 一句为什么）。
3. 若某处官方本身就是固定宽度 ⇒ 保留，但注释里补上出处，并说明「这是官方行为不是我们的收窄」。
4. ⚠️ **不得顺手改 05b 定稿的选歌页几何**：`SongSelect.svelte` 的 `main` 有 05b 的
   logo 让位（`--ss-logo-clearance`）与几何 B 的两列网格，其列表位移实测（1 集 193、12 集 153，
   位移 0）是 05b 的验收证据。你要动 `max-width: 1280px` 时，必须重跑那组检查
   并保持位移 ≤ E+8（若能拿到 05b 的证据脚本就复用，它在 `.tmp/05b-close/visual/`）。
   ⚠️ **行号订正（2026-10-05 调研方现场复核）**：本条原写 `:1775`，那是**登记那一刻**的行号；
   35c 在 `main` 规则体里插入了大段注释之后，`max-width: 1280px` 落在 **`:1799`**，
   而 `:1775` 现在是一行注释文本。**按行号定位时不要用票面这个数**，用 `grep -n` 现查。

## 调研成果（2026-10-05，对照表在 `.tmp/43-research/comparison-table.md`）

**全局结构前提（判定时的共同底座，已核实）**：官方工具栏**根本不在被缩放的屏幕容器里**——
`OsuGame.cs:1151` 的 `topMostOverlayContent` 是挂在游戏根上的兄弟节点，
`OsuGame.cs:1184-1193` 把 `Toolbar` 挂进去；被 `ScalingContainer` 包住的是 `ScreenStack`
（`OsuGameBase.cs:408-419`）。⇒ 官方工具栏既不受 `Scaling`/`UIScale` 影响、也没有宽度上限。
**这条正好证明本票与「不做 UI 缩放」那条裁定不冲突**（判据是固定 px 下容器该不该全宽，两件事本来就分层）。
我们这边的外层 `.toolbar` 已是 `position: fixed; inset: 0 0 auto 0` 全宽，问题只在内层 `.toolbar-inner`。

**判定汇总：14 条判定行 → 判「偏离」2 处、判「保留」11 处、判「前提待 35c」1 处。**

| 判定 | 位置 | 依据 |
| --- | --- | --- |
| **偏离** | `src/shell/Toolbar.svelte:395` `max-width: 90rem` | `Toolbar.cs:49` 外框 `RelativeSizeAxes = Axes.X`，`osu.Game/Overlays/Toolbar` 目录**零处 `MaxWidth`**；`margin: 0 auto` 是官方没有的居中语义 |
| **偏离** | `src/screens/Results.svelte:279` `main { max-width: 640px }` | `ResultsScreen.cs:108/114/152` 三处全宽（`Axes.Both` / `Axes.X`）；官方没有屏幕级封顶。⚠️ 但内容集合差异大，见 Q2 |
| **偏离**（前提已实测） | `src/screens/SongSelect.svelte` 的 `main { max-width: 1280px }` | 官方 `SongSelect.cs:411-416` 无 1280 封顶、宽屏下两栏继续变宽。**2026-10-05 实证（leader 亲眼看图 + 读 JSON 读数，视在 35c 工作树、含其 `width: 100%`）**：1920×1080 下 `main` = `[320, 167.5, 1280, 745]` ⇒ **封顶值 1280 生效、视图变宽它不再变宽**（1280×720 下同为 1280）。这与官方「宽屏下继续变宽」不符 ⇒ **收窄是偏离**。⚠️ 但见下条「与 D54 的关系」——判偏离不等于要立刻改 |

⚠️ **本行的前提已就绪（2026-10-05）**：票面原本写「前提待 35c」，现已满足——35c 的 `width: 100%`
已实测生效（见 `35c-selection-fallbacks.md` 关票证据：1 集 `main` 1280、`list[1]` 193→153、
筛选栏 2→1 行；`<shared-evidence>`）。**上表那一行是 C4 基准上的判定**，
不再是"待"。
⚠️ **但要区分两件事**：`max-width: 1280px` 这条**上限**与 `width: 100%` 那条**撑满**是两条规则，
35c 只加了后者、**没动前者**（票面已叮嘱它别顺手改——那属于本票）。所以本票要在 35c 的
**新基准**上判这个上限该不该留：官方无封顶 ⇒ 机械判偏离；但 05b 的选歌页几何（logo 让位、
两栏网格、`list` 位移不变量）是照这个 1280 版式验收的 ⇒ **改上限前先读 05b 票面与
`.tmp/05b-close/visual/predictions.md` 的 C1–C5，确认动的只有宽度上限、不牵动几何 B**。

**保留的 11 处**（各自都有官方 `file:line` 或「官方无对应容器」的说明）：设置页 `60rem`（官方是
贴右的 570px 固定抽屉，`SettingsPanel.cs:91-93`，方向一致结构不同 → Q1）、面板 4 处 `32rem`
（面板内控件组宽度，官方同类对话框是固定宽居中卡片 `DialogOverlay.cs:54/56-57`）、结果页 `.heatmap 300px`
（⚠️ 与官方 `ResultsScreen.cs:201/213` 的 `Width = 300` **数值撞车纯属巧合**，那是**按钮**宽，表里明确写了不能用它当出处）、
选歌页 mod tooltip `220px`、`MainMenu.svelte:856` 的 `.mm-ticker 280px`（官方 `SongTicker.cs:32` 是
`AutoSizeAxes = Axes.Both`、**无上限** → Q3）、`MenuTipDisplay` 的自适应上限（官方是固定 600px 文本宽）、
设置页滑块 `16rem`、`StoryboardView` 的 `max-width: none`（是**解除**约束，登记只为穷尽）。

**穷尽性**：`grep -rn 'max-width' src/ --include=*.svelte --include=*.css` 返回 16 行 = 14 条 CSS 声明
（表内全覆盖）+ 2 行注释文本；`src/app.css`（令牌层）**零处 `max-width`** ⇒ 不存在令牌层漏网。
`90rem`/`1440px` 全仓只出现在 `Toolbar.svelte:395` 一处，与「该值无出处」的查证一致。

### 开放问题（需 leader/实现方定，调研方如实登记、未推断）

- **Q1 设置页**：官方是贴右的 570px 固定抽屉（`SettingsPanel.cs:91-93` + `SettingsOverlay.cs:116`），
  我们是从左到右流式的居中列。方向一致（都不是全宽）、**结构不同**。要不要另开票改成抽屉式？
- **Q2 结果页 `640px`**：官方全宽是**给横向滚动的成绩卡带 `ScorePanelList` 与居中按钮条用的**
  （`ResultsScreen.cs:114-153`），本项目不做 pp、不做 `ScorePanelList`，结果页是一条纵向信息列。
  机械判据算偏离，但"改全宽"对纵向列未必更像官方。怎么改 / 还是登记为"结构不同故不适用"？
- **Q3 `.mm-ticker 280px`**：官方 `AutoSizeAxes = Axes.Both` **无上限**（长标题向左生长），我们加了限
  ⇒ 与 D55 **同向**（官方无上限、我们加限），但对象是文本块、且那段是 05b 已验收的几何。算不算本票范围？
- **Q4 无出处可援**：机械扫官方侧**找不到任何"屏幕级容器封顶"的对应** ⇒ 若要把某处收窄保留下来，
  现有 `file:line` 里**没有**能支撑它的官方出处（这是红线「不许把合理推断当依据」的直接后果，如实登记）。
- **Q5 四处 `32rem` 是否并成一个令牌**：工程整洁问题、非 parity ⇒ 留实现方。

## 验收条件

1. 对照表（每处一行：文件:行、官方 file:line、判定、理由）。
2. 偏离处改完后：**1920×1080 / 1440×900 / 1280×720 三档**截图对照，工具栏首项左沿与官方
   全宽语义一致（1920 下应贴近视口左沿，不是 240）。
3. 视觉循环 ≥3 轮（改 → 截图 → 用能读图的模型**亲眼看 PNG** → 再改），PNG 入库
   `<shared-evidence>`（不随 `.tmp` 迁移丢失）。顺序必须是**预测先落盘、再截图**。
4. 既有 spec 保持绿：`tests/shell-toolbar-jukebox.spec.ts`（若它断言了工具栏几何，须逐条说明
   改了哪条断言、为什么）、05b 与 35b/35c 的选歌页 spec。
5. `npm run check` 退出 0。

## 三条红线

- **不许把「合理推断」当依据**：每处判定都要有官方 `file:line`。
- **不许写「怎么错都是绿」的断言**。
- 云槽位、本机浏览器禁令照 `CLAUDE.md`（本机不跑浏览器/构建；端到端一律云 GPU，一次一槽位）。

## 关票注记（2026-10-05，leader）

**✅ 关闭。** 两处判「偏离」的已改成官方语义的全宽；判「偏离但保留」的那处转 **43b**。

- **验收条件 1–5 逐条对照见** `.scratch/rebuild/lane-reports-2026-10-01/43-report.md` §6。
  `npm run check` **EXIT=0 / 2075 pass**；视觉证据 `<shared-evidence>`
  （72 PNG / 68 JSON / `SHA256SUMS` 148/148 OK）。
- ⚠️ **验收 3（视觉循环 ≥3 轮）登记为有理由的偏差**：实做 **2 轮完整迭代 + 三视口验收扫**
  （11 次 PNG 读取，含 ptw 对照）。理由是每次改动都由一张亲眼看过的、指出具体缺陷的 PNG 驱动，
  第 3 轮同字节无判别力却要独占 <agent-pool> 唯一云槽位。**不写作「≥3 轮达标」**——详见报告 §4
  （那里同时订正了初版把「三视口」与「三轮迭代」混为一谈的错误）。
- ⚠️ **既有 spec `tests/shell-toolbar-jukebox.spec.ts` 有 2 条红，与本票无关**：`:990`（gap4）与
  `:1153`（item3）在**纯 HEAD `<pruned>`** 上同样红（`Received: 170`）。**单变量实验**
  （同槽位、只把 `SongSelect.svelte` 的 `runEmptySelectionFallback` 首行改成 `return`）⇒ 2 passed
  ⇒ 由 **35c(`f2fd3e3`)** 的「导入完成即自动选中并起播」引入。登记 **DEBTS D59**，转 **35d**。
  本票**未改任何既有断言**（`tests/` 零改动）。
- ⚠️ 实现方自己那次「HEAD 基线」**无效**（`OW_E2E_GPU=0` ⇒ 浏览器没起来；远端 e2e 入口内部二次
  远端整树同步把文件回退盖掉），其结论不引用；有效基线由 leader 亲跑（远端钉住跑法 钉整个 `src/`）。
- **票面判据的不足**（本票暴露）：原判据问「官方**容器**是否 `Axes.X`」，而官方在选歌页把上限
  放在**列**上（`700`）⇒ **43b 的判据改为在「官方承载该意图的那个对象」上做**。
  ⚠️ **2026-10-05 订正（43b）**：上句「列上（`700`）」的 700 是官方**逻辑单位**，16:9 下从不咬合（两内容列各 = 窗口宽一半，1920/1440/1280 下 960/720/640 px）；见 43b 票面「前提订正与 leader 裁定」节与 DEBTS D58 订正。结构改动转 **43c**。
  ⚠️ **2026-10-05 再订正 r2**：上句「16:9 下从不咬合、960/720/640」也错——漏了工具栏让位导致的内层再归一；实为 16:9 **咬合**，官方列 933 / 720 / 622 px（见 D58 尾「推导订正 r2」）。
- 行号订正：`SongSelect.svelte` 的 `max-width: 1280px` 现落在 **`:1833`**（票面 `:1775`、调研表 `:1799` 均已过期）。

## 更正（2026-10-29，leader，46c 第一阶段审查）

上面「全局结构前提」说官方工具栏「根本不在被缩放的屏幕容器里……既不受 `Scaling`/`UIScale` 影响」，后半句不对：`Toolbar` 挂在 `topMostOverlayContent`（`OsuGame.cs:1184-1193`），它在游戏内容里，被外层 `ScalingContainer(ScalingMode.Everything)` 包着（`OsuGame.cs:942`、`OsuGameBase.cs:409`），所以高 40·s1 px。它不在屏幕层（`OsuGame.cs:1108`）里这一点是对的。「没有宽度上限」也仍然成立。46c 据此把工具栏改成 40·s1，见 46c 票面「第一阶段审查」裁定 3。

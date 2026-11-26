# 43b：选歌页的宽度上限封在「列」上（官方语义），不是封在容器上（追加票）

**Status:** done

> ⚠️ **2026-10-05 以「前提订正、零代码改动」关闭**：原题「把上限封在列上」的前提（我方比官方宽 +156、方向明确）经两轮订正证伪——差值随视口变号（−77 / +136 / +234）。结构改动（比例列宽 + 弹性中列 + 列序 + 筛选栏归位）转 **43c**，详情内容转 **43d**，选中行对比度转 **43e**。见文末「关票记录」。

**阻塞**：**无**（43 已关，`SongSelect.svelte` 的所有权已释放）。
**性质**：版式 parity（「观感」层——**结构**不同，不只是像素）。**起因**：43 号票判定该处为「偏离」但保留，
登记 `.scratch/DEBTS.md` **D58**，并把落点写成本票。

## 现象（43 号票实测，`.tmp/43-research/comparison-table.md` 判定行 3 + D58）

官方 `osu.Game/Screens/Select/SongSelect.cs` 的外框 `mainGridContainer` 是
`RelativeSizeAxes = Axes.Both`（`:203-205`）**全宽**，但 `:203` 那行注释逐字写着
`// used for max width implementation`——官方**有**宽度上限，只是上限在**列**上：

- `:409` `float widescreenBonusWidth = Math.Max(0, DrawWidth / DrawHeight - 2f);`
  ⚠️ **`- 2f` 是关键**：加成只在宽高比 > 2.0 时出现。三档验收视口（16:9 = 1.7778）**bonus 恒为 0**。
- `:413` 左列 `new Dimension(GridSizeMode.Relative, 0.5f, maxSize: 700 + widescreenBonusWidth * 100)`
- `:415` 右列 `new Dimension(GridSizeMode.Relative, 0.5f, minSize: 500, maxSize: 700 + widescreenBonusWidth * 300)`
- `:251` `Empty()` —— 中列弹性，多出来的宽全进它，两内容列不跟着涨。

⇒ 16:9 下官方两内容列各 **700**。我方 `src/screens/SongSelect.svelte` 的 `main` 封
`max-width: 1280px`（**容器**上限），且是两列 `.ss-body = minmax(0,1fr) 340px`（无中列弹性）。

**实测账（43 号票）**：1280 视口 → 内容 1212 → `list` **856** / `details` 340。

| 做法 | 1920 下 `list` 宽 | 与官方 700 的差 |
| --- | --- | --- |
| 封 1280（**现状**） | 856 | **+156** |
| 改成全宽 | 1564 | **+864**（反而更远） |
| 抬上限到 1400（= 官方两列之和） | 976 | +276，且 1400 是两列之和不是容器宽，**无官方依据** |

⇒ 现状与官方**方向明确的偏离**（我方列表比官方宽 156px），且 faithful fix 具体、可验收
⇒ 43 号票不做「won't-fix」，另开本票。

⚠️ **43 号票的教训（票面判据的不足）**：原票面判据问「官方对应容器是否 `RelativeSizeAxes = Axes.X`」，
这一行暴露了它的不足——官方容器确实全宽，但**承载宽度意图的是列**。
⇒ **本票判据必须在「官方承载该意图的那个对象」上做（容器 / 列 / 内容块）**，
不是「官方容器全宽 ⇒ 我方不得有上限」。

## 要建什么

1. 先复核官方语义（只读参照树 `pinned-b11b274d`）：确认 `:203-205` / `:251` / `:409` / `:413` / `:415`
   的当前读数，以及 `DrawWidth / DrawHeight` 在该 ruleset 里取的是**屏幕**尺寸还是**容器**尺寸
   （这决定 bonus 在什么视口下真的 > 0）。
2. 给出改法：把上限从 `main` 移到**内容列**（例如 `.ss-list { max-width: 700px }`），
   或在明确论证「两列模型 + 无中列」不适用官方数值后**登记为已接受的偏离并写明理由**。
   **两条路都必须留下官方 `file:line`。**
3. ⚠️ **会重建 05b 已验收的选歌页几何**：`details` 位置、`list` 右缘、`list top` 不变量
   （05b 的 C4 判据；35c 给的新基准是 1 集与 12 集 `list top` 都是 **153**）。
   ⇒ 必须重跑 05b 的那组检查并保持不变量（脚本与预测在 `.tmp/05b-close/visual/`，
   证据在 `<shared-evidence>`），**说明哪些不变量按新几何重新取值、为什么**。
4. 三档视口（1920×1080 / 1440×900 / 1280×720）截图对照 + 拔线对照轮。
5. 视觉循环 ≥3 轮（改 → 截图 → **用能读图的模型亲眼看 PNG** → 再改），PNG 入库
   `<shared-evidence>`（不随 `.tmp` 迁移丢失）。顺序必须是**预测先落盘、再截图**。
6. 既有 spec 保持绿：`tests/05b-*.spec.ts`、`tests/35b-selection-after-replacement.spec.ts`、
   `tests/35c-selection-fallbacks.spec.ts`、`tests/library-management.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`。
7. `npm run check` 退出 0。

## 红线

- **不许把「合理推断」当依据**：每处判定都要有官方 `file:line`。
- **不许把视觉循环的证据目录 mtime 当截图时刻**（43 号票踩过：`.tmp/43-impl/shots-r{1,2,3}` 的
  mtime 是**拷贝证据**的时刻，比真正的截图晚 30 分钟）。
- 云槽位、本机浏览器禁令照 `CLAUDE.md`（本机不跑浏览器/构建；端到端一律云 GPU，一次一槽位）。

## 前提订正与 leader 裁定（2026-10-05；43b 实现方推导、其 advisor 与 leader 各自独立复核）

> 只追加：上文「现象」节的对照表与「方向明确的偏离（+156）」结论**作废**，原文保留作历史。

**订正（单位错配）**：官方 `SongSelect` 活在缩放坐标空间里——`OsuGame.cs:942` `ScalingContainer(Everything)`（`:940` 基准 1024×768）→
`Graphics/Containers/ScalingContainer.cs:86,90` → framework `DrawSizePreservingFillContainer.cs:43-71`（`scale = min(W/1024, H/768)`）。
16:9 逻辑宽 1365.33；`GridContainer.cs:270-271` 先算 `0.5 × span = 682.67`、`:310` 才 clamp ⇒ **700 的上限在 16:9 下从不咬合**，中列为 0，
两内容列各 = 窗口宽的一半（1920/1440/1280 下 **960 / 720 / 640 px**）。我方 `list` 恒 856 px（= min(视口, 1280) − 36 − 32 − 340 − 16）⇒ 差 **−104 / +136 / +216，随视口变号**。
原表的「856 − 700 = +156」是拿官方**逻辑单位**的上限减我方**物理像素**。

**新发现（全仓此前零登记）**：列序镜像——官方详情左（`:210-250`）/ `Empty()`（`:251`）/ 轮播右（`:252-296`），本仓设计稿同向（`design/screen-song-select.html:1172-1173,1199-1200`），
我方 `.ss-list`（`SongSelect.svelte:1455`）在前 = 左、`.ss-details`（`:1577`）在后 = 右。另：官方 `FilterControl` 在轮播列**内部**（`:290-296`），
轮播顶 = `FilterControl.HEIGHT_FROM_SCREEN_TOP + 5`（`:269`，`FilterControl.cs:38` = 131）⇒ 列序、列宽、筛选栏位置与 `list top` 是同一个几何系统。

**leader 裁定**：
1. **43b = 前提订正、零行为改动**：不上 `max-width: 700px`（那是把一个不咬合的逻辑单位上限当 px 列宽，1920 下 −260，比现状更远）。
   改动只在 `SongSelect.svelte` 的注释里（`<script>` 头注释 `:19` 一行 + `<style>` 注释）。⚠️ 不是「字节没变」：Svelte `cssHash` 以 `<style>` 原文算哈希
   （`node_modules/svelte/src/compiler/phases/2-analyze/index.js:547`）⇒ scoped class 名会变；行为中性。
2. **宽度模型 + 列序 + 筛选栏归位 → 43c**（D58 → 43c、新增 D60 → 43c）；**详情列内容 → 43d**（新增 D61）。
3. 「要建什么」**3 与 5 不适用**：零几何改动 ⇒ 05b 不变量没有被重建；视觉循环 ≥3 轮针对的是 UI 改动，本票无规则/取值改动——登记为**不适用**并写理由，**不写成已满足**。**4** 改做**一轮云上测量**（三档视口 + 拔线轮，读 `list`/`details` 宽、`list top`、筛选栏行数、`main` 宽，预测先落盘），在**已提交的树**上跑；**6** 回归 5 份 spec **照跑**（cssHash 变了，且 43/35c 的绿对这些文件已过期）；**7** `npm run check` 照跑。

## 推导订正 r2（2026-10-05；43b 实现方自查 → 其 advisor 独立复算 → leader 亲读源码复算，三方结果相同；只追加）

> 上节「订正（单位错配）」里的「16:9 逻辑宽 1365.33」「700 的上限在 16:9 下从不咬合」「960 / 720 / 640 px」「−104 / +136 / +216」与裁定 1 的「1920 下 −260」**作废**；单位错配的结论本身与三条裁定**不变**（差值仍随视口变号）。

⚠️ **2026-10-05 推导订正 r2（43b 实现方自查 + 其 advisor 独立复算 + leader 亲读源码三方独立复算；只追加）**：<pruned> 写入的「700 在 16:9 下从不咬合 / 官方列 = 窗口宽一半 960·720·640 / 差 −104·+136·+216 / 700px 时 −260」**漏了工具栏让位**——`OsuGame.cs:1722` 给 `ScreenOffsetContainer`（`:1103`，`ScreenContainer = ScalingContainer(ExcludeOverlays)` `:1108` 的父）加 `Padding.Top = toolbarOffset`（`:183`；选歌页工具栏显示：`OsuScreen.cs:46` 默认 `HideOverlaysOnEnter = false`、`OsuGame.cs:1812-1815` ⇒ `Toolbar.Show()`；`Toolbar.cs:26` HEIGHT 40），framework `CompositeDrawable.cs:1688` 的 `ChildSize` 扣掉它，内层 `ScalingDrawSizePreservingFillContainer`（`ScalingContainer.cs:86,118-126`，目标 1024×768）按 framework `DrawSizePreservingFillContainer.cs:47` 以 728/768 = 0.9479 **再归一一次** ⇒ 16:9 屏幕空间 **1440.35 × 768**、`0.5 × span = 720.18 > 700` ⇒ **上限咬合**（两列各 700 单位、中列 `Empty()` 40.35）；16:10 为 1296.32 × 768、不咬合。官方列 **933.1 / 720.0 / 622.1 px**，我方 856 的差 **−77 / +136 / +234**（仍随视口变号 ⇒ 43b 裁定「零行为改动、结构改转 43c」不变）；字面 `700px` 的差 −233 / −20 / +78（只在 1920 更远，1440/1280 反而更近——仍是错的对象：700 是缩放空间单位，对应 px 随窗口在 622～933 间变）。咬合阈值（工具栏显示）：窗口宽高比 > 1.728；bonus > 0：> 1.896。960/720/640 只在工具栏隐藏（Ctrl+T）时成立。另：官方工具栏 40 单位 = 1920×1080 下 56.25 px（1280×720 下 37.5），我方 40 CSS px。leader 此前「`:1108` 内层比值恒为 1、不叠加」的读法即此错，已撤回。

**这次是怎么错的**（给后来者）：三方（实现方、advisor、leader）各自读过同一条缩放链，却**共享了同一个遗漏**——`:1722` 被当成「只扣高度」，没看到它喂给的是一个**会自己重新归一**的嵌套 `DrawSizePreservingFillContainer`。三方同意不等于三次独立复算；推翻它的是实现方自己对 `:1722` 的怀疑 + 从源码逐行重推。

**测量轮结果**（被测提交 `<pruned>`，槽位 `43b`:42066，远端同步 空 overlay，`OW_E2E_GPU=1`，renderer ANGLE NVIDIA RTX 5090）：三档 `list` 856 / `details` 340 / `listTop − main.y` 153 / 筛选栏 1 行 / `main` 1280，预测先落盘、逐数命中；05b C4 在 1280×720 位移 0 ≤ 41.30；拔线轮 ptw（`.ss-list { max-width: 700px }`）LW 按预期红（700 vs 856）；回归 14 份 spec **115 passed / 0 failed**。证据 `<shared-evidence>`、`43b-regress/`。r2 注释订正改了 `<style>` ⇒ cssHash 变 ⇒ 回归须在新字节上重跑后关票。

## 关票记录（2026-10-05，leader）

**订正（cssHash；只追加）**：上文裁定 1（`:80`）「Svelte `cssHash` 以 `<style>` 原文算哈希 ⇒ scoped class 名会变」、裁定 3（`:83`）「cssHash 变了」与 r2 节「r2 注释订正改了 `<style>` ⇒ cssHash 变」**均错**，提交 `<pruned>` / `498d4a8` 的提交信息里同一说法一并作废。
Svelte 5 默认 `cssHash` 在有文件名时**按文件名**取哈希，不读 CSS（`node_modules/svelte/src/compiler/validate-options.js:77-78`）；本仓 `svelte.config.js` 为 `{}`。leader 只读了调用点（`2-analyze/index.js:547`）。
实测（43b 实现方发现、leader 独立复现）：`svelte/compiler` 带文件名编译 `<pruned>` / `<pruned>` / `498d4a8` 三版，hash 都是 `svelte-ggdlz4`（不带文件名时三版各异）；云构建 `498d4a8` 的产物为 `.ss-body.svelte-ggdlz4`。
⇒ 正确说法：**只改注释，scoped class 名不变**。`498d4a8` 上的重跑不是「旧绿过期」，是**在最终字节上的直接测量**。

**收口轮**（被测提交 `498d4a8`，槽位内 `SongSelect.svelte` sha256 `d56add6d…1119`，远端同步 空 overlay，`OW_E2E_GPU=1`，renderer ANGLE NVIDIA RTX 5090）：
- `npm run check`（主工作树、最终字节，`set -o pipefail`）**EXIT=0**（style-blocks 47、svelte-check 1087 文件 0 错 0 警、单测 2075 pass）。
- v1280 测量轮：预测先落盘（20:54:00，截图 0 张），读数与 `<pruned>` 那轮**逐字段相同**（`main` [0,0,1280,745]、list [36,153,856,560]、details [908,153,340,557]、筛选栏 1 行、05b C4 位移 0 ≤ 41.30）。
- 回归 14 份串行 **115 passed / 0 failed / 0 skipped / 0 flaky**，每份通过数与 `<pruned>` 相同；`<pruned>` 改名的用例新标题命中 2、旧标题 0。
- 证据 `<shared-evidence>`（`v1280/` 12/12、`regress/` 42/42、`_run/` 9/9，均在目录内 `sha256sum -c`，leader 复核）；`<pruned>` 那轮在 `43b-measure/`、`43b-regress/`。

**验收逐条**（「要建什么」1–7）：
- 1 官方语义复核 ✅（含 r2 缩放链）。
- 2 取「登记偏离、零改动」✅（D58 → 43c）。
- 3 **重跑 05b 那组检查：已执行，原值通过**（1280×720：`list top` = 153、筛选栏 W = 1 行、C4 位移 0）；「按新几何重新取值」**不适用**（零几何改动）。⚠️ 判别力：C4 的容差 41.30 > 40，而本页唯一已知的位移故障（D54 筛选栏换行）恰是 40 px ⇒ **C4 PASS 对它零信息**；本条真正有判别力的证据是绝对值 `list top = 153` 与 W = 1 行。
- 4 **按裁定改写后的 4**（原文「三档截图对照 + 拔线」→ 改做一轮云上测量：三档 + 拔线，预测先落盘）✅；拔线轮 LW 按预期红，证明尺子有判别力——不是产品侧守护。**三档读数的归属**：1920 / 1440 两档取自 `<pruned>` 轮（`43b-measure/v1920`、`v1440`），`498d4a8` 只复测了 1280 且逐字段相同；两版只差注释、scoped class 名不变 ⇒ 据此沿用。
- 5 视觉循环 ≥3 轮 **不适用**（无规则/取值改动；实现方亲看 <pruned> 轮 7/8 张 + r2 轮 1 张 PNG，不写成已满足）。
- 6 回归 ✅（`498d4a8` 上 14 份 115 passed）。
- 7 check ✅（EXIT=0）。

**全局取舍（非欠账，不进表——DEBTS 规则 4）**：官方工具栏是 40 **逻辑单位**（`Toolbar.cs:26`；1920×1080 下 56.25 px、1280×720 下 37.5 px），我方 `--toolbar-height: 2.5rem` = 40 CSS px（`src/app.css:137`）。这是「我方 UI 不建 1024×768 缩放空间、用响应式布局」这一全局取舍的一个实例（leader 依 spec 故事 346「画面缩放已经由自适应的响应式布局解决」解读；所有者若另有意见再开票）。后果：任何拿官方逻辑单位对照我方 px 的地方都要显式换算（43c 比 `list top` 时须计入）。

**顺带核查**：`SongSelect.svelte:1816`「挂载位置交 leader」描述的是 05b 票面原文，05b 已关（`4921902`）并验收了现挂载位置 ⇒ 不是无落点欠账，不登记。


**偏离登记**：实现方以 `opus` 运行（当时的派活规则：编码用 `sonnet`），原因是 `sonnet` / `haiku` 别名全天解析到不受支持的 `claude-sonnet-5`（HTTP 422）。

**DEBTS 核销**：承接方 = 43b 的只有 D58，已转 43c（不核销）；本票新登记 D60 → 43c、D61 → 43d、D63 → 43e。角色式承接行 D33 / D35 / D37 / D38 所述文件本票未触及。

报告全文归档 `.scratch/rebuild/lane-reports-2026-10-01/43b-report.md`。**✅ 关闭。**

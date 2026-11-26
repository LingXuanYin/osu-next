<!-- 2026-10-05 leader 归档：43b 实现方（opus）两次最终回复原文，未改动。harness 拒绝子 agent 写 .md 报告，故由 leader 代存。
⚠️ 读法：第一部分 ② 里「cssHash 会变」的说法已由实现方自己推翻（r2 部分第 4 条即其订正；另见 43b 票面「关票记录」节）；第一部分 ⓪ 的 r2 数字是正确的、已落库（498d4a8）。 -->

The patch is ready at `.tmp/43b-research/r2/comment-r2.patch` (68 lines; style blocks ok; non-comment lines still identical, 1525/1525). `src/` is untouched and the tree is clean. The advisor has also sent its own self-correction to the leader.

# 43b 报告：测量与回归全部通过，但「700 在 16:9 下从不咬合」是错的，`<pruned>` 里写进去的数字需要订正

被测提交 `<pruned>`（43b 前提订正），分支 `rebuild/lanes-2026-10-01`。云槽位里 `src/screens/SongSelect.svelte` 的 sha256 是 `3bdd6291…cdd7`，与提交版、我跑 `npm run check` 的字节、预测冻结时的字节四者相同（空 overlay，`overlayFiles=0`）。

## ⓪ 先看这条：提交里有一个错误的结论（我自查出来，advisor 已独立复算，结果相同）

`<pruned>` 写的「700 在 16:9 下从不咬合 / 官方列 = 窗口宽一半 960/720/640 / 差 −104/+136/+216」**是错的**。原因是我的推导漏了工具栏让位（你在 43c 里点了 `OsuGame.cs:1722`，但只当成扣高度，没算进内层缩放）：
- `ScreenOffsetContainer`（`OsuGame.cs:1103`）是 `ScreenContainer = ScalingContainer(ExcludeOverlays)`（`:1108`）的父容器，`:1722` 给它加了 `Padding.Top = toolbarOffset`。
- `toolbarOffset` 在 `:183` 定义，选歌页上是 40 单位：`SongSelect : ScreenWithBeatmapBackground : OsuScreen` 都没覆写 `HideOverlaysOnEnter`（`OsuScreen.cs:46` 默认 false），所以 `:1812-1815` 会 `Toolbar.Show()`；工具栏尺寸见 `Toolbar.cs:49-50`，显示时位置见 `:289`。
- framework `CompositeDrawable.cs:1688` 的 `ChildSize` 会扣掉这个 padding，于是内层 `DrawSizePreservingFillContainer.cs:47` 按 728/768 = 0.9479 重新归一。**我之前说「内层缩放恒为 1」是错的。**
- 结果：16:9 下 `SongSelect` 的 DrawSize 是 **1440.35 × 768 单位**，`0.5 × span = 720.18 > 700`，**上限咬合**，两列各 700 单位，中列 `Empty()` 为 40.35 单位。

| 视口 | 屏幕空间（单位） | 上限咬合？ | 官方列（px） | 我方 856 的差 | 直接写 `max-width: 700px` 的差 |
|---|---|---|---|---|---|
| 1920×1080 | 1440.35×768 | 是 | **933.1** | **−77** | −233 |
| 1440×900 | 1296.32×768 | 否 | **720.0** | **+136** | −20 |
| 1280×720 | 1440.35×768 | 是 | **622.1** | **+234** | +78 |

咬合阈值（工具栏显示时）是窗口宽高比 > 1.728；`bonus > 0` 的阈值是 > 1.896。960/720/640 只在工具栏隐藏时成立。

**你的裁定不受影响**：差值仍随视口变号，仍是单位错配，仍是零行为改动，结构改仍转 43c。要改的是数字，以及 43c 的一条验收设计：43c `:56` 写的「16:9 下上限永不咬合，只有宽屏档能区分」不成立。1920×1080 本身就能区分有没有上限（933 vs 960）。

带错数字的已提交位置：`SongSelect.svelte`（8 行，我的注释）、D58 尾、43b 票面 3 行、43c 4 行、README 167，以及 `<pruned>` 的提交信息。

## ① 官方复核
- `:203-205`、`:251`、`:409`、`:413`、`:415` 的读数与票面一致。
- `DrawWidth / DrawHeight` 取的是**屏幕（SongSelect 自身容器）在缩放空间里的尺寸**，不是窗口像素（`Drawable.cs:830`：父坐标系里的尺寸）。缩放链见 ⓪。

## ② 选 (b)，零行为改动
- 只改了 `src/screens/SongSelect.svelte` 的注释，已随 `<pruned>` 提交。
- 剥掉注释后与上一版 1525/1525 行逐行相同。按你的口径写成「行为中性：CSS 与标记一致改名，无规则/取值变化」：我核过 cssHash 是用 `<style>` 原文算的（`2-analyze/index.js:546-551`），所以 scoped class 名会变。
- 订正用的注释改法已备好，**没动 `src/`**：`.tmp/43b-research/r2/comment-r2.patch`（剥注释后仍 1525/1525 相同，样式块检查通过）。
- ⚠️ 要不要应用由你定：任何 `<style>` 注释改动都会改 cssHash，那 115 条回归绿就会对新字节过期，需要再上云跑一遍（约 20 分钟）。

## ③ 三档读数与拔线轮
槽位 `43b`:42066，`OW_E2E_GPU=1`，renderer 为 ANGLE NVIDIA RTX 5090。预测（`.tmp/43b-verify/predictions.md`）落盘在截图之前，所有预测数逐个命中，包括我事先点名最没把握的 1440 下 `main.y = 77.5`。

| 视口 | `main` | list | details 左沿/宽 | `listTop − main.y` | 筛选栏 |
|---|---|---|---|---|---|
| 1920×1080 | [320, 167.5, 1280, 745] | 856 | 1228 / 340 | 153 | 1 行 |
| 1440×900 | [80, 77.5, 1280, 745] | 856 | 988 / 340 | 153 | 1 行 |
| 1280×720 | [0, 0, 1280, 745] | 856 | 908 / 340 | 153 | 1 行 |

1 集和 12 集读数相同。

**拔线轮 ptw**（1920 视口，在槽位副本里给 `.ss-list` 加 `max-width: 700px`）：
- 整轮只 sync 一次，补丁用 grep 确认落在 `.ss-list` 规则内。
- list 宽 = 700（预期红，读数 700 vs 856），details 位置不动，list 与 details 之间空出 172px。
- 它证明的是**这把尺子能分辨列宽变化**。本票零行为改动，所以它不是产品侧的守护。

## ④ 视觉轮次
- 按你的裁定登记为**不适用**（无规则/取值改动），**没有**写成「≥3 轮达标」，也不存在迭代轮。
- 我亲眼看了 7/8 张 PNG：v1920、v1440、v1280 各两张，加 ptw-02。
- 没看 ptw-01：它的读数与 ptw-02 完全相同。
- 截图时刻以远端记的时间为准：首张是 11:34:23Z。预测落盘在 19:21:43（宿主时钟，约等于容器 19:21:53），早了约 12.5 分钟。
- 冻结记录写的 `head=<pruned>` 是你提交前的 HEAD，冻结时的 sha 与提交后的字节相同。

## ⑤ 05b C4 不变量
- **C4 原样执行**：只在 1280×720 判，1 集和 12 集位移都是 0 ≤ E+8 = 41.30（E = 33.302，由实测球径 48 和槽位源码常量推出）。
- 1920 和 1440 下只记数不判（`main` 垂直居中，绝对 list top 不可比，43 号票同口径）。
- 我额外加了两条：所有视口的 `listTop − main.y = 153`；720 下位移绝对值 ≤ 0.5。全部通过。
- 原值 → 新值（都来自 35c/D54，不是本票引起的，43 号票已在用）：
  - C4 的 1 集基准 193 → 153。
  - W（筛选栏不新增换行）的 1 集基准 2 行 → 1 行。
- 本票的几何**没有让任何不变量需要重新取值**。

## ⑥ 回归与 check
- 14 份 spec 串行跑，每份直接调 `<remote-runner>`：**115 passed / 0 failed / 0 skipped**，`browserType.launch` 出现 0 次。
  - 10 份 `05b-*`，35b 2、35c 5、library-management 7、shell-toolbar-jukebox 30。
  - `<pruned>` 改过的新用例标题确实跑到了（新标题 2 次命中、旧标题 0 次）。
- `npm run check`（在最终字节上）**EXIT=0**：svelte-check 1087 个文件 0 错 0 警，单测 2075 pass。

## ⑦ 没做的、不确定的、我自己的错
- **偏离登记**：我以 `opus` 运行，违反「编码用 sonnet」。原因是 `sonnet`/`haiku` 别名全天返回 422。
- **我自己的错（都已订正，按次序）**：
  - 把 856 错解释成「860 − 4px 滚动条槽」，提交前改正。
  - 测量脚本初稿有三处错：借用了 05b 的判据名 W、内边距写错、在所有视口判绝对 list top。截图前全部改好，并补上 GPU 启动参数。
  - v1920 归档的 `RETAINED.txt` 把 PNG mtime 标成截图时刻。实测 `/work` 是 9p 挂载，mtime 比容器时钟慢约 10.5s，那个值其实是拉回本机的时刻。已追加 `CORRECTION-RETAINED.txt`，原件没改。
  - ⓪ 那条是最大的一个。
- **新发现、未登记**：选歌页选中行的文字对比度只有 **1.29:1**（副行 2.32:1），截图里一眼可见。可粘贴的 D63 行在下面。
- **旁注，你定是否登记**：官方工具栏是 40 **单位**，1920×1080 下是 56.25px；我方是 40 CSS px。这属于「不建缩放空间」这一全局取舍（spec:1287）的一个体现。43c 比较 `list top` 时要算进去。
- 没测 21:9 以上的视口。

## 可粘贴文本（DEBTS / 票面 / README 按你的规则由你落，我没碰）

D58 现状栏追加：
```
⚠️ 2026-10-05 推导订正 r2（43b 实现方自查 + advisor 独立复算）：<pruned> 写入的「700 在 16:9 下从不咬合 / 官方列 = 窗口宽一半 960·720·640 / 差 −104·+136·+216」漏了工具栏让位——`OsuGame.cs:1722` 给 `ScreenOffsetContainer`（`:1103`，`ScreenContainer` 的父）加 `Padding.Top = toolbarOffset`（`:183`，选歌页 = 40 单位），framework `CompositeDrawable.cs:1688` 的 `ChildSize` 扣掉它，内层 `DrawSizePreservingFillContainer.cs:47` 以 728/768 重新归一 ⇒ 16:9 屏幕空间 1440.35×768、`0.5×span = 720.18 > 700` ⇒ 上限咬合（两列各 700 单位、中列 40.35）。官方列 933 / 720 / 622 px，我方 856 的差 −77 / +136 / +234（仍随视口变号 ⇒ 43b 裁定不变）；字面 700px 的差 −233 / −20 / +78。工具栏隐藏时才是 960/720/640。
```

D63 新行：
```
| D63 | **选歌页选中行文字几乎不可读**：`.ss-row.active { background: var(--accent-subtle, rgba(140,120,255,0.16)) }`，而 `--accent-subtle` = `hsl(var(--accent-h) 45% 88%)`（`src/app.css:87`，`--accent-h: 268`，不透明浅紫）；行是 `<div role="button">`，标题 `.ss-row-title` 不设色、继承 `main` 的 `color: var(--text-primary)`（= `--gray-50`）⇒ 对比度 **1.29:1**，副行 `--text-muted`（`--gray-400`）⇒ **2.32:1**（WCAG AA 正文 4.5:1）。同一声明的回退值是 16% 淡染（叠在暗底上约 14.3:1）⇒ 作者意图是淡染；该令牌在 `JukeboxPopover.svelte:218/264` 当**文字色**用，这里当**背景**用 = 令牌误用。`3b7d9e0` 起即如此。 | 2026-10-05 43b 测量轮看图（`<shared-evidence>` 首行）+ 对比度计算；advisor 独立复算 1.29:1 / 14.3:1 | **43c**（重排轮播列时重做行样式；若要先止血，可另开一行令牌替换的小票） | 🔴 未开工 |
```

README 167 状态栏追加：
```
2026-10-05 测量轮（槽位 43b:42066，<pruned>，空 overlay，OW_E2E_GPU=1）：三档 list 856 / details 340 / listTop−main.y 153 / 筛选栏 1 行，预测先落盘、逐数命中；05b C4 在 1280×720 位移 0 ≤ 41.30；拔线轮 LW 按预期红（仪器有判别力）；回归 14 份 spec 115 passed / 0 failed；npm run check EXIT=0。视觉循环 ≥3 轮：不适用（leader 裁定，无规则/取值改动）。⚠️ 偏离：实现方以 opus 运行（sonnet/haiku 别名全天 422）。⚠️ 推导订正 r2 见 D58 尾。证据 <shared-evidence>
```
另：README 167 的标题「宽度上限封在列上」现在描述的是 43c 要做的事，不是 43b 实际做的事。按只追加的惯例可以不改，但值得在报告里提一句。

43c 前提追加（引用上表 `:21-22` 与 `:56`）：
```
⚠️ 2026-10-05 前提订正 r2：上表「16:9 下逻辑宽 1365.33 … 上限不咬合，中列 = 0，两内容列各为窗口宽的一半（960/720/640）」与 `:56`「16:9 下上限永不咬合，只有宽屏档能区分」不成立——工具栏让位（`OsuGame.cs:1722` → `CompositeDrawable.cs:1688` → `DrawSizePreservingFillContainer.cs:47`）使 16:9 屏幕空间为 1440.35×768，上限咬合：两列各 700 单位 + 中列 40.35（≈48.6% | 2.8% | 48.6%），列 px 933.1 / 720.0 / 622.1；咬合阈值宽高比 > 1.728，bonus 阈值 > 1.896（工具栏显示时）。⇒ 1920×1080 本身就能区分「有上限 / 无上限」（933 vs 960）。另：官方工具栏是 40 单位（1920×1080 下 56.25px），比较 list top 时须计入。
```

提交信息里的错误按惯例加一条订正提交，例如：`43b 订正 r2：16:9 下 700 上限实际咬合（工具栏让位），官方列 933/720/622、差 −77/+136/+234；裁定不变`。

## 收尾
- 槽位已释放：远端清理（槽位 43b）退出码 0，槽位目录本身已删，42066 无监听，<chat> 已声明（msg 45）。
- 工作树干净。`.scratch/` 我一个字节没动。

## 文件
- 测量证据：`<shared-evidence>`（v1920、v1440、v1280、ptw 四个目录，共 8 张 PNG，外加 `_run/` 运行日志）
- 回归证据：`<shared-evidence>`
- 所有 `SHA256SUMS` 都在各自目录内用 `sha256sum -c` 校验通过：测量 13/12/12/13 与 `_run` 9/9，回归 46/46。
- 本机：
  - `.tmp/43b-verify/`（预测、冻结记录、脚本、云驱动、各轮 sha）
  - `.tmp/43b-research/derivation.txt`（r1，有误）
  - `.tmp/43b-research/derivation-r2.txt`（r2，正确）
  - `.tmp/43b-research/r2/comment-r2.patch`
  - `.tmp/43b-check/`（check 日志与退出码）

---

# 附：r2 收口轮（被测提交 498d4a8）

The r2 close-out round passed: on `498d4a8` the v1280 geometry is identical to the `<pruned>` round, field by field, and the 14 regression specs give 115 passed / 0 failed. Nothing went red, so no diagnosis was needed and no code was changed.

**Bytes under test:** commit `498d4a8`. The working copy, the committed file and the slot copy of `src/screens/SongSelect.svelte` all have sha256 `d56add6d…1119`. The slot was pinned with an empty overlay, and it still held these bytes after the last spec finished.

**1. `npm run check`** (main worktree, final bytes, `set -o pipefail`): **EXIT=0**. Style blocks 47 ok, svelte-check 1087 files with 0 errors and 0 warnings, unit tests 2075 pass / 0 fail.

**2. v1280 geometry round:**
- **Prediction first:** it was written and frozen at 20:54:00 (container clock) with 0 screenshots taken; capture started at 12:55:18Z (20:55 local). The script is the same file as before (sha `f267ec7c…`).
- **Readings vs `<pruned>`:**

| field | `<pruned>` | `498d4a8` |
|---|---|---|
| `main` | [0, 0, 1280, 745] | [0, 0, 1280, 745] |
| list | [36, 153, 856, 560] | [36, 153, 856, 560] |
| details | [908, 153, 340, 557] | [908, 153, 340, 557] |
| filter bar | 1 line | 1 line |
| logo ball | 48 | 48 |
| computed padding / grid | 36 / 32 / `856px 340px` | 36 / 32 / `856px 340px` |

  Every check passed for both the 1-set and 12-set libraries, including 05b's C4 (shift 0 ≤ 41.30). The renderer was ANGLE NVIDIA RTX 5090. I looked at the 12-set PNG myself; it renders the same as the `<pruned>` round.

**3. Regression, 14 specs run one at a time:**
- **Total:** 115 passed, 0 failed / skipped / flaky, 0 browser-launch errors. The per-spec pass counts match `<pruned>` exactly:

| spec | passed |
|---|---|
| `05b-confirm-dialog-stacking` | 2 |
| `05b-main-menu-overlay-gating` | 31 |
| `05b-main-menu-routing` | 7 |
| `05b-marquee-next-track` | 1 |
| `05b-menu-bootstrap-pick` | 1 |
| `05b-menu-kiai-visualiser` | 17 |
| `05b-menu-tips` | 1 |
| `05b-r11-blend-additive` | 3 |
| `05b-r11-d28-arms` | 7 |
| `05b-skin-menu-background` | 1 |
| `35b-selection-after-replacement` | 2 |
| `35c-selection-fallbacks` | 5 |
| `library-management` | 7 |
| `shell-toolbar-jukebox` | 30 |

- **Test title:** the corrected title in `shell-toolbar-jukebox` from `<pruned>` ran (2 hits, old title 0).

**4. The "cssHash changes" premise was wrong** (you have already confirmed this and posted <chat> msg 47). Svelte 5's default `cssHash` hashes the filename, not the CSS, and `svelte.config.js` is `{}`. Compiling both versions gives `svelte-ggdlz4`, and the real cloud build of `498d4a8` emits `.ss-body.svelte-ggdlz4`. So the class names did not change. This round is a direct measurement on the final bytes, not a replacement for an expired green.

**5. Slot released.** the remote cleanup (slot 43b) exited 0 and the slot directory itself is deleted. `slots/` is empty, there are no leftover processes, and 42066 is not listening. The release is declared in the <chat> (msg 48). The worktree is clean, and I did not touch `.scratch/`.

Evidence is in `<shared-evidence>`. Each manifest was checked with `sha256sum -c` inside its own directory: `v1280/` 12/12, `regress/` 42/42, `_run/` 9/9 (check log, driver scripts, hash-comparison script and its output). Local working files are in `<remote-workdir>/.tmp/43b-r2/`.

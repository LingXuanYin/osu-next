# c-sweep 段报告（50k，2026-11-16）

> 实现方写不了 `.md` 文件，这份由 leader 照它返回的全文整理入库。证据在同名子目录 `c-sweep/`（check、screenshots、remote、e2e-16d、verify、impeccable；日志存成 `.log.txt`，因为 `.gitignore` 会忽略 `*.log`）。

## 分支与提交

分支 `impl/c-sweep`，基于 `84705774`。

- `9d688cfb`：删残留代码、对齐注释，28 个文件。
- `a9b5fb52`：删 SongSelect 眼睛图标的 `vertical-align`，改 backgroundVisuals 的注释。
- `<pruned>`：证据，72 个文件，没有代码改动。

实现方没有把集成分支最新提交并进自己的分支。leader 并入 `8a03abd5`（多了 c-ins7 的测试改动）后重跑了 check。

## check

`a9b5fb52` 上：
- 样式结构 106 个文件正常。
- svelte-check 1601 个文件，0 错误、0 警告（原先常驻的 `SongSelect.svelte` vertical-align 警告已经没了）。
- 单测 9441/9441。基线是 9455，差的 14 条就是删掉的用例。

## 逐项处置

全部是删除和改注释，没有新行为，所以没有先红的用例。

1. **过渡屏时间轴**：删掉 `backgroundBrightness`、`BACKGROUND_FADE_MS`、`backgroundBrightnessAt`，以及入场曲线上同名的方法，相关用例 4 条一并删除。
2. **taiko**：删掉 `legacySwellRemainingHits.ts` 和它的测试。
3. **InputCapture**：`attachInputCapture` 去掉 `onAction` 参数，Gameplay 里原先传的 `undefined` 也一并去掉，`onActionRelease` 仍是第 4 个参数。测试改为检查 down 事件的 actionId。
4. **applyImportedSkin**：去掉没用到的字节参数，接口、实现、调用处、测试夹具同步改。
5. **App.svelte 通知托盘**：去掉 `screen.name === 'intro'` 这个条件。它永远不生效：intro 时 `notificationsProcessingFor` 返回 false，而托盘挂在 `{#if notificationsEnabled}` 之下。
6. **`--surface-hover` 令牌**：从 `app.css` 和 `_tokens.css` 删除，代码里已经没有 `var(--surface-hover` 的消费者。
7. **注释对齐**：AudioManager 低通、Gameplay `__owComboColourAt`、PlayerLoader 压暗、backgroundVisuals 亮度来源。
8. **SongSelect**：删掉 `.ss-spread-eye :global(.icon)` 的 `vertical-align: top`，它在块级 svg 上不生效。
9. **跳过**：`src/modes/mania/ManiaArgonStage.ts:19` 跨模式导入 catchGlow。brief 要求跳过，它不是死代码。

## 回归

远端（rev `a9b5fb52`），30 个 spec 分两份清单（`c-sweep/remote/manifest-A.txt`、`manifest-B.txt`）：

- A（18 个 spec）：块 1 111 过、1 红，块 2 45 过。
- B（12 个 spec）：164 + 31 全过。

唯一的红是 `tests/16d-restart-loader.spec.ts:257`，判为偶发：
- 之后本机 1 次、远端整文件复跑 1 次、`--repeat-each=6` 6 次，共 8 次全绿，基线上也没出现过。
- 同一份 spec 的 `:433` 在基线 `84705774` 上远端、本机都红，是既有的红（87）。

## 选歌页像素对比

删改前（`84705774`）和删改后（`a9b5fb52`），展开集合的静息态、悬停态各截一张。截图前定住了 CSS 动画、集合 UUID（它决定三角纹种子）、`--beat-pulse` 和 `.pl-pulse`：

- 删改后对删改前：悬停差 2 px，静息差 4 px，最大通道差 1。
- 两次基线运行之间：悬停差 198 px，静息差 2 px。这 198 px 都在右下角的 osu! 大 logo 上（节拍动画没有定住）。

几何快照：254 个元素的盒、display、透明度、变换、动画名与属性逐字段相同。图标的 computed `vertical-align` 从 `top` 变成 `-2px`，是预期的改动。

结论：像素一致，差异在噪声水平内。

impeccable：改过的六个文件，结果都是 `[]`。

## 旁支（实现方报回，leader 已登记）

- 两个渲染器测试套件的注释过时，`applyImportedSkin` 在生产代码里没有调用点：开成 111。
  - 位置：`src/modes/mania/maniaRendererTestKit.mts:6-7`、`src/modes/taiko/taikoRendererTestKit.mts:8-10`。
  - 两处注释还写着 apply / clear 会写 IndexedDB；39l 之后只改内存（`src/skin/currentSkin.ts:240-245`）。
- `src/screens/SongSelect.svelte:859`：三角纹种子取自面板键的哈希，而面板键里含导入时生成的 UUID（`src/storage/kvStore.ts:107-109`）。所以只要先导入夹具再截图，三角纹每次都不一样。已追加到 104。
- `tests/16d-restart-loader.spec.ts:50`、`:70`：探针的假定和实现对不上（已在 87）。
- `src/shell/loadingSpinnerRules.ts:47` 的注释指向 loaderTimeline 的同名 `tween`。leader 核过，`tween` 仍在 `loaderTimeline.ts:117`，注释有效。

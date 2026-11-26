# c-perfdiag 实现报告（277 → 281）

分支 `impl/c-perfdiag`，起点集成分支 `9ee6b9e0`。证据在同名目录 `c-perfdiag/<票号>/`。远端都是 RTX 4090 D（Linux + NVIDIA），量的时候都关 tracing 快照（`test.use({ trace: 'off' })`）。
诊断 spec 只提交在临时分支上（`tmp/c-perfdiag-diag`、`tmp/c-perfdiag-281diag`），交付时删掉；副本在证据目录里（`*-spec.ts.txt`）。

## 结论

| 票 | 处置 | 先红 / 读数 |
|---|---|---|
| 277 主菜单空闲每帧有人把布局写脏 | **核对不成立，不改**。稳态里没有人把布局写脏：每帧强制布局 0 次。读取段每帧付的是一次强制**样式**重算（23–25 个元素，0.5–0.8 ms），来源是 logo 三角纹与提示卡的动画每帧的样式失效，这笔账帧末本来就要付。6–8 ms 的读数落在开机后抽屉预编副本那 1–2 s 里，不是空闲稳态。 | 无用例（见 277 节） |
| 281 对伪元素建动画连带强制样式与布局 | `PanelLayers.svelte` 那一处**做了**：点面板时键盘选中层不再在点击任务里读 `::after` 的计算样式、建动画。`SongSelect.svelte` 的 Options 动作按钮那一处**不改**：只在悬停进出的指针任务里，1.4 ms。**坏消息**：点击任务的总账几乎没少，那 6.3 ms 的整列样式重算转给了下一个读几何的 `listScrollTopNow`（范围外，交回）。 | 先红 `2a6f8ce9`（临时分支 `82101d41`）远端 ×3 全红；改后 `261d0fc8`（临时分支 `786b1fb8`）×3 全绿；并入后 `<pruned>` ×3 全绿 |

## 277

### 核对

- `SharedLogo.svelte:268-279` 的 `readFrameInput` 每帧在读取段（`shell/frameReads.ts`，`main.ts:18` 起的每帧第一个 rAF 回调）里读 `layerEl.getBoundingClientRect()`（`:273`）。brief 引用的行号与当前代码一致。
- 268 报告的 6–8 ms（`c-loader2/268/menudiag-9ebc8b7f.txt`）是本机诊断构建、点 logo 之后再等 1.2 s 时读到的。那个时刻正好落在抽屉预编副本的窗口里（见下）。

### 诊断 1：正式构建与不压缩构建各一遍（`c-perfdiag-diag-min-1` / `-nomin-1`）

主菜单 Initial / 展开两态，视差开 / 关，片头后停 1.5 s 起量：先页内计时 2 s（包住 `getBoundingClientRect`），再录 2 s trace（带强制排版的 JS 栈与失效追踪）。

- trace（`277/diag1-*-trace-summary.txt`）：2 s 窗口 117–121 帧，`Layout` 只有 2–21 次；每帧都有一次 `readFrameInput` 的强制 `UpdateLayoutTree`（117–121 次，合计 81–92 ms，即每帧 0.7 ms 左右）。没有逐帧的强制 `Layout`。
- 失效追踪：每帧的样式失效几乎全是 `Animation`（2832–2920 次落在 logo 三角纹的 24 个 `svg.shape` 上，每帧 1 次落在提示卡 `.mm-tip-card` 上，工具栏时钟指针走动时 3 个指针各 1 次），其余是 rAF 里共享 logo 自己的写入（`setMotion` / `writePulse`，排在读取段之后，不在本帧被读取段付账）。
- 页内计时（`277/diag1-*-pagetiming.txt`）：P50 0.6–1.6 ms，P90 却到 5–8 ms，最大 17.7 ms。尖峰成段出现：约 0.45 s 一段，间隔约 0.85 s。trace 窗口里没有这样的尖峰，诊断 2 专门查它。

### 诊断 2：分开开机预热与稳态，再停掉动画对照（`c-perfdiag-277-diag2-1`，`0d66d7a3`，正式构建）

- **warm-up**：从开机起连续计时到抽屉预编做完（`.settings-overlay[data-raster-warm=done]`），每帧记下抽屉副本的状态（`data-leaving`、`subpanel-open`）。
- **steady**：预编做完 1 s 之后量 3 s（页内计时）+ 2 s（trace）。
- **paused**：同 steady，但先停掉 logo 三角纹（`.shared-logo .shape { animation-play-state: paused }`）、藏起提示卡。

读取段每帧第一次读几何的耗时（ms，`277/diag2-*-pagetiming.txt`）：

| 档 | Initial P50 / P90 / max | 展开 P50 / P90 / max |
|---|---|---|
| 预编副本在场的帧（`data-leaving`） | 1.7 / 9.0 / 21.4（106 帧） | 1.6 / 6.6 / 15.8（117 帧） |
| 稳态 | 0.5 / 0.6 / 1.6 | 0.6 / 0.8 / 3.6 |
| 稳态，停掉三角纹与提示卡 | 0 / 0 / 0.1 | 0 / 0.1 / 0.1 |

trace（`277/diag2-trace-summary.txt`，每 2 s 133 帧）：

| 档 | 强制样式重算 / 帧 | 帧末样式重算 / 帧 | 每帧样式合计 | 强制 Layout | 帧末 Layout |
|---|---|---|---|---|---|
| Initial 稳态 | 0.70 ms（平均 23 个元素） | 0.22 ms | 0.92 ms | 0 | 0 |
| Initial 停动画 | 0.04 ms | 0.29 ms | 0.32 ms | 0 | 0 |
| 展开 稳态 | 0.81 ms（23 个元素） | 0.29 ms | 1.10 ms | 0 | 0 |
| 展开 停动画 | 0.03 ms | 0.31 ms | 0.34 ms | 0 | 0 |

### 定性

1. **稳态里没有人把布局写脏**。强制 Layout 与帧末 Layout 都是 0。
2. 读取段每帧付的强制样式重算，来源是正在跑的 CSS / Web 动画：logo 球面三角纹的 24 条 `tri-rise`（`src/shell/Triangles.svelte:178`）与提示卡的进出场（`MenuTipDisplay.svelte:81`）。Chromium 每帧在 rAF 之前推进动画，同时给这些元素记样式失效（trace 里的 `Animation` 失效），读取段第一次读几何就把它们算掉。停掉这两处动画，强制重算降到每帧 0.03–0.04 ms。
3. 这笔账不是读取段多出来的：停动画前后，帧末那一遍都是 0.22–0.31 ms，每帧样式合计只差动画那 0.6–0.8 ms。读取段不读，这 0.6–0.8 ms 也在帧末付。挪走读取段换不来什么，所以不改。
4. 268 看到的 6–8 ms 是**抽屉预编副本**（`App.svelte:501` → `drawerAnimator.ts:160` 的 `prewarmDrawerRaster`（行号按并入 280 之后））在场的那些帧。副本在主菜单出现 2 s 后开始，其中 `subpanel-open` 开、合各等 800 ms（`drawerAnimator.ts:231-240`），这两段里抽屉的布局过渡每帧都要重排。warm-up trace（`277/diag2-warmup-trace-frames.txt`，约 2.2–3.5 s）每帧在读取段里强制样式 60 个元素 2–4.7 ms、强制 Layout 3–7 ms，帧末不再排版。每帧仍只排一次版，也不是重复的账。它是一次性的，只在开机后 2–5 s 出现。是否值得把副本的子面板开合改成不排版的写法，交回 leader（见「范围外」）。

### 判据与用例

不写用例：稳态的强制布局本来就是 0，没有可修的写入方。读数与方法在上面，诊断 spec 副本 `277/diag1-spec.ts.txt`、`277/diag2-spec.ts.txt`，汇总脚本 `277/frames.cjs.txt`、`277/sum277.cjs.txt`。

## 281

### 核对

- `PanelLayers.svelte:125-127`（brief 引用）是 `startKeyboardFade` 里对 `::after` 的两条 `animateNow`；调用方是键盘选中层的 `$effect`，非首挂路径先 `getComputedStyle(host, '::after').opacity` 取起点再建动画（改前 `:113`）。首挂路径 261 已挪进 rAF。行号与当前代码一致。
- `SongSelect.svelte:4297-4305`（brief 引用）是 Options 弹层动作按钮的悬停高光（`optionsButtonFeedback` 的 `onOver` / `onOut`，挂在 `pointerover` / `pointerout` 上），行号一致。

### 诊断（`c-perfdiag-diag-nomin-1`，`1b6d262b` = 起点 + 诊断 spec + 不压缩构建；trace 带强制排版的 JS 栈，关 tracing 快照）

8 个集合 × 3 难度，选歌页进场停 2 s 后：点两次同一集合里的另一条难度、按两次方向键、点另一个集合、打开 Options 弹层、悬停一个动作按钮进 / 出、点它。每个动作前打 mark，列出之后 400 ms 内每个顶层任务里的 `UpdateLayoutTree` / `Layout` 与栈（`281/diag-before-1b6d262b-input-tasks.txt`、`281/diag-before-1b6d262b-by-stack.txt`；spec 副本 `281/diag-spec.ts.txt`）。

| 位置 | 落在哪类任务 | 读数 |
|---|---|---|
| `PanelLayers` 非首挂（点难度行） | **点击任务**（`pointerdown … click`，同一个任务里的 Svelte 刷新跑 effect） | 新键盘行 `getComputedStyle(…'::after').opacity` 强制样式重算 164 个元素 6.54 / 6.43 ms；旧键盘行 0.27 / 0.47 ms。随后的 `animate({ pseudoElement })` 这时样式已干净，不再单独付账 |
| `PanelLayers` 非首挂（方向键） | rAF（键盘遍历走每帧合并槽，`SongSelect.svelte` 的 `runQueuedTraversal`） | 7.11 / 5.66 ms（164–168 个元素） |
| `PanelLayers` 点另一个集合 | — | 新面板走首挂路径（261 已挪进 rAF），没有出现在点击任务里 |
| Options 动作按钮悬停 | `pointerover` 任务 | `cancelHighlight` 的 `getAnimations({ subtree: true })` 强制 6 个元素 1.39 ms；`onOut` 不付账 |
| Options 动作按钮点击 | 点击任务 | 按钮自己的闪光重启（`onClick` 的 `offsetWidth`）样式 0.65 ms + 布局 0.39 ms，不是伪元素动画。同一任务里关弹层后 `focusSearchResting` 强制 236 个元素 12.6 ms（范围外，见下） |

所以 `PanelLayers` 那一处落在点击任务里，要改；Options 动作按钮那一处只在悬停的指针任务里（不在挂载、换屏、点击之列），1.4 ms，按 brief 第 3 条不改。

### 改法（`PanelLayers.svelte`、`songSelectPanelLayers.ts`）

非首挂路径照 261 首挂路径的做法处理：
- **起点值自己算**：`songSelectPanelLayers.ts` 新增 `keyboardLayerOpacityAt(run, now)`。它记着上一段的起点时刻、方向与起点值，按与关键帧相同的三次贝塞尔（`EASE_OUT_QUAD` / `EASE_OUT_QUINT`，新增 `cubicBezier` 求值）算出此刻的值。没起过的层取样式基础值 0（官方 `keyboardSelectionLayer.Alpha = 0`，`Panel.cs:152-158`）。这与 124 的 `pulseOpacityAt` 同一个思路：层的动画是自己起的，值自己算得出来，不读计算样式。
- **动画挪进下一帧的 rAF**，起点回填成触发那一刻（`startTime = run.startMs`）；旧动画也在 rAF 里取消。
  - 点击触发：rAF 在这一帧画之前跑，画出来的第一帧已是回填起点之后的值，与原先相同。
  - 键盘遍历在 rAF 里触发：晚一帧才建。那一帧里旧行的旧动画还在，值等于新一段的起点值；新行的值也就是起点值。两行与「当场建」逐帧相同，下一帧起按回填的起点走。
- 关键帧、时长、`fill` 都不变。

### 先红与改后（`tests/281-panel-keyboard-layer-click-task.spec.ts`）

- 判据是行为接缝，不靠计时：点击之后，rAF 回调之外不对面板（`.ss-row` / `.ss-set` / `.ss-group-header`）的 `::after` 调 `getComputedStyle` 或 `animate`。页内包住 `requestAnimationFrame`（标「在 rAF 回调里」）、`window.getComputedStyle` 与 `Element.prototype.animate`，只记录。另核时序：新键盘行的淡入动画存在，起点在点击之后、建动画之前（回填）。每次点两行，跑两轮。
- 改前 `82101d41` ×3（`c-perfdiag-281-red-1`，`281/red-1-82101d41-annotations.txt`）：全红。每轮点击任务里两行各一次 `getComputedStyle` → `animate`（点击后 4.6–14.5 ms 处）。包住的 `getComputedStyle` 本身只花 0–0.1 ms，样式是读 `.opacity` 时才算的；从它（+4.6）到 `animate`（+11.5）之间的 7 ms 与 trace 的 6.5 ms 吻合。
- 改后 `786b1fb8` ×3（`c-perfdiag-281-green-1`，`281/green-1-786b1fb8-annotations.txt`）：全绿。两行的 `animate` 都在 rAF 里（点击后 14.5–20.8 ms），起点回填到点击后 3.3–6.1 ms。
- 单测 `songSelectPanelLayers.test.mts` 加 2 条：`cubicBezier` 对一个独立已知值（CSS `ease` 在 0.5 处 ≈ 0.8024）；`keyboardLayerOpacityAt` 的端点、稳态，以及与官方真曲线的差在 43n 的 0.05 容差内。先红（缺导出），后绿。

### 改后 trace（`c-perfdiag-281-diag-after-1`，`383b6b4b` = 改后 + 诊断 + 不压缩构建；`281/diag-after-383b6b4b-*.txt`）

- 点击任务与键盘遍历的 rAF 里不再有 `PanelLayers` 的账。挪进 rAF 的 `animate` 在那里只付 0.12–0.33 ms（1–4 个元素）。
- **但整列面板那一遍样式重算没有消失，转给了同一任务里下一个读几何的**：`flushScrollToSelection` → `animateListScrollTo` → `listScrollTopNow` 读 `el.scrollTop`（`SongSelect.svelte:1315-1317`、`:1324`）。
  - 点击任务里：6.24 / 6.32 ms，164 个元素；键盘遍历的 rAF 里：6.67 / 6.73 ms。
  - 点击任务总长从 23.4 / 18.8 ms 降到 21.5 / 16.8 ms，任务里样式与布局合计从 9.3 降到 8.3 ms。
- 这与 261 / 276 报告里「拿掉一环，账转给下一环」是同一回事。要让点击任务真的不付这笔账，还得把滚动居中起点的读取也挪出去，见「范围外」第 1 条。

### 截图三轮

不走：玩家看不出差别。外观不变；淡入淡出的起点值、曲线、时长都不变（起点回填，第一帧画的值与原先相同）。守住这些的是 43n 的键盘选中层逐帧采样（淡入曲线、稳态后与连按时的淡出起点、第一帧无跳变），以及 73、202、43m，都在回归清单里。

### impeccable

`detect --json src/screens/PanelLayers.svelte`：`[]`（`281/impeccable-PanelLayers.json`）。

### 回归

- 并入集成分支 `16a1b224`（带进 280 c-drawerwarm2，与本段文件无重叠）之后，`<pruned>` ×3（`281/c-perfdiag-281-after2-1.txt`）：43n `:703` 3/3、281 3/3、268 两条 6/6、43m `:834` 3/3 全绿；43m `:1220` 3/3 红（起点就红，见「范围外」第 3 条）。

## 门禁

- `npm run check`：`786b1fb8` rc 0；并入后 `<pruned>` rc 0，9943/9943 + 9/9；再并入集成分支 `c4abc9a9` 之后 `12d12a45` rc 0，9944/9944 + 9/9（`c-perfdiag/check-tail.txt`，末 20 行）。远端 `12d12a45` 上 281、43n `:703`、268 两条 ×2：8 passed（`281/final-1-4d8c9d53-summary.txt`）。

## 受影响的 spec 面

- 键盘选中层的淡入淡出（`PanelLayers.svelte`）：43n（键盘选中层逐帧）、43m（键盘遍历、`data-keyboard-selected`）、73（各层对比度，读 `::after` 动画）、202（合成器轨道起步，键盘选中层 `::after`）、43e、46a、252、254（F-04 首挂路径）、281。
- `songSelectPanelLayers.ts` 的新增纯函数：只有 `PanelLayers.svelte` 用，单测在 `songSelectPanelLayers.test.mts`。
- 277 没有改产品代码。

## 范围外

1. **点面板的点击任务里，整列面板的样式重算还在，现在由 `listScrollTopNow` 付**（`SongSelect.svelte:1315-1317`，调用方 `animateListScrollTo` 的 `:1324`，在点击任务里经 `flushScrollToSelection` 跑）。它读 `el.scrollTop` 取动画居中的起点：点击任务里 6.2–6.3 ms，键盘遍历的 rAF 里 6.7 ms，都是 164 个元素。
   - 官方在 `UpdateAfterChildren` 里滚（`Carousel.cs:1010-1020`），读的是已经算好的滚动位置。
   - 可以的改法：动画起步不当场读 DOM，在第一帧的 `stepScrollAnimation` 里再取起点；或改用已经跟踪着的 `scrollTop` 状态。要动 43g 的滚动语义（`lastWrittenScrollTop` 判用户滚动、`offsetScrollPosition` 期间的 `scrollAnimCurrent`），不在本段「伪元素动画处」的范围里。
   - 不改它，281 对点击任务的总耗时几乎没有帮助：样式与布局合计 9.3 → 8.3 ms。
2. **Options 弹层动作按钮点击后，`focusSearchResting` 在点击任务里强制 236 个元素样式 12.6 ms**（`SongSelect.svelte:3848`，经 `footerOperation` → `closeFooterPanel` → `focusAfterClose`）。`footerOperation` 关弹层后同步聚焦搜索框，聚焦要先算样式。261 已把入场聚焦挪进 rAF，这条路径没跟上。
3. **43m TR20（`tests/43m-songselect-keyboard-traversal.spec.ts:1220`）在起点 `9ee6b9e0` 与集成分支 `16a1b224` 上远端都稳定红**（各 ×3 全红）：设置抽屉改键子面板的「全局快捷键」页签一直「not stable」，点不上。推测与抽屉光栅预编副本的 `subpanel-open` 开合（`drawerAnimator.ts:231-240`；280 之后选歌页上也做）同时发生有关，未核实。
4. **抽屉预编副本的子面板开合，在主菜单上每帧排一次版**（277 节第 4 条）：开机后约 2.2–3.5 s，每帧读取段里强制样式 60 个元素 2–4.7 ms、布局 3–7 ms，帧末不再排版。不是重复的账，但这 1.6 s 里主菜单每帧多 5–10 ms 主线程。值得看看能否改成只碰合成器属性的写法（官方的抽屉是 `Transformable`，不经布局）。
5. **logo 三角纹每帧在主线程上记样式失效**（277 节）：24 条 `tri-rise`（`src/shell/Triangles.svelte:178`），主菜单空闲时每帧 0.6–0.8 ms 样式重算。停掉之后降到 0.03 ms。选歌页的难度面板也用三角纹，那里条数更多（c-reshow 报告也记过 `Animation | I.shape` 失效）。官方 `TrianglesV2` 是一个 drawable 一次画完（`OsuLogo.cs:193-202`）。

# c-stack 段报告：129（选歌页留在屏幕栈里）

分支 `impl/c-stack`。合同：`.scratch/rebuild/issues/129-song-select-remount-on-return.md` 文末「分诊（2026-11-17，leader）」。证据在同名目录 `c-stack/`。

## 结论

- **做了**：select → 过渡屏 / 游玩 → 结算 → select 这条往返，选歌页保持同一个实例：挂起（淡出 300 ms OutQuint 后 `visibility: hidden`、`inert`，全局监听 / 帧循环 / 点唱机订阅 / 共享 logo / 星级订阅全停），回来恢复（OnResuming 的那几件事），不重建。主菜单、工具栏「首页」仍然退出并卸载，从主菜单再进是新实例。
- **验收 1（F-08 起步 ≤ 2 帧）没有达到，前提在远端不成立，需 leader 裁定**：成对实测见下。本机 `--gpu` 上 129 把「按键 → 第一帧画出正在离开的结算页」从 39–62 ms 降到 14–34 ms、淡出起步从 57–105 ms 降到 13–87 ms；远端 4090 改前改后没有差别（起步都在 58–166 ms）。远端整页重挂本来就不慢，剩下的是结算页退场自己的开销：Svelte 过渡先建一段空动画、下一帧才建真动画（139），以及结算页 `inert` / 改固定定位带来的约 25 ms 样式重算。121 的 F-08 用例因此只加读数（两段），不加阈值，阈值留给 139。
- 过渡屏 Esc 回选歌页（leader 追加）：这条路径也不再重挂；冷启动露面第一帧仍有 263–307 ms 的长帧（改前 225–295 ms），来源是重新露面的光栅，不是重挂，见「过渡屏 Esc 回选歌页」。
- 验收 2 新 spec 全过（远端，本机见下）；验收 3 存量 spec 迁移 7 处；验收 4 `npm run check` 9729/9729（并入集成分支 `66b9ca0a` 之后，`75b7d2f0`）。49m-B 有一处偶发红未定位，见「并入集成分支之后」。

## 核对（分诊引用的 file:line 对当前代码）

- `App.svelte:1825-1829`（原 :1812）`{#if screen.name === 'select' || selectLeaving}` + `{#key selectInstance}`：成立。`selectLeaving`/`$effect.pre` 在 :258-277：成立。`handleBackToSelect` :1608：成立。
- `SongSelect.svelte` Props :446-452、`restored` :456、`onMount` 的 arrival 分支 :3392、退场动画 :3457-3468、`onDestroy` :693/742/824/2981：成立（行号与分诊有几行偏移）。
- `Results.svelte:179-188 resultsExit`：成立（:195-205）。
- 120 B-04 的退场淡出已在：成立（保留并改成挂起 / 恢复两用）。
- 官方：`SongSelect.cs:663-669 OnEntering`、`:671-689 OnResuming`（`FadeIn(fade_duration, OutQuint)`、`ensureGlobalBeatmapValid`、`detailsArea.Refresh`、`music.Play(requestedByUser: true)`）、`:691-695 OnSuspending`、`:709-733 onArrivingAtScreen`、`:735-747 onLeavingScreen`、`:757-791 LogoArriving`，`MainMenu.cs:486`：已逐条读过 `pinned-b11b274d`。

## 做法

- `App.svelte`：`selectInStack`（选歌页在不在栈里）+ `selectInstance`（只在从主菜单进、或栈里没有时换实例）；`handleToolbarHome` 让它退出栈。删掉 `selectLeaving` 的 300 ms 卸载计时与 `$effect.pre`。`selectCovered`：结算页 → 选歌页时为真，`Results` 的 `onExited`（`outroend`）落下。
- `SongSelect.svelte`：
  - `exiting` → `suspended`（栈状态）+ `covered`（上面那屏退场还在播）。原 `onMount` 的监听注册与到达处理收成 `arriveAtScreen()`，与 `leaveScreen()` 成对，由一个只看 `suspended` 的 `$effect` 驱动（不散落特判）。第一次到达读库；之后的到达（恢复）走 `refreshOnResume()`：挂起期间排着的轮播选中落定（官方 `performDebounceSelection`，`:593`）、重读本地成绩与已游玩 / 隐藏记录（没变不换对象），然后照原样 `duckForArrival` + `resume(true)`。
  - 跟 `suspended` 停 / 恢复的：星级订阅（与「行滚出可见范围」同一条取消路径）、预览变速（挂起时回原速）、导入完成通知的选中、防抖（挂起期间 `selectRow` 只记 `heldPending`）。
  - 画面跟 `receding`（挂起中，或已恢复但还没露面）：`.is-exiting`、`inert`、节拍 rAF、共享 logo 认领。恢复时等 `covered` 落下再一帧才露面并淡入。起点按闭式算（`rootOpacityNow`），不读计算样式。
  - `rememberSongSelectSession`（43y）原样保留：栈里没有选歌页时（`arrival: 'resume'` 的新实例）仍靠它。
- 与官方的差别（登记）：官方结算页淡出 100 ms 与选歌页淡入 300 ms 同时开始；本仓选歌页淡入晚 100 ms 加一帧。原因是选歌页藏了一整局后重新露面要整页光栅化（远端 trace：GPU 主线程 `RendererRasterWorker` 一次 100–225 ms），与结算页淡出叠在同一帧时，淡出起步被拖到 136–155 ms 且中途不动（green-1 的 F-08：一帧淡出都没画出来）。见「诊断」。

## 先红

远端 `c-stack-129-red-1`（`db5a063d` = 12705094 + 新 spec + F-08 阈值）：4 条全红（`c-stack/129-red-remote.txt`）——129 spec 三条都卡在「进游玩后 `song-select` 不在」（element not found，旧代码卸载了它）；121 F-08 起步 67.6 ms > 2 帧。

## 改后

- 远端 `c-stack-129-sel-1`（`ced1557c`）：129 / 49m / 43y / 43s / 43m-c 共 50 条全过（`c-stack/129-sel-remote.txt`）。
- 挂起时游玩帧间隔 p95（129 第三条，成对交替、同一局）：远端 suspended 16.8 vs `display:none` 基线 16.7 ms；本机（RDP 32 Hz，帧约 31 ms）suspended 31.6 vs 基线 31.7 ms。
- 本机 e2e：`node tools/local/e2e.mjs c-stack 42853 --gpu tests/129-songselect-stack.spec.ts` → 3 passed（1.1m）；结算往返淡入采样 0 → 0.42 → 0.69 → 0.85（31 / 62 / 94 ms，OutQuint 300 ms 的闭式值）。

## 诊断（远端 4090，trace + LoAF，`c-stack/129-diag/`）

1. 第一版（同帧露面）：按键处理里 22–33 ms 强制样式重算（`fadeRoot` 读 `getComputedStyle`），紧接着一帧 45 ms，GPU 主线程光栅 148 ms（冷）——结算页淡出被吃掉。
2. 推一帧露面、起点不读样式之后（diag-3，带调用栈）：按键里仍有 14 ms 强制布局 = 共享 logo 认领时量页脚 facade（`geometry()`）；下一帧 16 ms = 节拍 rAF 重启后 `PanelLayers` 起动画（`getAnimations` 强制样式）。两者改成跟「露面」走。
3. 之后（diag-4）：按键处理 10 ms，剩下第一帧里约 25 ms 样式重算，触发源是结算页的退场（Svelte outro 加 `inert` 与固定定位），以及 Svelte 过渡的空动画 → `onfinish` → 真动画（trace 里 `To.g.onfinish`）。这两项不在本票范围（139）。

## 成对实测 F-08（`c-stack/129-f08-paired.txt`）

| | 按键 → 第一帧「正在离开」 | 按键 → 淡出起步 |
|---|---|---|
| 远端 基线 ×6 | 39–57 ms | 58–127 ms |
| 远端 本分支 ×6 | 45–110 ms | 87–166 ms |
| 本机 基线 ×3（帧 31 ms） | 39–62 ms | 57–105 ms |
| 本机 本分支 ×3 | 14–34 ms | 13–87 ms |

远端那一组本分支是 `94644140`（等结算页退场再露面之后、`heldPending` 之前，画面时序与最终版相同）。两边同时在两个槽位跑。本机先基线副本、后本分支紧挨着跑。表里的 status 列不可比（基线跑的时候用例还带着阈值）。远端与本机读数方向不一致，两边都记在这里交回。

## 存量 spec 迁移（验收 3）

`git grep "'song-select')).toHaveCount(0)" tests` 15 处逐个看：
- 改成查 `data-suspended="true"`（进游玩 / 结算后选歌页挂起）：`16b-loader-flow:251`、`43d-songselect-details:250`、`:596`、`43m-songselect-keyboard-traversal:96`、`43v-panel-context-menu:179`、`48a-outro-wait-exit:178`；`120-songselect-ux` B-04「淡出后卸载」改为「淡出后不画（visibility hidden 记 null）+ 挂起」。
- 不改（离开到主菜单仍卸载，语义不变）：`05b-main-menu-overlay-gating:488`、`05b-main-menu-routing:116/:232`、`120-songselect-ux:265`、`34d-search-syntax:158`、`41-first-run:371`、`43f-songselect-filter-controls:697`、`43m-c-global-selection:536`、`49m-restore-filtered-played:309`。
- 测试 id 冲突：静态扫了选歌页子树与游玩 / 结算 / 过渡屏子树的 `data-testid` 字面量，没有重名（共用组件里只有 `skin-sprite`，39i 的用例只在选歌页上读它）。

## 过渡屏 Esc 回选歌页（leader 追加，来自 158 / c-l16b）

129 覆盖这条路径：Esc → `handleLoaderExited('back')` → `handleBackToSelect()`，选歌页在过渡屏期间就挂在栈里，回来是恢复，不再重挂（改前 `App.svelte` 的 `selectLeaving` 块在过渡屏期间把它卸掉，回来新挂一个）。
成对实测（远端 4090，各 ×4，`c-stack/129-loader-back.txt`，spec `129-diag/loader-back-spec.ts.txt`）：

| | 心跳最大断档 | 冷：最长帧 | 冷：长帧合计（个数） | 暖：最长帧 |
|---|---|---|---|---|
| 改前 `4b0e8cba` | 39–53 ms | 225–295 ms | 377–558 ms（3–5） | 0–63 ms |
| 改后 `ab7282a9` | 36–46 ms | 263–307 ms | 263–347 ms（1–2） | 0–90 ms |

- 两边都没有几百毫秒的连续脚本（5 ms 心跳最大断档 ≤ 67 ms）：c-l16b 读到的 200–580 ms 是「一帧迟迟不出」，不是一段长任务。
- 重挂没了，冷启动长帧总量少了约 100–200 ms；但最长的一帧没变短，集中在露面第一帧——即下面「范围外发现 2」的重新露面光栅，要另开票。

## 远端最终回归（`ab7282a9`，50 个 spec 分四份，`c-stack/129-final-remote.txt`）

除下面两处外全绿：
- `37b-background-video:690` / `:706`：截图与 GL 读回不一致（`framebuffer36c.ts:528`）；在 `0d11ab6c`（= `12705094` + 只改 121 读数）上同两条、同样的数值 → 存量；集成分支 160（`664e682b`）已修，并入 `76306b46` 之后远端 37b 全过。
- `49m-restore-filtered-played:350` / `:378` / `:395`（49m-B，拖星级上界没落上，读到 10.1）：**未定位，交 leader**。见下一节。

## 并入集成分支 `57aa905f` 之后（`e3884c90`）

- `npm run check` 9712/9712（`c-stack/129-check-tail.txt`）；本机 `--gpu` 129 三条 3 passed。
- 远端同一份 10 个 spec（129、120、16b-loader-flow、48a、49m、152、154、99、results-screen）：`c-stack-129-postmerge` 4 红（49m-B 全部，同一症状），复跑 `pm-new2` 58/58。
- 49m-B 偶发的全部读数（`c-stack/129-49m-intermittent.txt`）：本分支整块 12 次里红 2 次（19:30、20:31，之后 10 次全绿，其中 7 次带探针），集成分支 3 次全绿。2/12 对 0/3 分不出是不是 129 带来的。排除了：控件禁用、选歌页仍 inert / 挂起、回来时弹通知卡、「游玩期间没藏住导致 settle 早于进场」。轨道上任何位置按下都会改值，读回 10.1 说明按下没落到轨道上；是什么接走了这一下没抓到。
- 再并入 `76306b46`（141 Pixi 复用、160 37b、159 帧同步等）之后（`8cfa223e`）：`npm run check` 9725/9725；本机 `--gpu` 129 3 passed；远端 `c-stack-129-postmerge2`（129、141、37b、49m、16b-loader-flow、48a、120、121）86/86。
- 另有一次 `120-songselect-ux:174`（B-02 旧难度行淡出中途帧）红在 `49mpair-new2`，其余 11 次都过。

## 受影响的 spec 面

改了 `App.svelte` 屏幕切换、`SongSelect.svelte` 生命周期、`Results.svelte`（一个回调）。直接受影响：所有「选歌页 → 游玩 / 结算 → 回来」的 spec（`git grep -l "pause-quit\|leaveGameplay\|results-back" tests` 约 48 个）与断言选歌页卸载的上面 15 处。远端最终回归清单 50 个 spec（`.tmp/c-stack-lists/final-all.txt` 同内容列在下面「回归」）。

## impeccable

`detect --json src/App.svelte src/screens/SongSelect.svelte src/screens/Results.svelte` → `[]`（`c-stack/129-impeccable.json`）。

## 截图三轮（本机 --gpu，1280×720）

- 第 1 轮（同帧露面版）：选歌页 → 游玩中（选歌页挂起，画面上看不到它）→ 暂停退出 → 恢复落定：与离开前一致（已游玩标记多了一个对勾）。
- 第 2 轮（等结算页退场版）：加结算往返——结算页按 Esc 后先在暗底上淡出，选歌页随后淡入，落定画面与离开前一致，logo 回到页脚右下。
- 第 3 轮（最终版，`heldPending` 之后）：`c-stack/129-shots/` 留了四张——03 游玩中选歌页挂起（看不到）；05 暂停退出后落定，与离开前一致；07 结算页退场后选歌页正在淡入（列表半透明、详情还没出）；09 落定，选中、搜索框、logo 位置与离开前一致。每张对应的 `data-suspended` / visibility / opacity 读数在 `notes.txt`。

## check

`npm run check` 退出 0：并入 `4b0e8cba` 之后 9681/9681，并入 `57aa905f` 之后 9712/9712，并入 `76306b46` 之后 9725/9725，再并入 `2b2160ce`（172 回放光标插值）、`66b9ca0a`（174，只改 19f 测试）之后 9729/9729（`c-stack/129-check-tail.txt` 是最后一次）。这两次并入不碰 App / SongSelect / Results / Gameplay / PlayerLoader，没有再跑远端。

## 范围外发现

1. 结算页退场起步慢的剩余部分（Svelte 过渡空动画一帧 + 结算页 `inert`/固定定位样式重算约 25 ms）：`src/screens/Results.svelte:190-205`（`backgroundExit` / `resultsExit` 用 Svelte `out:` 过渡）。官方 `ResultsScreen.cs:420-421` `this.FadeOut(100)` 当帧起步。139 已在做这件事，F-08 阈值建议由 139 落地后加。
2. 选歌页重新露面的 GPU 光栅一次 100–225 ms（远端 4090，冷暖都有），挂载时也付同样的代价，只是那时分散在列表逐批出现的几帧里。来源没在本票里拆开（候选：大背景图与集合面板条带的重新上传）。证据 `c-stack/129-diag/diag3-*-trace-summary.json`。过渡屏 Esc 回来同样付这一次（冷启动露面第一帧 263–307 ms，`c-stack/129-loader-back.txt`），c-l16b 读到的 200–580 ms 也是这一项。
3. 49m-B（`tests/49m-restore-filtered-played.spec.ts:319/:350/:378/:395`）偶发：`dragUpper` 之后上界仍是 10.1。本分支 2/12、集成分支 0/3，未定位（`c-stack/129-49m-intermittent.txt`）。这个 spec 已经为同一症状修过三次（`dad91450`、`a3f069d1`、`273687dd`），建议给 `dragUpper` 加「按下后端点确实动了」的断言，把原因暴露在按下那一步；带被动 pointerdown 记录的临时提交 `7eeafe17` 可直接拿去复现。

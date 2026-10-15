# 38g 报告：游玩与结算期间锁住点唱机换曲（D169），游玩期间锁住用户的播放 / 暂停（D178）

**状态**：✅ 2026-10-16 关闭，核销 D169、D178。实现用 sonnet xhigh，分两个阶段：
- 第一阶段：只读设计，起点 `f514f23`。
- 第二阶段：实现与验证，起点 `32335ae`。

**证据**：[`38g-evidence/`](38g-evidence/)。
- 截图在 `shots/`。
- 变异定义与结果：`mutations-definition.log.txt`、`mutation-counts.log.txt`。
- leader 的复跑在 `leader/`。

**裁定**：见票面「裁定（2026-10-15，leader，审第一阶段报告后）」，本报告不重述。

## 结论

- **游玩与结算期间，点唱机不再换曲。** 上一首、下一首、点选队列项、选中新曲目都在点唱机层被忽略。浮层照官方 `NowPlayingOverlay.cs:414-426` 禁用上一首、下一首，并收起队列。
- **从点「开始」起到离开游玩，用户的播放、暂停也被忽略；进入结算页后恢复。** 对应官方 `AllowGlobalTrackControl`：`PlayerLoader.cs:63` 为 false，`Player` 沿用，`ResultsScreen.cs:47` 为 true。
- 直接证据：端到端用例绕过按钮的 `disabled`，直接触发 `onclick`。点唱机的元素探针显示，没有新建元素，也没有 `play()` 调用。这证明锁在点唱机层，不只是按钮灰着。

## 时间线（锁的真身在 `src/shell/jukebox.ts`，只有 `App.svelte` 置值）

| 时刻 | 选中被锁 | 允许控制音轨 | 官方 |
| --- | --- | --- | --- |
| `handleStart` / `handleWatch` 一进入，以及切到游玩屏之前再取一次（幂等） | 是 | 否 | Push `PlayerLoader` 时取租约（`OsuScreenDependencies.cs:32`） |
| 进入结算页（`handleFinish`） | 是 | 是 | `ResultsScreen.cs:45,47` |
| `handleBackToSelect`、`handleToolbarHome`：在最后一个 `await` 之后、切屏之前 | 否 | 是 | 屏幕退出时归还（`ScreenStack.cs:68,353`），早于选歌页的 `OnResuming` |

不拦的入口：`App` 自己发起的 `pause()` 与 `resume()`、随机、`setQueue()`。官方这些都不看这两把锁。

## 用例与红绿（`tests/38g-jukebox-lock-during-play.spec.ts`，4 条）

- 四条用例：
  - **T1**：打到结算页再返回。
  - **T2**：看回放到结算页，再点工具栏「首页」。
  - **T3**：游玩中 Esc 退出。
  - **T4**：点开始之后、游玩屏挂载之前的皮肤恢复窗口，最长 3 s。
- **HEAD 上**（新 spec 配旧 src）：T1、T2、T4 红，都红在第一个锁定断言「上一首应禁用」。T3 是守卫，HEAD 上本来就绿，靠变异 m9 打红。
- **终稿**：`--repeat-each 3` 共 12/12。
- **T4 的时间余量**：窗口里的断言用时 660–833 ms。带截图的几次最长 2729 ms，仍通过。
- **单测**：`jukebox.test.mts` 新增 17 条。其中 15 条在 HEAD 上全红，因为方法不存在。

## 变异（每组一个 `mut-copy` 副本，共 24 组）

| 变异 | 打红 |
| --- | --- |
| m1 去掉选中锁 | 单测，T1、T2 |
| m1b 去掉音轨控制锁 | 单测，T4 |
| m2、m3a–m3c：`App` 不取租约，或只取一部分 | T1、T2、T4 |
| m3d 浮层的播放键不读音轨控制锁 | T4 |
| m4–m8：`#step`、`prev()` 的重播分支、`play()` 守卫位置、`#selectAndStart`、上锁时取消在飞的开播 | 各自对应的单测 |
| m9 返回选歌页不还锁 | T1、T3、T4 |
| m10 回首页不还锁 | T2 |
| m11 入口不取 | T4 |
| m12 回放不取 | T2 |
| m13 结算页不恢复音轨控制 | T1、T2 |
| m14 三处用户守卫全去掉 | 单测，T4 |
| m16、m18、m19 | 单测 |
| m20 选中被锁时多拦了播放 / 暂停 | 单测，T1 |
| m21 多拦了随机 | 单测，T1 |

两组没有打红端到端：
- **m15**：只去掉 `resume(true)` 的守卫。单测红，端到端绿，因为浮层按钮走的是 `togglePlayPause()`，它自己的守卫先拦下了。
- **m17**：只去掉 `togglePlayPause()` 的守卫。这是等价变异，被 `pause(true)` 与 `resume(true)` 的守卫完全覆盖。保留这道守卫，是为了和官方 `MusicController.cs:214` 一致。

## 回归

- 15 份文件，基线（HEAD 的三份 src 配当前 tests）和终稿各 121/121，逐文件一致。
  - 包括票面点名的 38c、shell-toolbar-jukebox、43s，以及 `05b-*` 全部 10 份。
  - 另加 `gameplay-osu-tracer`，以及 `local-scores`（走 `handleWatch`）。
- 43s 的公用函数挪进了 `tests/helpers/jukeboxFlow.ts`，只挪不改行为。基线上跑的就是挪过以后的 43s spec，旧 src 上 10/10，这同时证明了挪动没有改变行为。
- `npm run check`：退出 0，单测 2519/2519。

## 视觉循环

- 预测在截图之前落盘（`visual-predictions.txt`，2026-10-15T18:28:55Z）。
- 跑了三轮，覆盖五种视口：1920×1080、1366×768、1280×720、800×600、640×480。三轮都没有发现与预测不符的地方，所以样式一次也没改。
- leader 亲眼看过 5 张：
  - `T1-results-locked-1920x1080`
  - `T4-window-locked-1280x720`
  - `T4-window-locked-640x480`
  - `T1-results-locked-tab-focus-1366x768`
  - `T1-select-unlocked-1280x720`
- 看到的情况：
  - 锁定态下，上一首、下一首变暗，队列区收起，浮层变矮；随机正常。
  - 结算页上播放是亮的、可用。T4 窗口里播放是暗紫色，和可用态区分得开。
  - 解锁后，队列两行回来，当前曲目高亮。
  - Tab 焦点环落在播放上。

## 偏离、边界与已知现象

- **观察不到的先后**：没有任何用例能观察「还锁早于选歌页挂载」。这一条靠 43s 的 ②、⑧ 间接守住，没有做对应的变异。
- **游玩加载失败**：错误页不还锁，要靠用户经 Esc → 暂停菜单 → 退出，走 `handleBackToSelect` 出来。这条只读码、没有实测。
- **`stop()`**：没有调用方，不加守卫，沿用第一阶段的登记。
- **音乐热键**：上一首、下一首、播放暂停的热键是 D179，交给 38f。两把锁已经在点唱机快照里，38f 直接读。

## 第二阶段的一次误操作

变异跑到 m1 时，实现方按 PID 结束了还在后台正常运行的变异运行器，只结束了它自己的进程树。随后删掉 m1 的三个目录，整批重跑，结果不受影响。

## leader 复核

- **回源头核过的官方代码**：
  - `MusicController.cs:134,151,176,200,214,244,348,544-546`；
  - `NowPlayingOverlay.cs:414-426`；
  - `PlayerLoader.cs:61,63`、`ResultsScreen.cs:45,47`。
  - 曲目结束时的自动下一首（`:544-546`）也受锁约束，但本站曲目结束时是循环当前曲目（`jukebox.ts` 的 `ended` 处理），不会换曲，所以不需要另加守卫。
- **diff**：`jukebox.ts`、`JukeboxPopover.svelte`、`App.svelte` 全部读过。逐个核过点唱机在 `src/` 里的全部调用点，没有绕过两把锁的入口。`seekToMs` 只供 e2e 使用。
- **复跑**：新构建，`--gpu`。本票 spec 与 6 份相邻 spec，其中 `gameplay-pause-fail`（重开与退出两条出口）不在实现方的回归里，结果见 `leader/README.md`。`npm run check` 退出 0，单测 2519/2519。

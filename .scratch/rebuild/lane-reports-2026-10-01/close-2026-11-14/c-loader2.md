# c-loader2 实现报告（266、268）

分支 `impl/c-loader2`，起点集成分支 `39287935`；途中并入 `2ff74854`（合并 `68bd8711`，带进 264）、`2b1869a2`（合并 `e7f9a32b`，带进 267）、`ec6a3537`（合并 `04180355`，带进 261），交付前并入 `da6767de`（合并 `1498eab8`，带进 268 追加的票面与 272、273）。证据在同名目录 `c-loader2/`（`266/`、`268/`）。远端都是 RTX 4090 D（`PASS-NVIDIA-WEBGL`）。

## 结论

| 票 | 处置 | 先红 | 改后 |
|---|---|---|---|
| 266 过渡屏元数据淡入走主线程 | 做了，brief 成立 | `5a1a9a84`，`tests/266-loader-metadata-compositor.spec.ts` 远端 ×5：A 5/5 红（主线程停 150 ms 期间屏幕上元数据 alpha 冻住），B 5/5 绿（曲线守卫） | `55e2da5c` 远端 ×5 10/10 绿 |
| 268 开始游玩与 HUD 挂载的强制布局 | 做了 brief 点名的两处（过渡屏 claim、measurePlayfield），两类挂载任务的强制布局都归零；并入 261 之后，开始游玩那个挂载任务从 50 ms 降到 28–33 ms | `56d634b7`、`89fb95fd` 各 ×3 全红；终版 spec 在 `ec6a3537` 上（`7f039805`）×3 全红 | 终版 `1498eab8` ×3 全绿 |
| 268 追加（主菜单进选歌页） | 同一处改动已覆盖：选歌页认领不再在点击回调里量页脚 facade（改前 30–39 ms）。**挂选歌页那个点击任务里的强制布局没有降**（19–33 ms），账转给了选歌页别的同步读布局，见「268 追加」 | 同上 `7f039805` ×3 全红 | 同上 `1498eab8` ×3 全绿 |

- 判据与 brief 的出入：brief 要「点开始那一帧的最长任务有上限」。读数表明这个任务的时长主要是新挂上的过渡屏第一次布局，claim 不付这笔账就由后面的读者付（261 之前是选歌页的列表滚动写入），同一份代码远端 ×8 读到 42–81 ms，改前改后的分布重叠，当不了判据。终版判据改为**挂载任务里的强制布局**（扣掉选歌页的列表滚动写入）、**HUD 挂载任务里的强制布局**、**点击之后 rAF 回调之外不量共享 logo 占位**；时长只记读数。
- 268 改动让 `16b-s4-shared-parts.spec.ts:501` 的读数少了约 10 ms（基线 ×8 绿 → 改后 ×8 5 红），原因是测量起点，不是行为变了；我改了这条 spec 的起点（单独一个提交 `<pruned>`），并用变异证明它仍能抓到去抖失效。leader 若不认这处测试改动，可以单独撤掉这个提交，见「268 对 16b-s4:501 的影响」。

## 266

### 核对

- brief 与代码相符：`PlayerLoader.svelte` 每帧写 `--loader-metadata-alpha`，`.loader-metadata { opacity: var(--loader-metadata-alpha, 0) }`，主线程推；左列与右栏是 140 的 Web Animation（`loaderSideTracks.ts`）。
- 官方：`osu.Game/Screens/Play/PlayerLoader.cs:380-382` `MetadataInfo.Delay(500).FadeIn(500, Easing.OutQuint)`，卡片与右栏 `:622-629`，同一条时钟；`ContentOut()`（`:644-669`）不动 `MetadataInfo`，元数据的淡入在 Esc / 放行之后照样走完（`loaderTimeline.ts` 的 `metadataAlpha` 已是这个语义）。

### 做法

- `loaderSideTracks.ts`：新增 `metadataTrackKeyframes(opts)`，按 10 ms 一个点从 `loaderVisualAt(...).metadataAlpha` 取值（曲线只有一份）；首次进场一段 0–1000 ms；重开恒为 1（`:380-382` 只在 `OnEntering` 排一次）；放行 / Esc 不换段。
- `LoaderSideTracks` 构造参数改成 `{ cards, side, metadata }`，每条动画记自己那一段的起点（元数据恒 0，左右两列退场时是放行时刻），`sync` 按各自起点对时钟。时钟语义不变（注入时暂停逐帧定位；真实时钟只在偏差 > 50 ms 时定位）。
- `PlayerLoader.svelte`：绑 `.loader-metadata`。`--loader-metadata-alpha` 照写（`designTokenUsage` 登记着，挂载前那一刻也靠它）。

### 先红与改后

- A：真实时钟，过渡屏时钟 ≥ 520 ms 时在 rAF 里忙等 150 ms；元数据块盖一层纯绿、根节点黑底，CDP 截屏流逐帧读块中心的绿 = 有效 alpha。判据：停顿期间 ≥ 3 帧、单调不减、升幅 ≥ 0.2（官方这段约升 0.4）、末帧不低于官方曲线（扣一帧余量）− 0.1。
- B：手动时钟定格 0 / 400 / 500 / 520 / 600 / 750 / 900 / 1000 / 1500 ms，计算样式的 opacity 对官方闭式 1 − (1 − x)^5，容差 0.006。
- 改前 `5a1a9a84` ×5（`266/remote-red-b1bba3da-x5.txt`）：A 5/5 红，停顿期间屏幕 alpha 恒为 0.20 / 0.247 / 0.251 / 0.255 / 0.29；B 5/5 绿。
- 改后 `55e2da5c` ×5（`266/remote-green-c6c45b2d-x5.txt`）：10/10 绿；最后一轮停顿期间 0.078 → 0.851 逐帧上升（`266/green-A-*.json`）。
- 单测 `loaderSideTracks.test.mts` 加 3 条（首次进场曲线与端点、Esc 不打断、重开恒 1），先红（导出不存在）后绿。

### 截图三轮（本机 `--gpu`，DPR 2，亲眼看过；`266/r*-*.png`，读数 `r*-notes.json`，脚本 `shot266.mjs.txt`）

- 第一轮 1280×720，定格 450 / 550 / 650 / 800 / 1300 ms：元数据 opacity 0 / 0.409 / 0.832 / 0.990 / 1，与官方 OutQuint 一致；550 ms 标题、缩略图、难度名半透明，卡片与右栏未出；1300 ms 全部到位，版式与改前相同。
- 第二轮 480×360（窄视口纵向流）与 1024×768，450 / 600 / 1300 ms：0 / 0.672 / 1，窄视口里元数据在滚动层内照样淡入。
- 第三轮 1280×720，600 ms 按 Esc：650 ms 元数据 0.832、内容层 0.402，750 ms 0.969 / 0.031；元数据自己的淡入照官方继续走，整体随内容层淡出，与选歌页交叉淡入正常。
- 三轮没有发现要改的地方。

### impeccable

`detect --json src/screens/loader/PlayerLoader.svelte`：`[]`。

### 回归

远端 `c-loader2-266-reg-1`（`55e2da5c`）：16b-loader-audio / -flow / -footer-stars、16b-s4、247、141、36c、140、16d、16e、49z、151、46c，119 passed（`266/remote-reg-c6c45b2d-*.txt`）。

## 268

### 核对（`c-loader2-268-diag-1`：`39287935` + 不压缩构建 + 测试侧给布局读取计时 + LoAF，远端 ×3，`268/diag1-*.txt`）

- `claimSharedLogo` 强制布局：在。过渡屏在谱面读完的 `IDBTransaction.oncomplete` 任务里挂上（49–56 ms，其中强制布局 20–25 ms）；`PlayerLoader` 的 `onMount` → `claimSharedLogo` → `logoLayer.claim` → 占位 `geometry()` → `getBoundingClientRect` 19–24 ms。
  - 247 报告说的是 `SongSelect.svelte` 的 `claimSharedLogo`，不对：点开始那一刻认领的是**过渡屏**（`PlayerLoader.svelte:585`）；选歌页在露面时认领。改法落在共享 logo 层，不用改 `SongSelect.svelte` 的认领。
- `measurePlayfield` 强制布局：在，两次。243 的 HUD 预热副本挂载（`setTimeout` 任务）12–13 ms，真 HUD 挂载（游玩屏 rAF）18–25 ms，都是 `layoutBoxOf` 读 `offsetLeft`。

### 做法

- `src/screens/sharedLogo/logoLayer.ts`：认领只记交接起点（上一个持有者的最后一帧与它的占位），交接计划在下一次 `frame()`（`SharedLogo.svelte` 每帧最先的读取段 `frameReads`，那里本来就读布局）或点击判定时才定（`resolve`）。计划的时间零点仍是认领那一刻，帧与当场定的逐帧相同（单测对拍）。
  - 例外：第一次认领（没有交接，整个会话只有片头一次）当场定。片头认领后同一个任务里主菜单就认领，中间没有帧；片头的几何是快照，不读布局。这条是远端 05e:588 抓到的（`1ad1dd53` 红），`a843566d` 修，单测补了这个场景。
- `src/screens/hud/ArgonHud.svelte`：`measurePlayfield`、`measureAccuracy` 不在挂载时当场量，等 `observe` 之后 `ResizeObserver` 的第一次通知（本帧布局之后、绘制之前），首帧画出来的外框照样对。`measureAccuracy` 不在 brief 里，同一个原因、同一个文件，一并改（只在旧版布局皮肤下生效，39i 覆盖）。
- 没动 `SongSelect.svelte`、`playfieldFrame.ts`。

### 先红与改后（`tests/268-start-frame-forced-layout.spec.ts`）

- 量法：LoAF 逐脚本条目的 `forcedStyleAndLayoutDuration`；MutationObserver 记过渡屏根节点、每个 `.hud-root`（真 HUD 与预热副本）出现的时刻，取包住它的那条脚本条目。
- 判据：① 过渡屏挂载那条，强制布局（扣掉选歌页列表滚动写入，测试侧包 `scrollTop` setter 计时）≤ 8 ms；② 每个 HUD 挂载那条，强制布局 ≤ 8 ms；③ 点击之后，rAF 回调之外没有人量过渡屏 logo 占位（测试侧包 `getBoundingClientRect` 与 `requestAnimationFrame`，只记 `data-testid` 是共享 logo 占位的那几次）。挂载任务时长只进 annotations。
- 改前（`56d634b7`、`89fb95fd` 各 ×3，全红，`268/red*-annotations.txt`）：挂载任务 44–62 ms，强制布局 18–29 ms（其中滚动写入只占 0.8–1 ms：布局已被 claim 算过）；HUD 10–13 ms 与 21–29 ms。
- 改后（`91e46a61`、`<pruned>` 各 ×3，全绿，`268/green2-*.txt`）：HUD 挂载任务强制布局 0；过渡屏挂载任务强制布局 17–27 ms，全部落在列表滚动写入上，扣掉后 ≈ 0。
- 终版 spec（`76a33fb2`）成对（`268/red4-7f039805-annotations.txt`、`268/green4-01bcdb0c-annotations.txt`）：
  - 改前 `7f039805`（= 集成分支 `ec6a3537`，已含 261，加终版 spec）×3 全红：挂载任务 50–51 ms、强制布局 20 ms，rAF 之外量 `loader-logo` 一次 20.3–20.5 ms（就是这 20 ms）；HUD 两次 10 ms 与 19–23 ms。
  - 改后 `1498eab8` ×3 全绿：挂载任务 28–33 ms、强制布局 0、滚动写入 0（261 已把立即居中的 DOM 写入挪进 rAF）；HUD 0 / 0；rAF 之外量占位 0 次。
- 单测 `logoLayer.test.mts` 加 2 条（认领不读几何、延后定与当场定逐帧相同；第一次认领当场定、同一任务里的下一个持有者有交接起点），先红后绿。

### 268 追加：从主菜单进选歌页（leader 2026-11-19）

- 核对：成立，而且已被上面的改动覆盖。点「开始游戏」的点击回调里挂选歌页，`SongSelect` 认领共享 logo，改前 `geometry()` 量页脚 facade（`SongSelect.svelte:3425-3426`）30–39 ms；改后认领只记交接起点，第一次量在下一帧的 `frameReads` 里。`SongSelect.svelte` 没动。
- 先红后绿用的是同一份 spec 的第二条用例：判据是「点击之后 rAF 回调之外不量 `song-select-logo`」。改前 `7f039805` ×3：各量一次，30.2 / 31.2 / 39 ms，全红；改后 `1498eab8` ×3：0 次，全绿。
- **没做到的部分**：挂选歌页那个点击任务里的强制布局没降，改前 31–39 ms，改后 19–33 ms。认领不付这笔账，就由同一任务里下一个同步读布局的人付：
  - 远端诊断 `c-loader2-menudiag-1`（`7d7adbe3`，不压缩构建，给布局读取计时带调用栈，`268/menudiag-9ebc8b7f.txt`）：付账的是 Mods 摘要条的溢出判定，`SongSelect.svelte:4181-4196` 的 `$effect` 里当场调 `measure()`（`getComputedStyle` + `clientWidth`），33–37 ms。
  - 临时去掉这次当场调用（`d2e3abfb`，`c-loader2-ssm3-1`）：仍是 32–37 ms，下一个读布局的接着付，我没有逐个往下追。
- 所以判据落在认领本身，任务里的强制布局只进 annotations。要让这个任务真正变短，得把选歌页挂载时所有同步读布局挪出点击任务。这在选歌页、不在 268 的范围（工单只许动认领那几行），交回 leader，见「旁支」。

### 列表滚动写入（历史，261 之后已不成立）

- 261 之前，claim 不读布局之后，同一任务里第一个付布局账的是选歌页的「显示项变了 ⇒ 立即居中」写 `listEl.scrollTop`，17–27 ms（`c-loader2-268-diag-3`）。这曾经是本报告上一版交回的范围外问题。
- 261（`ec6a3537`）把立即居中改成先设滚动状态、在 rAF 里写 DOM，并入后终版读数里这一段是 0，挂载任务随之从 50 ms 降到 28–33 ms。判据里扣滚动写入那一项留着当保险，不再起作用。

### 268 对 16b-s4:501 的影响（已改 spec，单独一个提交）

- 用例：从主菜单再进选歌页、读库很慢，加载层应在外框出现 250 ms 后才出现，下界 245。原先「外框出现」取 MutationObserver 回调的时刻，它比去抖计时器起点晚整个挂载任务剩下的同步工作。
- 诊断（`268/s4diag-base-0ccef0a0-vs-after-cf861ccf.txt`，同一份带计时的 spec 在两边各 ×3）：
  - 基线：选歌页认领的 `getBoundingClientRect` 8–16 ms，在计时器**之前**（相对外框 −18 ～ −10 ms），计时器在外框前 1.2–1.6 ms，间隔 249.9–256.6。
  - 改后：计时器在外框前 13.6 ms，之后 mods 摘要的 `measure()` 读 `clientWidth` 12 ms（`SongSelect.svelte:4134-4141`），间隔 236–238。
  - 去掉那处 `measure()` 的当场调用（临时分支 `911cb05f`）也没用，×8 仍 5 红：布局账转给下一个读的人。这不是哪一处读布局的问题，是测量起点的问题。
- 读数：基线 `2ff74854` ×8 8/8 绿，`68bd8711` ×8 3/8 绿（`268/remote-16b-s4-501-x8-*.txt`）。
- 改法（`<pruned>`，只改测试）：探针记下 `setTimeout(…, 250)` 排下的时刻（`timer-250`），间隔从外框之前 100 ms 内最近的那一个量起，没有就退回外框的观察时刻。这正是用例注释里「下界是确定的（定时器不会提前）」所说的起点。
  - 变异（临时分支 `1ed5f3c7`，`begin(initialSelection === null)` 改成 `begin(true)`，有选中也立即显示）：×3 全红，间隔 18–28 ms（`c-loader2-s4mut-1`）。去抖摘掉的那种变异同样不排 250 ms 定时器，走同一条退回路径。
  - 改后 `<pruned>` 上 16b-s4 整份 ×3：42 passed（`c-loader2-s4new-1`，含 268 ×3）。
- 用户看得见的行为没变：去抖仍是从挂载起 250 ms。

### impeccable

`detect --json src/screens/hud/ArgonHud.svelte`：`[]`。268 没有用户看得见的版式或动效改动，不走截图三轮；266 的三轮截图是在含 268 改动的工作树上截的，logo 交接正常。

### 回归

- `c-loader2-268-reg-1`（`1ad1dd53`，21 份）：211 passed，红 2：05e:588（已修，见上）、16b-s4:501（见上）。
- `c-loader2-268-green-2`（`91e46a61`，×3）：268、05e 全绿；16b-s4:501 1/3 红（改 spec 之前）。
- `c-loader2-final-1`（`68bd8711`，35 份）：293 passed，红 3：16b-s4:501（改 spec 之前）、223:317（见下）、05b:780（已知，leader 开了 269）。
- **交付版 `c-loader2-final-2`（`1498eab8`，同一份 35 份清单，`268/remote-final2-*.txt`）：296 passed，红 1：223:317**。05b:780 这一轮是绿的。
- 223:317（主菜单 → 选歌页交接期间，logo 子树有光栅的帧 ≤ 8）：`final-1` 和 `final-2` 都读到 9，都排在大批次第 62 位。核对结论是既有不稳，不是 268 带来的（`268/remote-223-x10-base-vs-after.txt`）：
  - 单独 ×10：基线 `ec6a3537` 读 5–8（均值 6.6），交付版读 6–8（均值 6.9），都 10/10 绿；
  - 按大批次顺序重放（05e、117、134、223 整份 ×2）：基线 9 红 / 8 绿，交付版 9 红 / 7 绿；
  - 基线自己就顶在上限 8，排在 logo 相关 spec 之后会多 1 帧。建议给 223 另开票：要么放宽到 9，要么查清楚是哪一帧多出来的。

## 门禁

- `npm run check`：交付版 `1498eab8` rc 0，9912/9912（`check-tail-01bcdb0c.txt`；并入 261 后的 `7d7adbe3` 同样 rc 0，`check-tail-9ebc8b7f.txt`）。
- 本机 `--gpu` 只用于截图三轮；e2e 一律走远端。

## 受影响的 spec 面

- 266：用到 `.player-loader`、`loader-*` 的：16b 系、16d、16e、49z、140（A2 读左右两列）、151、46c、247、141、36c。
- 268：经过共享 logo 交接的（05e、223、117、134、49w、49x、43j、05b 系、05f、43c、234、120、177、251、119、125、126）；HUD 外框与准确率象限（248、39i、48j）；16b-s4。

## 旁支

- 从主菜单进选歌页，点击任务里仍有 19–33 ms 强制布局：选歌页挂载时同步读布局，第一个是 Mods 摘要溢出判定 `SongSelect.svelte:4181-4196`（`$effect` 里当场 `measure()`），去掉它后账会转给下一个读者。官方 `FooterButtonMods.Update()`（`FooterButtonMods.cs:264-275`）每帧读已经算好的 DrawWidth，挂载时不会把整页布局同步算一遍。建议开票，把选歌页挂载期所有同步读布局一并挪进 rAF 或 ResizeObserver，判据可以直接用 `tests/268-start-frame-forced-layout.spec.ts` 第二条用例 annotations 里的 `forced`。
- 223:317 的光栅帧上限 8 没有余量：基线单跑最高 8，排在 05e、117、134 之后会读到 9 红（`268/remote-223-x10-base-vs-after.txt`）。全量门禁会间歇红在这条。
- 远端槽位 2 的 git gc 报了磁盘满（`fatal: sha1 file '.git/objects/pack/tmp_pack_*' write error. Out of diskspace`，`268/remote-final2-01bcdb0c-summary.txt`）。这次检出和测试没受影响，但槽位的磁盘该清了。
- 主菜单停着时，共享 logo 每帧的读取段 `readFrameInput`（`SharedLogo.svelte:268-279`）读 `getBoundingClientRect` 要 6–8 ms（`268/menudiag-9ebc8b7f.txt`，点击前的每一帧都是）。这说明每帧在它之前都有人把布局写脏了，读取段没能排在写入之前。这次只在诊断构建（不压缩、带计时包装）里看到，没有在正式构建上核对。值得单独查一次，看是谁写的。
- 过渡屏 `frame()` 每帧的 `pointerOnSideScrollbar`（`PlayerLoader.svelte:366-371`）在 rAF 里读 `getBoundingClientRect`，第一帧强制布局 4–8 ms（LoAF `frame forced 8`），排在 rAF 的写入之后；可以挪进 `frameReads` 的读取段。
- 243 预热段的一个 `setTimeout` 任务里读 `clientWidth` 11–13 ms（不压缩构建 `index:118827`），没定位到源文件，可能是 Gameplay 量舞台尺寸。

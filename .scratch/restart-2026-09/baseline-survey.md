## 1. 归档基线里到底有什么

`79099bb..bd291d0`：113 文件，+7518/-11215。删除占 8739 行（26 文件），其中编辑器 + History 占 8547 行。以下按子系统列出实际落地的内容。

### 1.1 壳与游玩屏（App.svelte / GameplayScreen.svelte / PixiApp.ts / Results.svelte / MainMenu.svelte / storyboard/）

- **P0 seek 修复按 handoff 的处方落地**：`seekReplayTo` 在 `ruleset.loadBeatmap()` 与分块泵之前 `playfield.app.stop()`，只有拥有权的那次 seek 在 `finally` 里 `app.start()`，被抢占的分支明确不重启 ticker；`player.advanceTo(t)` 仍严格先于 `ruleset.update(t)`；56c6894/1d41e3b 留下的 ~11 行 `console.log('[pump] ...)` 已清除（GameplayScreen.svelte:1143-1151, :1159-1167, :1170-1176, :1180-1207）。
- `SEEK_CHUNK_BUDGET_MS` 16 → 100，理由是 ticker 已整段停摆、不再需要给渲染让路，直接对应"点击进度条后卡很久"的反馈（GameplayScreen.svelte:1049-1066）。
- **两阶段入场**：新增 `onReady` + `start`，`setup()` 不再自己起时钟，`beginPlayback()` 由 `$effect` 在 `readyToStart && start` 时触发；App 立刻切 `screen='gameplay'`，`GameplayTransition` 作为兄弟 overlay 保持挂载，由 `maybeDismissTransition()` 撤除（GameplayScreen.svelte:211-232, :647-661, :782-791；App.svelte:186-215, :512-518, :644-658）。
- **12% letterbox 内缩从 CSS 移进 PixiApp**：新增 `GAMEPLAY_LETTERBOX_INSET_Y = 0.12` 与 `letterboxTransform(w,h,insetY)`，`.stage-host` 改回 `inset: 0`，mania 传 `insetY: 0`；理由是 canvas 是硬裁剪边界，旧 CSS 内缩沿一条直线切掉 approach circle/打击光（PixiApp.ts:12-34, :531-541；GameplayScreen.svelte:404-417, :714-720）。
- HUD 数字从每帧指数衰减换成 osu! 的 `RollingCounter`（250ms 定长 OutQuad），combo 字形也参与滚动，ghost 层改读 `displayCombo`（GameplayScreen.svelte:136-172, :420-442, :1686-1725）。
- HP 起手充能动画恢复（0 → 起始血量，每 150ms +5%，约 3s），依据 `HealthDisplay.cs`（GameplayScreen.svelte:524-557）。
- 失焦自动暂停，复用 `togglePause()`，且恢复焦点不自动继续（GameplayScreen.svelte:1010-1027, :1469）。
- storyboard：命令时间轴求值从线性前缀扫描换成二分（`lastKeyIndexAtOrBefore`），元素准备拆成 6ms rAF 分块（实测构造期阻塞 428~570ms）（StoryboardRenderer.ts:208-233, :483-533）。
- Results：难度/pp 改走 `workerClient.calculateDifficulty` + `$state.snapshot(beatmap)`（不 snapshot 会 DataCloneError 把 pp 永久钉在"—"）；UR 按 `clockRateForMods(mods)` 反除（Results.svelte:26-34, :66-101）。
- FPS 表默认开启，理由写明是"开发机没有独显、需要用户报真机数字"（PixiApp.ts:217-220；App.svelte:62）。
- 两个测试观测钩子：`window.__owTickerRunning()`、`window.__owTrackTimeMs()`（GameplayScreen.svelte:270-289, :726-727）。
- osu! snaking 设置端到端接通（App.svelte:273-286 → registry.ts:45-48 → OsuRuleset.ts:185-186）。

### 1.2 osu!standard 渲染（renderer.ts / sliderTube.ts / gameplayObjects.ts）

- **滑条主体重写为 osu!framework 的两遍距离场并集**：pass 1 每段一个 quad 带端点/半径，用 `max` 混合并集；pass 2 `SliderBodyFilter` 在 filter 里解析横截面（BORDER_PORTION 0.128，边/心不透明度 0.8/0.3）。`buildSliderRampTexture()` 与 `rampTextures` 整体删除。根因是旧三角带的插值 U 在内偏移线自交时反向采样 ramp（"bow-tie 尖刺/风筝形火花/日晕扇"）（sliderTube.ts:1-75, :400-475, :564-678；renderer.ts:602-636, :681-691）。
- **snaking 变成 shader uniform 而非每帧重建几何**：`uRange`/`uEnds` 六个 float，几何保持不可变缓存；这也让此前"已导出、已单测、零消费者"的 `sliderSnakeRange()` 第一次有了调用方（sliderTube.ts:50-68, :505-517；renderer.ts:1723-1731, :2119-2134）。
- 滑条生命周期加固：`resetSlider()` 首要动作是把 `body.geometry` 指向共享 `EMPTY_TUBE_GEOMETRY`，`exit()` 不再自己做，依赖 `ObjectPool.release()` 先同步 reset；`releaseSliderBody()` 取代 `geometry = null`（该赋值会被 Pixi setter 抛异常）；`bodyFilter.destroy()` 必须无参（`GlProgram.from` 按源码缓存，共享 program）（renderer.ts:1399-1415, :2459-2466, :2599-2617）。
- 两个 WeakMap 记忆化：`stackingCache`（Beatmap → StackedObject[]）与 `buildSliderPathForGameplay`（Slider → SliderPath），针对实测的 534 滑条真图 seek 多秒主线程停顿（gameplayObjects.ts:289-310；sliderPath.ts:219-256）。
- kiai wash 从平铺实色矩形改成径向 `FillGradient`（边缘全透明），修的是"矩形挡住 storyboard"的真机复现；`FLASHLIGHT_MASK_FEATHER` 0.4 → 0.16（renderer.ts:209-221, :945-988）。
- 新增 `BaseGameplayObject.isLastOfCombo`，由物件数组建好后的前瞻 pass 计算（gameplayObjects.ts:29-41, :466-470）。

### 1.3 osu!standard 玩法逻辑

无新功能，是一簇对 lazer 的 parity 修正：

- 滑条 tick/repeat 在**头判定之前**不再依据实时 tracking 判；头被命中后由 `resolveDeferredSliderHead()` 用一次空间检查批量全中或全丢（port `SliderInputManager.PostProcessHeadJudgement`）（OsuRuleset.ts:719-798, :594-598）。
- 连击色结束的 HP 加成改成在带 `isLastOfCombo` 的物件上同步结算，且**该物件被 miss 时完全不给**；旧的 `mapFinalized` 图末补发删除（health.ts:207-261；OsuRuleset.ts:1009-1023, :1091-1100）。
- 滑条尾巴 miss 改判 `IgnoreMiss`：不断 combo、不进 combo 分，HP 0，但经新增的 `applyIgnoredToken()` 仍计入准确率分母（OsuRuleset.ts:1069-1090；scoring.ts:43-65）。
- `OsuAutoGenerator` 的延迟抬键帧若时间戳早于上一帧则**丢弃**而不是前推（旧写法把下一个物件的按下也一起推后，快速三连必迟）（OsuAutoGenerator.ts:95-106）。
- `CursorInput.ts` / `InputManager.ts` / `AudioClock.ts` 在本次 diff 中**逐字节未变**；`eventTrackTimeMs` 仍乘 `clock.currentRate`（InputManager.ts:57）。

### 1.4 osu!mania

- 整套呈现层被替换：verbatim Argon 移植（`ARGON_COLUMN_LAYOUTS`、`argonColumnColour()`、加色按压光晕、`noteTint()` 校正）全部删除，改为 app.css token 驱动的双色调（偶列 `COLUMN_ACCENT` / 奇列 `COLUMN_ACCENT_DEEP` / 特殊列 `COLUMN_SPECIAL`），近黑面板 + 48px 落点区 + 单条连续判定线 + 会随按压位移的受音器（ManiaRuleset.ts:368-461, :488-517, :954-957）。
- `JUDGEMENT_LINE_MARGIN` 20 → 55，这是本次重设计里唯一**重新采用官方数字**的地方（`Stage.cs HIT_TARGET_POSITION = 110` 折半），实测 1600×900 下旧值让判定线 y=853 被 HitErrorBar(834..848) 与 .progress-dock(871..888) 直接盖住（ManiaRuleset.ts:352-366）。
- 长条判定改成状态机：`TAIL_RELEASE_LENIENCE = 1.5`（port `TailNote.RELEASE_WINDOW_LENIENCE`）、`holdBroken` 粘性标志、按下可续接、`GetCappedResult`（`!headHit || holdBroken` 时任何优于 Meh 的结果封顶到 Meh）、自动 miss 从 `note.holding` 改按 `note.headJudged`（ManiaRuleset.ts:102-116, :314-320, :1888-1898, :1933-1967, :2040-2047）。
- 音符改成"着色填充 + 未着色描边"两层；round 六删掉常亮背光，round 七把长条统一成一个宽度、一个端帽高度，`capsuleEndOutline()` 画开放路径避免接缝重描（ManiaRuleset.ts:118-176, :1785-1826；textureLibrary.ts:394-487；svgShapes.ts:107-131）。
- 新增由谱面 timing point 驱动的判定线呼吸光（`maniaBeatPulse() = exp(-4.2*phase)`，kiai ×1.8），文件明确写"没有任何判定相关代码读它"（ManiaRuleset.ts:519-547, :1602-1612, :1712-1718）。
- 三处非视觉 parity 修正：`health.ts` 失败后冻结血量（:62-72）；`computeManiaRank` 的 X 门槛 `accuracy >= 1` → `>= 0.95`（全 Great 是 300/305≈0.9836）（scoring.ts:53-68）；`totalScore` 两段取整（:118-136）。
- `scrollSegments.ts` 新增 `lastObjectTime()`，最后一条红线不再被算作权重 0——它是每张图滚动倍率的分母（:55-107）。
- `ManiaAutoGenerator` 真长条的释放固定在 `endTime`，不再参与"下一物件重叠缩短"（:67-94）。
- 三条 CLAUDE.md 点名的不变量经核验仍成立：mania 无被动掉血（health.ts:52-58）、`columns.ts` 逐字节未变、绿线 SV 不进判定（`tests/mania-scroll-segments.spec.ts:149-161` 静态断言三个方法体不含虚拟时间）。

### 1.5 taiko 与 catch

- 两模式都过了一遍逐行 parity 审计（注释日期 2026-07-28，带 `confirmed_bug`/`high_suspicion` 标签，全仓 38 处 `audit finding`）。**审计文档本身不在仓库里**，只以代码注释存在。
- taiko 血量常量换成逐字节核对过的 `TaikoJudgement` 值（Miss -1.0 / Ok 1.1 / Great 3.0 / swellFail -0.65），`hpMultiplier` 分母收窄到纯 don/kat。副作用很大：用旧值，满连结束时血量恰为 `1/(3*target)`，HP>3.33 的图会低于 `requiredHealth=0.5` —— 即**完美通关也判失败**；用 demo 夹具（HP4、83 音符）算旧值是 0.457（health.ts:12-56；convert.ts:99-105；TaikoRuleset.ts:701）。
- taiko 计分改成官方的 combo/bonus 分流：鼓卷 tick（SmallBonus 10）、完成的转盘（LargeBonus 50，在达到 requiredHits 的瞬间给）、强击（LargeBonus 50×7）全部走 bonusScore，不碰 combo/准确率（scoring.ts:1-60, :150-181；TaikoRuleset.ts:1163, :1178-1193）。
- taiko kiai wash 由平铺实色矩形改成纵向 `FillGradient`（两端透明），理由是实色版在真机上"像一条实心横条把画面切成三段亮度带"（TaikoRuleset.ts:358-405）。
- **catch 取消了普通游玩下的鼠标操作**：`CatcherInputController` 删掉 pointermove 监听与 `lastPointerX`，`advanceCatcher` 删掉 `else { catcherX = pointerX }`。依据是官方 `CatcherArea.Update()` 从不读实时指针，鼠标控制只属于 Relax mod；旧行为等于"常开的无限精度 RX"（input.ts:1-25, :99-113；CatchRuleset.ts:864-891）。
- catch 掉血率拟合搜索重推（排除 tiny droplet、`recovery` 改成单一 running 总量、跨过 break 而不是在 break 里掉血）（health.ts:31-146）。
- catch 转换器：tick 边缘裕度改成固定 10ms、注入 `LegacyLastTick` 锚点、香蕉间距按未截断的 endTime 计算（convert.ts:135-233）。
- catch 准确率：香蕉不进 base score 分母；`computeTinyDropletRatio` 分母收窄到 tiny droplet + fruit（CatchRuleset.ts:1017-1026；scoring.ts:61-79）。
- `CatchAutoGenerator` 补上缺失的 `else if (h.HyperDash)` 分支（:53-73）。

### 1.6 难度与 pp

- `DifficultyCalculator.calculate()` 全部 8 个实例改成返回 `Promise`；新增三文件：`worker.ts`（消息循环，错误字符串化）、`workerClient.ts`（惰性单例 worker，无 Worker 环境就地回退）、`chunkYield.ts`（`createChunkGate(128, 8ms)` 时间预算闸门）。四模式每个外层循环插入一次 `await gate.tick()`（types.ts:54-59；worker.ts:1-12；workerClient.ts:26-63；chunkYield.ts:27-74）。
- `worker.ts:5-9` 明确说闸门本身不够："单次外层迭代本身就可能任意昂贵（如 `getConstantAngleNerfFactor` 的无界窗口扫描），没有任何 yield 频率能解决"。
- osu!current Reading evaluator 用两遍前向双指针 + 逐物件 memo 重写（+350/-15），起因是真图（DubstepGutter）里数万个毫秒级相邻物件让两个暴力扫描退化成 O(N²)、导入时多分钟阻塞；该循环用 `createChunkGate(1)`（readingEvaluator.ts:76-90, :113-206, :262-395）。
- taiko!current 七项 parity 修正，其中 `buildDifficultyHitObjects` 从 `i=0` 改成 `i=2`——**每张 taiko 图的星级都会变**（current.ts:87-111, :196-227, :1050-1136, :1252-1296）。
- mania `OverallStrainEvaluator` 重写：旧代码把 `isOverlapping` 与 `holdFactor` 两个独立条件混成一个 `heldByAnyColumn`；组合方式从 `base*mult + holdAddition` 改成 `(1+holdAddition)*holdFactor`（calculator.ts:43-46, :190-227）。
- osu!current `computeEffectiveMissCount` 重写：去掉自创的 `- 0.1*sliderCount`，补上 `min(missCount, countSliderTickMiss + countMiss)` 封顶（current.ts:225-252）。
- 六个 10,000 上限用于病态谱面（滑条嵌套物件、tick 数、空 section 推进）（difficultyHitObject.ts:195-204, :345-352；classic.ts:151-212；catch/calculator.ts:140-166；skills.ts:44-68）。

### 1.7 SongSelect / 持久化 / .osz 加载

- **惰性解析**：`BeatmapArchive.difficulties` 从 `Map<string, Beatmap>` 变成 `Map<string, DifficultyHandle{meta, load()}>`，`load()` 刻意不 memo，`loadOsz` 循环里的 `beatmap` 局部变量刻意不被闭包捕获。原始 OOM 报告是"单个 61,909 物件难度、一个谱面集 7 个"（types.ts:182-208；osz.ts:103-184）。
- `unzipSync(整包)` → `unzipChunked()`，按**实际产出字节**计 1MB 预算让出；早先按 zip 中央目录声明大小分批的版本在两个约 23MB 的 mania `.osu` 上塌回单次巨型 inflate（osz.ts:5-84）。
- **HANDOFF P2 的 backfill 冻结确实修好了，但不在 `db.ts`**：`db.ts` 逐字节未变、从来没有过 `backfillMeta`；实际修复是 `SongSelect.svelte:518` 的一个 `await` 加上 `loadOszNarrow` 变成 async（osz.ts:207-247）。
- `browseArchives`/`fullArchives` 从永不淘汰的 Map 换成有界 LRU（10/3）+ `protectedArchiveIds()`；实测一个 341KB 真实 `.osz` 的两个百万物件 mania 难度常驻 ~47MB（SongSelect.svelte:92-162）。
- `starRatingFor()` 改按 `DifficultyHandle` 取值：无 mod + current 直接读 `handle.meta.starRating`（零解析），否则后台异步算并用两个 `$state` 版本计数器触发重读（SongSelect.svelte:946-1036）。
- 新增 `onSelectStart` 在解压之前先武装过场动画（SongSelect.svelte:59-68, :1244-1284）。
- P1：本文件 `linear-gradient|radial-gradient` 声明 34 → 3，剩下的是一条 hatch 纹理和一个 mask（:2537, :3667-3668）。
- 真 bug 修复：DA mod 面板读的 `difficulty.CS/.AR/.OD/.HP` 四个属性根本不存在，所有滑块恒为 `?? 5`（SongSelect.svelte:2375-2421）。
- `menuQueue.buildMenuQueue()` 改读 `libraryMeta.getAll()` + 惰性解档，旧版每次 MainMenu 挂载（含刷新）都对整个库重放一遍导入级解压（menuQueue.ts:24-62）。
- P2 的 `AudioContext.close()` 已从 GameplayScreen teardown 删除；全仓 `.close()` 只剩 AudioManager 注释里的一处（AudioManager.ts:216-241）。

### 1.8 默认皮肤与 app.css（P1）

- `shadedDisc()`/`discGloss()` 删除，新增 `arc()`；hitcircle、sliderb-spec、转盘刻度、taiko don/kat、catch 水果/香蕉/水滴全部改成实色 + 深色 keyline + 细描边高光（textureLibrary.ts:43-51, :90-95, :172-174, :569-671；svgShapes.ts:167-190, :255-259）。
- app.css：body 两层径向光晕 → `var(--bg-deep)`，`.btn-primary` 的 135° 线性渐变 → 实色，纵深交给既有 `--glow-soft`/`--glow` 阴影 token。全文件共 13 行改动，现在 gradient 出现次数为 0（app.css:104-110, :164-175）。
- `resolveTexture.ts` 不再在构建期给 mania 纹理上色，`MANIA_COLUMN_COLOURS` 与 `maniaColumnColour()` 删除，所有 mania builder 收 `MANIA_WHITE_BASE` 并 `void` 掉（resolveTexture.ts:166-208）。
- 版权边界经实测成立：`src/skin/default/` 7 个 .ts、零二进制；三个文件用 `--removeComments` 编译后非 ASCII 字符数为 0（源码里 25/68 行非 ASCII 全在注释）——`btoa()` 安全。
- 着色合规经实测成立：应用实际请求的每一个纹理名都落到纯白/无彩灰 builder；taiko 用的是 `taikohitcircle`（= 无彩色 hitcircle）再上 tint，不是烘了色的 `taikoDonTexture`（renderer.ts:1311-1317；TaikoRuleset.ts:473-478, :630）。
- 皮肤缝本身（`SkinSource` 四个同步方法、`withFallback` 逐元素回退、手写 WAV 合成）逐字节未变。

### 1.9 编辑器与 History 的删除

- 删除 `src/editor/**` 17 文件（4469 行）+ `ui/EditorScreen.svelte`（1564）+ 5 个 editor spec（808 行 / 13 测试）。App 的 `Screen` union、动态 import 分支、MainMenu 的两个导轨按钮与 CSS 全部同步清理，`GameplaySession.returnTo` 一并删除——它存在的唯一理由就是区分 History 发起的观战。执行是彻底的、有意的；**但提交信息里只写了"editor removal"、且自陈无 ADR 无理由记录**。
- **`ui/History.svelte`（1758 行）是第二个、独立的范围变更，提交信息里根本没提**。它是 `scores`/`replays` 两个 store 唯一的读回入口，提供四模式观战与 `.osr` 导出（79099bb:History.svelte:1-13, :333-360, :677）。
- 编辑器实际能做的事（作为记录）：四模式 compose 外壳、命令栈撤销/重做、新建/打开 `.osz`/导出 `.osu`、传输控制与节拍分度、osu! 画布放置/滑条锚点编辑/多选变换、taiko 一维时间轴、catch 时间-X 带、mania 钢琴卷帘、通用 timing/属性面板。其中 282 行（SetupPanel + setupCommands）在删除前就已无 importer，四个工作流标签页全是 `aria-disabled` 的"尚未接入"。
- `src/beatmap/serializer.ts`（174 行）成为孤儿：唯一 importer 被删，全仓 0 调用点 0 测试。

### 1.10 测试与 tools

- spec 数 42 → 38（删 5 editor + 根目录从未被 `testDir` 收录的 `test-debug.spec.ts`，加 `gameplay-slider-texture-poison.spec.ts`）。`playwright.config.ts` 逐字节未变（`workers: 1`、`--host 0.0.0.0`、无重试）。
- **没有任何断言为了让门禁变绿而放宽**：唯一放宽的数字是 catch 的 30s→60s（因为改走完整 48s autoplay），`perf.spec.ts` 与 `mod-rate.spec.ts` 断言未动，`gameplay-seek-stability.spec.ts` 反而被**收紧**（4min/940 物件 → 12min/1990 物件，因为预算提到 100ms 后旧夹具在单个 chunk 内就走完了）。
- `gameplay-slider-texture-poison.spec.ts` 实际做的事：造一张滑条密集的合成 `.osz`，AT 自动播放，seek 一次，断言之后无 console/page error（:140, :169）。
- 惰性解析 + async 计算器的机械迁移覆盖 6 个 spec（7 处 `await handle.load()`，三个同步测试变异步）。
- letterbox 换算在 3 个 spec 的 5 处改成 `(1 - 2*0.12)`——**硬编码字面量，没有 import 那个导出常量**。
- `gameplay-judgement-catch.spec.ts` 整套输入策略删除（-154），改点 AT 按钮：因为 catch 的裸 pointermove 在 parity 修复后变成 no-op。覆盖面因此从"输入→判定"退成"autoplay→判定"。
- 三组期望值因真实算法修正而重算：catch 掉血搜索 3 → 31 次迭代、tiny droplet 75/150/225 → 66/132/198、taiko 节奏分组索引 4 → 2。
- 新增 `tools/mania-shots.mjs`（自起 4319 端口 preview，Windows 下刻意不用 `shell: true`）；删除自标"用完即删"的 `tools/_tmp-history-shot.mjs`。

### 1.11 无人认领但确实变了的文件（来自事实核查）

- `src/ui/GameplayBackground.svelte`（+32）：新增守卫阻断"每帧把 `v.currentTime` 拉向超出 duration 的 targetSec → 浏览器钳到 duration → 视频 ended 自 pause → 下面的 `else if (v.paused) v.play()` 又播回去"的逐帧死循环，注释直指"自动播放跳转还是会卡"（:142-152）。同文件重写 `findOsuEvents`，因为惰性 `DifficultyHandle` 让它的引用相等主匹配结构性不可达（:264-278）。
- `src/beatmap/parser.ts`（+50）：难度值钳制到 `[0,10]`/mania CS `[1,18]`/sliderMultiplier `[0.4,3.6]`/sliderTickRate `[0.5,8]`（:98-118）；mania hold 采样解析从 2-limit split 改成 split-all + rejoin（:279-286）；新增 `postProcessBreaks`，把每个 break 之后的第一个物件强制 `newCombo=true`（:294-302）。
- `src/ui/LoadingScreen.svelte`（+287，本次首次纳入 git）：所有动态 import 的 `{#await}` 兜底，头注释记录了对 `LoadingSpinner.cs`/`OsuLogo.cs`/`PlayerLoader.cs` 的结构性移植、声称"全文件没有任何 gradient"、并记录了截图轮次证据（:1-52）。
- `CLAUDE.md`（+165）与 `docs/agents/{domain,issue-tracker,triage-labels}.md`（+96）**都是本次提交新建的**，不是既有文档。
- 另有十个小文件无人细看：`difficulty/applyMods.ts`、`difficulty/osu/current/speedEvaluators.ts`（+9，也变 async）、`.gitignore`（+4，加 `test_map/`）、`ui/DebugHarness.svelte`（+28）、`ui/OffsetWizard.svelte`、`ui/MusicVisualizer.svelte`、`ui/GameplayTransition.svelte`、`ui/HitErrorBar.svelte`、`ui/hitErrorStats.ts`、`ui/Settings.svelte` 的 `GAMEPLAY_SEARCH_TERMS`（:9-29）。

---

## 2. 半成品与风险

按后果排序。前六条是已被逐行核实的确认缺陷。

### R1（确认）seek 泵与三条取消路径共用 `rafId`，能原样复现 P0 症状

`seekReplayTo` 在整个泵期间**不改 `phase`**，泵把自己排在共享的 `rafId` 上（GameplayScreen.svelte:1178）；而唯一的 `app.start()`（:1205）、唯一的 `isSeeking = false`（:1193）、唯一的解除静音（:1204）都只在拥有权那次泵的完成路径里。三条路径会在泵进行中无条件 `cancelAnimationFrame(rafId)`：`togglePause()`（:1000，Esc）、**本次新增的** `handleVisibilityChange()`（:1023-1025，守卫字面就是 `phase === 'playing'`）、`restartPlay()`（:1230，长按 `）。`isSeeking` 除模板 `{#if}`（:1526）外无人读，它不守卫任何东西。

后果：seek 途中按 Esc / 切标签 / 重开 → ticker 永久停摆、`setSamplePlaybackDisabled(true)` 永不解除、"定位中…"卡死、音乐继续放、本局之后全程没有打击音。`restartPlay()` 是最糟的一种：它接着对一个停摆的 ticker 跑完整 `loadBeatmap` + `play(0)`。**新增的自动暂停把"切个标签"变成了触发器**，所以这条比归档前更容易碰到。`tests/gameplay-seek-stability.spec.ts` 三条路径一条都不走，所以套件是绿的。

### R2（确认）taiko 满连分母未随 bonus 改路一起更新

`buildMaxComboSequence` 仍给 finisher 音符 `strongScale: 7` 进 `maximumComboPortion`（scoring.ts:87），而 `TaikoRuleset.ts:1040` 恒调 `recordHit(result, false)`，`upgradeToStrong()` 只加 bonusScore（scoring.ts:172-181）——同一函数自己的注释也说"只有普通音符贡献 combo"，与两行之下的代码矛盾。任何含 finisher 的图，`currentComboPortion` 永远够不到分母：10% finisher → comboProgress 0.638（丢 90.5k），25% → 0.404（丢 149k），全 finisher → 0.143（丢 214k）。demo taiko 夹具的 hitSound 只有 0 和 2，一个 finisher 都没有，且没有任何 spec 断言 taiko 分数——整个套件看不见。

### R3（确认）catch 的 `LegacyLastTick` 锚点做了双重跨段翻转

`convert.ts:169` 做 `if (slider.slides % 2 === 0) progress = 1 - progress`，随后交给 `positionAtWholeProgress` → `sliderPath.ts:259-265`，而后者已经算了 `reversed = slideIndex % 2 === 1` 并翻过一次。官方只翻一次（`Path.PositionAt` 收的是原始路径进度）。数值验证：slides=2、跨段 500ms → 官方 `positionAt(0.072)`，本移植 `positionAt(0.928)`，路径的另一端。后果：所有偶数 slide（1 次折返、3 次折返…）果汁流最后一段的 tiny droplet 会横扫场地而不是跟在球后面。它们是 tinyDroplet，不断 combo，但计分/计血且肉眼可见。`tests/catch-tiny-droplet-convert.spec.ts` 用的是单跨段滑条，看不到。

### R4（确认）病态谱面的 OOM 守卫只落地一半

`MAX_TOTAL_TICKS = 10000` 只加在 `difficulty/catch/calculator.ts:154-166`。**`modes/catch/convert.ts` 结构完全相同、退化检查同样只有 `Number.isFinite`、没有任何上限**（:120, :144-146, :185-187）。注释点名的那张真图（DubstepGutter）现在浏览时不崩，一旦真的去**玩/看回放/autoplay** 就照样把标签页打死——崩溃只是被搬出了星级路径，没有搬出应用。同类的 `MAX_EMPTY_SECTIONS_PER_GAP` 也只加在 osu!current，`taiko/classic.ts:313-320` 与 `catch/calculator.ts:378-385` 的同型循环无守卫。另：该 cap 的注释自称"结果不变的快进"，但消费者 `flatSumWithLengthCorrection` 是无衰减平坦求和（skills.ts:106-111），把数百万个相同峰值截断到 10000 是数量级的数值改变。

### R5（确认）SongSelect 星级慢路径无在途去重，且解析结果缓存无界

`starRatingFor` 被排序比较器调用（`sortedDifficultiesOf` 的 `starRatingFor(a) - starRatingFor(b)`，:1046），一次同步渲染就是 ~2·N·log₂N 次调用；`grep -n inFlight` 无结果，:1017-1035 每次未命中都无条件 `void calculateDifficulty(...)` 与 `void handle.load()`，而 `reparseOne` 只 await 一个 rAF 后同步 parse（osz.ts:143-152），同一任务里注册的 rAF 回调会在下一帧连续执行。每次后台解析完成又 bump 版本计数器、重跑 derived、对仍未解析的键再发一轮。**"展开一个集合，然后打开 HR"这一个动作**就能在一帧里排队几十次 `parseBeatmap` 和 O(N²) 次 worker 消息（每次结构化克隆一整张 Beatmap）——在 types.ts:187 点名的那个 7×61909 谱面集上，同时复现两种已被"修好"的失败模式。`:967-969` 的注释断言的恰好相反（"没有任何东西会急切填充它"）。

配套问题：`diffBeatmapCache` 是永不 delete/clear 的无界 `Map<string, Beatmap>`（:966），`removeEntry`（:917-927）与 LRU 的 `onEvict`（:153-159）都不清它——LRU 释放了 zip 字节，解析出来的 `hitObjects`（各处注释一致认定的大头）留到屏幕卸载为止。

### R6（确认）mania tap 音符的 overlay 纹理路由错了

`ManiaRuleset.ts:1390` 对 tap 和 hold head 只请求一个名字 `mania-note1-overlay`，而 `resolveTexture.ts:180` 的三元把无后缀名默认成 `'head'`。填充侧**做了**拆分（`mania-note1` → `'tap'`，`mania-note1H` → `'head'`，:1386-1387），overlay 侧没做。实测编译输出：tap 的填充是四角全圆的 `<rect rx="4">`，配给它的 overlay 却是 round 七的开放路径 `M 0 0 L 0 36 A ... L 80 0`——顶边完全没有描边，两条侧边直冲到 y=0，越出填充已经内收的圆角。也就是说**每个 tap 音符都画成 U 形轮廓**。把正则改成 `'tap'` 不是修法（那会把 round 七要消除的 hold 头双线接缝装回来），正确修法是加一个 `mania-note1H-overlay` 请求 + 分支。副作用：`textureLibrary.ts:486` 的 `'tap'` 分支在皮肤查找路径上不可达。round 七的头注释还写着自己的范围是"只动长条、完全不碰 tap 已获批准的配方"（:326-334）。

### R7（确认）HP 充能动画与新的 `start` 门相互踩

`startHealthChargeAnimation()` 在 `setup()` 里就启动（:748），而 `readyToStart = true` 在 :783、被门控的 `beginPlayback()` 在 :652，`phase === 'loading'` 期间 HUD 根本没挂载（:1547-1559）。过场动画有 3300ms 硬性最短驻留（GameplayTransition.svelte:60），充能是 20×150ms=3s。结果取决于机器速度：要么整段在遮罩后面白跑（刚恢复的动画玩家一次也看不到），要么尾巴落在实况游玩里（音符已在判定，血条还在从 75% 爬）——正好是上一轮因用户报"看着像坏了"而被移除的观感。而且 `healthChargeAnimating` 为真时 tick() 的阻尼整段停摆（:883），开局几秒的真实掉血不显示。

### R8 暂停/恢复的位置漂移仍在，且现在高频触发

`AudioClock.ts` 本次逐字节未变。`togglePause()` 恢复时仍把**已减 offset** 的 `getCurrentTimeMs()` 喂回要求**未修正** buffer 位置的 `play()`（GameplayScreen.svelte:1005；AudioClock.ts:82-96, :161-172），每次暂停/恢复把播放位置往回推一个 `totalOffsetMs`。归档前需要显式按 Esc，**现在每次切标签都会做一次**；headless Chromium 上仅 `outputLatency` 就是 64ms。`tests/` 里没有任何一处暂停再恢复游玩。次生问题：`lastFrameWallMs` 在恢复/seek/重开时都不重置（:517, :823-824），而 `lerpDangerAlpha` 刚刚按官方 parity 去掉了 clamp（:99-110），长时间自动暂停后的第一帧会把整段暂停时长灌进 `dtMs`，血量低于 0.2 时 `dangerAlphaDisplay` 会冲到区间外并花约 0.5s 收敛。

### R9 `parser.ts` 的两处 parity 改动无测试，且其中一处依赖一条被记载的不变量

`postProcessBreaks`（:294-302）对 `hitObjects` 用 `.find()`，而该数组按设计保持**文件原序、不排序**——非时间序的 `.osu` 会把 break 后"文件顺序里第一个"而不是"时间上第一个"物件标成新连击。它改变 combo 索引 → combo 颜色 → osu! 的 `LastInCombo` HP 加成 → 四模式的 combo 分。难度值钳制（:98-118）直接喂给 `difficultyRanges.ts`，即命中窗口/AR preempt/CS 半径。`tests/` 对 `parser.ts` 没有任何单测。

### R10 唯一的滑条渲染崩溃回归网，其头注释描述的是树里不存在的修复

`tests/gameplay-slider-texture-poison.spec.ts:1-30` 说修复是"不再在 dispose() 里销毁 ramp texture 底下的 CanvasSource"和"给滑条 mesh 设 `geometry.batchMode = 'no-batch'`"。实测：`grep -rn batchMode src/` 全仓只有这个 spec 的注释本身；ramp texture 已被 SDF 重写整体删除，"不再销毁它"描述的是不存在的代码；它还说"我们没有任何一个设自定义 shader"，而 `renderer.ts:631-636` 正是 `new Mesh({ ..., shader: this.bodyShader })`。任何将来排查该类崩溃复发的人都会去追一个从未提交过的 `batchMode`。

### R11 未验证的余量：`kiaiGradient.destroy()`

`dispose()` 现在**每次**拆卸（即每次 seek、每次重开，因为 `OsuRuleset.loadBeatmap()` 会 dispose 旧 renderer）都无条件调 `this.kiaiGradient.destroy()`，位置在一段断言"那整类隐患已不存在"的注释下方 15 行（renderer.ts:2525-2550）。`FillGradient.destroy()` 会对 canvas 背衬的 ImageSource 纹理 `destroy(true)`，形状与 poison spec 守的那次事故同类。先前的 `flashlightGradient?.destroy()` 从未真正执行过（`OsuRuleset.ts:227-230` 硬编码 `flashlight = false`），所以这是该文件里第一次真的会跑的 FillGradient 纹理销毁。**目前没有证据说它是 bug——poison spec 在这棵树上是通过的**；风险在于那条注释现在断言的东西比代码支持的更强。

### R12 mania hold-break 只落地一半

`holdBroken` 被记录、被用于把尾巴封顶到 Meh，但**掉手的那一刻没有任何东西断 combo**。官方发 `HoldNoteBodyJudgement`（`MinResult = ComboBreak`），本移植的 `handleKeyUp` 空分支只置两个标志就返回（ManiaRuleset.ts:1956-1965），`ManiaScoreProcessor` 只在 `'miss'` 时清 combo（scoring.ts:91-98）。掉手后在期限内重按的玩家 combo 毫发无伤，只吃一个 Meh 封顶。同时 `totalJudgements` 每条长条记 2，官方记 3（:1002）。注释承认没有 body-tick 模型，但没提这条计分后果。

### R13 大量新逻辑零测试覆盖

- osu! 六个新行为（`applyComboEndBonus`/`resetComboQuality`/`applyIgnoredToken`/`sliderTailMiss`/`resolveDeferredSliderHead`/`isLastOfCombo`）在 `tests/` 里 grep 为零；唯一端到端闸门 `gameplay-judgement.spec.ts:212` 正是已知红的那条。
- mania 的 `TAIL_RELEASE_LENIENCE`/`holdBroken`/`headHit`/`lastObjectTime` grep 为零；`mania-scroll-segments.spec.ts` 逐字节未变且所有夹具 `hitObjects: []`，新路径根本不执行，测试 (c) 还留着现在已错的注释 `// 240 BPM, weight 0`。
- `sliderTube.ts` 的整个新纯函数面（`buildTubeGeometry`/`progressPoint`/`setSliderSnakeRange`/shader 裁剪）无任何单测；`tests/`、`tools/` 里没有一个文件 import 它。
- `src/skin/default/` 三个生成器文件无任何测试 import——ASCII 约束与无彩色约束都只靠人工审查。
- `libraryMeta` 与 backfill 迁移（P2 的正主）零覆盖；7 个用 `loadOsz` 当 Node 夹具加载器的 spec 只走退化路径（`yieldToEventLoop` → setTimeout、`calculateDifficulty` → 就地调用）。

### R14 三处"两份实现，只有一份是活的"

- mania：`scoring.ts` 的 `computeManiaRank`/`ManiaScoreProcessor.rank()` 零调用点，活的是 `ui/resultsRank.ts`；两份在本次归档里凑巧各自打了同一个 `>= 0.95` 补丁。`ManiaRulesetOptions.scoreMultiplier` 无生产者（registry.ts:80-87 不传），所以新的两段取整今天可证明是 no-op。
- osu!current：`computeEffectiveMissCount` 的 combo-based 分支在本项目的数据模型下恒被 `score.countMiss` 夹住，外层 `Math.max` 永远返回 `countMiss`——整个分支是死代码，滑条断连但无 Miss 判定的成绩 pp 会变高（current.ts:244-252）。
- catch：`registry.ts:42-44` 与 `catch/calculator.ts:3-7` 都声称"catch 两版一致"，而 `docs/ALGORITHMS.md:24-26/:793` 说 `CatchDifficultyCalculator.Version = 20260706`、catch 正在那次重构之内。以 ALGORITHMS 为准：选 Classic 会静默拿到 current 算法。这两行注释**都不在本次 diff 里**，是既有漂移。

### R15 `chunkYield` 闸门在 worker 里的实际行为已测得，与两处文档相反

事实核查在本仓库自带的 Chromium 里向 Blob worker 投递验证：`typeof self.requestAnimationFrame === 'function'` 为真且回调会触发。所以 `chunkYield.ts:42-47` 的 rAF 优先分支就是 worker 里的活分支：预算 8ms + 约 16.7ms 等待 ≈ 32% 占空比，而 `readingEvaluator.ts:580` 用 `createChunkGate(1)`，每次迭代都查表、每个 8ms 边界都让出。后台标签页的 rAF 抑制则未实测。`chunkYield.ts:1-11` 仍自称是主线程冻结的解法，`types.ts:54-58` 仍把 `calculate()` 说成向 UI 事件循环让出——两处都错。

### R16 `replays` store 变成只写

`GameplayScreen.svelte:985` 每局都写；唯一读者是 `App.svelte:389`，只能从 Results 的"查看回放"按钮到达。离开 Results，该回放永久不可达；`src/` 里没有任何 `replays.delete`/`remove`。IndexedDB 无界增长，`beatmapMd5` 绑定、`encodeReplay`/`decodeReplay`、整条 `ReplayRecorder` 通路仍在完整维护——为没人能取回的数据。

### R17 用户可见的文档/文案与代码不符

- `Settings.svelte:1452` 仍写"catch 的左右移动仍然响应鼠标/触控直接拖动"——该行为已被删除。玩家照做会以为模式坏了。
- `Settings.svelte:1513` 仍写"游玩与编辑器画面右下角显示 FPS"。
- `MainMenu.svelte:388`（本次提交**重写过**的注释）仍把主按钮规定为"切角斜切 + 实心蓝渐变"，与 `app.css:166-170` 的实色实现矛盾；`docs/PROGRESS.md:183` 是同一句的唯一成文出处。
- `App.svelte:259-261` 仍描述 `CatcherInputController` 自挂"pointer move + 键盘"监听。
- `sliderPath.ts:241-245`、`gameplayObjects.ts:301-302`、`types.ts:195`、`PixiApp.ts:534-537` 四条以编辑器为存在理由的注释**是删除编辑器的同一次提交写的**——这是删除与其余工作未协调的最硬证据。
- `sliderPath.ts:222-245` 声称 `stacking.computeStacking` 是记忆化包装的第二个调用方；`stacking.ts:59` 从未改过，仍调未记忆化的 `buildSliderPath`。
- `renderer.ts:350` 的文件头仍写"滑条主体是 Mesh + 烘焙 1-D ramp"，与 :1298-1301 和代码本身直接矛盾（这条注释在被丢弃的 `archive/2026-09-06/slider-sdf-a` 分支上曾被修好，归档时又被回退）。
- `renderer.ts:209-221` 说 `FLASHLIGHT_MASK_FEATHER` 是"osu!standard 仅存的一处柔边"——该常量所在代码路径从不执行，玩家看到的 FL 是 `GameplayScreen.svelte:2001-2013` 的 CSS 渐变，羽化 45%，柔得多。
- `tests/gameplay-storyboard-seek-freeze.spec.ts:29-42` 描述的是一个前向游标 + 回退检测的实现；实际落地的是无状态二分。**落地的是对的**（CLAUDE.md 要求 `update(t)` 是 t 的纯函数），错的是测试注释；危险在于有人照它"补完"移植。
- `previewPlayer.svelte.ts:114-137` 的 `trackForMeta()` 零调用点，文档指向 `menuQueue`，而 menuQueue 用的是另一个函数。

### R18 工具与构建产物

- `tools/uishot.mjs` 仍定义 6 个不可达屏幕（`history`:286 点"成绩记录"；`editor-blank`/`editor`/`editor-playing`/`editor-selected`:357-386 及其 nav 助手点"谱面编辑器"），两个按钮名在 `src/` 里出现次数均为 0。`npm run shot` 无参默认走 `'all'`（:98/:451），必然写出 6 个 `*.FAILED.png` 并 exit(1)——CLAUDE.md 硬性要求的截图验证循环在默认调用下是坏的。`'gameplay-fps'` 仍定义两次（:244/:266，后者静默覆盖）。
- `tools/_tmp-preview/`、根目录的 `_tmp_crop.mjs`/`_tmp_force_press.mjs` 未被 `.gitignore` 覆盖（规则只匹配 `*.tmp.mjs`/`.tmp/`），既污染 `git status` 也污染全仓 grep。
- `tests/hitsound.spec.ts:193` 与 `:248` 把 `decodeAudioData` 钉死在 13 次——这是 `SamplePlayer.setBeatmapFiles()` 接线工作的绊线。
- `libraryMeta` 与 `library` 跨 store 漂移：`buildMenuQueue` 只读前者（menuQueue.ts:44），而唯一的补齐入口是 SongSelect 的 `onMount`（SongSelect.svelte:590-592），且 backfill 的 catch 分支只记 error 不 put meta（:541-546）。升级后直奔主菜单的用户听到的是静音，与空库无法区分。
- 难度 worker chunk 256,688 字节，含 6 处 `pixi.js` 引用，来源是 `difficulty/catch/calculator.ts:16` → `modes/catch/geometry.ts:7` → `engine/PixiApp.ts`；worker offload 把它从打包问题变成了每次 worker 启动的固定成本。
- `tests/gameplay-seek-stability.spec.ts:24-31` 只在注释里记录了一条超线性成本悬崖："~2500-3000 物件附近撑爆 20s 导入超时"。真实社区谱面经常超过 3000 物件；无测试、无文档。

### R19 判定坐标契约（口径已收窄）

`renderer.ts:1277-1282` 把内容 `root` 以 0.8 缩放挂在 `stage` 下，`CursorInput.ts:151` 读的是 `stage.toLocal`（父级），所以判定活在原始 512×384、绘制活在 0.8p+(51.2,38.4)。但 `cursorLayer` 也在 `root` 之下（renderer.ts:1260-1269），且 `GameplayScreen.svelte:1989-1991` 隐藏系统光标——**用鼠标的玩家是自洽的**（对准画出来的光标 = 判定命中）。真正受影响的只有三处：(a) 绝对指点设备（数位板/触屏）物理接触点与绘制光标之间有 0.8 增益错配，越靠边越大；(b) DOM flashlight 遮罩以原始视口坐标定心，即以物理指针而非可见光标为中心；(c) `tests/gameplay-judgement.spec.ts:261-270` 的 `toClient` 把 PF=0.8 烘进去，瞄准的是**绘制位置**，注入误差 0.2·|p−中心|，在 demo 夹具（CS3、半径 40.96px）上最坏 40.0px——余量只剩 2.3%，且这还没算 stacking 偏移。

### R20 门禁本身的信息量

已确立事实：归档时 `npm run check` = 0 errors / 7 warnings，`npm run build && npx playwright test` = 175 passed / 2 failed，两条失败的根因是 harness 的原始音轨位置 vs `getCurrentTimeMs()` 差一个 `totalOffsetMs`（本机 `outputLatency` 64ms）。补充三点：

1. **修好这件事所需的钩子已经在树里，是本次提交加的**：`window.__owTrackTimeMs()`（GameplayScreen.svelte:278-288，:727 无条件调用，文件无 `import.meta.env`，因此存在于 preview 服务的 `dist/`）。它只被接进了 `ui-features.spec.ts:188` 一处。
2. **协议消费者不是 CLAUDE.md 说的 5 个**：实测 6 个 spec 各持一份独立拷贝（`gameplay-judgement`、`-mania`、`-taiko`、`hitsound`、`catch-dash-speed`、`gameplay-hiterror`），`gameplay-judgement-catch` 在本次提交里整个丢掉了协议，`tools/mania-shots.mjs` 是第七个、且是变体（多了 `duration > 5` 门与 `__owArmClock` 重新武装）。没有共享 helper——`catch-dash-speed.spec.ts:7` 明说是刻意复制。修复面是 7 处独立编辑。`mania-shots.mjs:64-65` 的注释还断言"应用没有暴露任何时钟钩子"——它写于同一天早些时候，四小时后就被证伪，同一个提交里。
3. **osu! 那条失败可能有第二个成因**（见 R19c），与 mania 那条不同质。修好时基未必让它变绿。

另：`collectPageErrors` 规则的实际执行面与文档不符——实测 22 个 spec 调 `page.goto`、16 个装收集器，缺口是 `mod-defs`、`mod-gameplay-effects`、`mod-rate`、`input-track-time-rate`、`skin-parser-mania`、`hitsound-beatmap-samples`。前三个是真的在点 UI、跑游玩、读 `__owScoreState`。

---

## 3. HANDOFF-2026-07-22 backlog 结账

| 条目 | 声称/预期状态 | 按证据的实际状态 | 出处 |
|---|---|---|---|
| **P0** seek 冻结 + 渲染崩溃 | handoff 开的方子：`app.stop()` 包住重建、归还池时清几何、被抢占的块不 restart | **主路径按方子完成，且有回归 spec**；但 `phase` 全程不变、泵挂共享 `rafId`，Esc / 切标签 / 长按重开会杀掉泵并留下停摆的 ticker + 永久静音 + 卡住的"定位中…"，即原症状。新增的自动暂停使之更易触发 | GameplayScreen.svelte:1143-1207 vs :1000, :1023-1025, :1230；tests/gameplay-seek-stability.spec.ts |
| **P0（附带）** "自动播放跳转还是会卡" | 未在 handoff 中单列 | 第二个独立冻结源已修：视频 `targetSec > duration` 导致的 seeking→ended→pause→play 逐帧死循环。**无人 survey，无测试**（`grep videoDuration tests/` 为空） | GameplayBackground.svelte:142-152 |
| **P0（性能半）** seek 卡很久 | — | 分块预算 16→100ms + 两个 WeakMap 记忆化（stacking / slider path）。但 `sliderPath.ts` 声称的第二个调用方 `stacking.ts` 从未切换，首次 loadBeatmap 仍双算 | GameplayScreen.svelte:1049-1066；gameplayObjects.ts:289-310；stacking.ts:59 |
| **P1** 干掉渐变、重定风格 | 用户原话"各处都有很难看的渐变，osu 官方几乎没用过渐变，干掉" | **表面着色渐变基本清完**：`app.css` gradient 出现数 0；`src/ui/*.svelte` 剩 33 行（GameplayScreen 6 / MainMenu 14 / Results 6 / SongSelect 3 / Settings 2 / OffsetWizard 1 / HitErrorBar 1），MainMenu 那 14 行全是 mask 或 hatch 条纹；皮肤侧 `shadedDisc`/`discGloss` 删除。**但本次同时新增了三组渐变**：osu! kiai wash（径向）、taiko kiai wash（纵向）、mania stage 四个 FillGradient——都以"边缘羽化/遮挡，不是表面着色"为由，该区分**从未被裁定** | app.css:104-175；renderer.ts:945-988；TaikoRuleset.ts:358-405；ManiaRuleset.ts:421-451, :1105-1315；textureLibrary.ts:307-318 |
| **P1（自相矛盾处）** | — | `textureLibrary.ts:307` 写"no verticalGradientRect, no radial ramp"，而 `verticalGradientRect()` 由同一提交新增、在 :14 被 import、零调用点，其 15 行文档正论证纵向渐变合法。`MainMenu.svelte:388`（本次重写的注释）与 `docs/PROGRESS.md:183` 仍规定主按钮是"实心蓝渐变" | svgShapes.ts:212-253；textureLibrary.ts:14, :307-309；MainMenu.svelte:388 |
| **P2(a)** SongSelect meta backfill 冻结 | handoff 指向 `db.ts` 的 `backfillMeta` | **修好了，但 handoff 指错了文件**：`db.ts` 逐字节未变、从来没有过 `backfillMeta`。实际修复是 `SongSelect.svelte:518` 加一个 `await` + `loadOszNarrow` 变 async。**`loadOszNarrow` 两遍 pass 仍用裸 `unzipSync`**，浏览热路径每 pass 一次不可中断的 inflate；其头注释现在自称已修，说过头了 | SongSelect.svelte:518；osz.ts:207-259 |
| **P2(b)** `derived_inert` ×34 | — | **未验证，不能算完成**。它是运行期 dev-mode `console.warn`，`npm run check` 看不见，Playwright 跑的是生产 `dist/`（编译掉了），`collectPageErrors` 只收 error/pageerror。而产生它的结构（teardown 后从 `.then()` 续读 derived）在 SongSelect 里变多了 | svelte/internal/client/warnings.js:80-84；SongSelect.svelte:1013-1014 |
| **P2(c)** 有代码 `close()` 共享 AudioContext | — | 调用点已删（`grep -rn '\.close()' src/` 只剩 AudioManager 注释）。但 `AudioManager.#neutralizeClose` 猴补丁仍挂着，其自身注释写明"GameplayScreen 那行被移除后本方法即可删掉" | GameplayScreen teardown:1285-1294；AudioManager.ts:165, :216-224 |
| **P3** `ui-features.spec.ts:152`（taiko pp=0） | — | 已修：夹具 6 → 20 个交替 don/kat（直接探测：6 个 ≈ 0.17 pp，20 个 ≈ 5.3），按键编排改成每次读 `__owTrackTimeMs()` 自校准 | tests/ui-features.spec.ts:29-38, :144-188 |
| **P3** `ui-features.spec.ts:241`（Classic/Current 切换） | — | 已修：默认期望改成 Current，并等待 worker 异步重算完成 | tests/ui-features.spec.ts:307-321 |
| **P3** `ui-features.spec.ts` 的 history 那条 | — | **靠删除消解，不是靠修复**：History 屏幕被删，其"存分→回放"断言折进 Results 的"查看回放"测试 | 79099bb:tests/ui-features.spec.ts:143-152 vs 现 :209-216, :264 |
| **P3** `perf.spec.ts:96`、`mod-rate` DT/HT | — | 断言未做任何改动——说明当时确实是 flake，与 P3 的预判一致 | `git diff --stat` 对这两文件为空 |
| **P3** 两条判定 spec | — | 仍红。根因已确立（harness 原始时基 vs `getCurrentTimeMs()`）。**修复所需钩子已在树里且被本次提交加入**，只接了 1/7 个消费者。osu! 那条另有 PF=0.8 的几何嫌疑（R19c），不能默认与 mania 同因 | GameplayScreen.svelte:278-288；tests/gameplay-judgement.spec.ts:261-270 |
| **P3** `PLAYFIELD_SCALE 0.8` 是否有输入逆变换 | handoff 提问 | **答案是"没有，且是有意的"**，但只写在 `renderer.ts:375-383` 的注释里，而 spec 的注释断言相反。契约仍未裁定 | renderer.ts:375-383；CursorInput.ts:151 |

---

## 4. 只有项目所有者能回答的问题

### Q1（最高杠杆）视觉权威归谁：官方 parity，还是自创设计？以及"干掉渐变"到底管到哪一层？

**问题**：HANDOFF §0.2 说"参考官方 ppy/osu，不要自己发明设计/行为"，P1 说"重定风格，参考其他优秀设计项目"。mania 第 4–7 轮删掉了逐字移植的 Argon（`ARGON_COLUMN_LAYOUTS`、列背景暗化公式、方向性爆点），换成从 app.css token 自推的双色调；唯一重新采用的官方数字是判定线位置。同时，代码在四个地方各自写下了一条从未被批准的规则——"遮挡/氛围/边缘羽化的柔边可以留，表面着色的渐变不行"——用它保住了 osu! kiai wash、taiko kiai wash、mania stage 的四个 FillGradient，而皮肤侧 30 行外写着"任何填充都必须是单一实色"。

**为什么它排第一**：它一次性决定 `ManiaRuleset.ts` 那 +1060 行的存废、两个 kiai wash、`textureLibrary.ts:307` 的规则文本、`MainMenu.svelte:388` 与 `PROGRESS.md:183` 的按钮规定，以及**此后每一次 UI 改动**。在它定下来之前，强制的三轮截图验证循环没有可对照的标准——审图的人不知道该按哪把尺子判。

**可选项**：(a) P1 对视觉压过 §0.2，第 4–7 轮作为基线，渐变按"填充禁止、边缘可羽化"成文；(b) §0.2 仍然约束，回退向 Argon，P1 只做"删渐变"这一件事；(c) 拆开——几何/时序照官方（判定线位置、音符高度、宽容窗口），颜色/材质自创，这大致就是代码现状。

**答完之后能做的**：mania tap overlay 那个 10 行修复变得值得做（否则可能是废功）；`textureLibrary.ts:307`、`MainMenu.svelte:388`、`PROGRESS.md:183` 可以一次改对；`verticalGradientRect` 可以决定删还是用；`npm run shot` 修好后的截图轮次有了验收基准；mania 七轮重设计可以拿去有 GPU 的机器上做一次真正的验收。

### Q2 项目范围：编辑器、History、回放浏览，回不回来？

**问题**：编辑器（4469+1564 行 + 5 个 spec）和 **History（1758 行，提交信息里完全没提）** 在同一次提交里被删，无 ADR、无理由记录。这不是一个决定而是两个。

**为什么重要**：`docs/SPEC.md:8` 现在仍把谱面编辑器写进项目定位、:163 仍列为阶段 8，`PARITY`/`PROGRESS`/`ACCEPTANCE_AUDIT` 约 30 处按已完成描述。History 走后，每局都在写、且再也读不回来的 `replays` store 成了只写库。而删除编辑器的**同一次提交**又写下了四条以编辑器为唯一存在理由的注释（`sliderPath.ts:241`、`gameplayObjects.ts:301`、`types.ts:195`、`PixiApp.ts:536`）——那几处代码拆分今天仍然正确，理由却已不在树里。恢复不是 `git checkout`：`BeatmapArchive.difficulties` 换成了 `DifficultyHandle`，`History.loadEntry` 对每条成绩做整包 `loadOsz`，正是 P2 与 OOM 修复要消灭的模式。

**可选项**：编辑器——(a) 永久移除并重写 SPEC 范围；(b) 明确延后，写一条 ADR 指向 79099bb（本仓无 remote，那是唯一副本）；(c) 重新移植。History/回放——(a) 作为端口重建到 `DifficultyHandle` + `libraryMeta` 上；(b) 把"观看 + 导出 .osr"嫁接到 SongSelect 已有的本地成绩面板；(c) 接受"只能在结算页看回放"，同时停止无界写入或加清理入口。

**答完之后能做的**：SPEC/PARITY/PROGRESS/ACCEPTANCE_AUDIT 可以一次性对齐；`tools/uishot.mjs` 的 6 个死屏幕可以裁掉，`npm run shot` 恢复可用（这直接解冻强制截图循环）；`serializer.ts` 的去留有了依据；`replays` store 的写入策略可以定；四条悬空注释可以改写成真实理由。

### Q3 `.osu` 格式的写侧：`serializer.ts` 留还是删？

**问题**：174 行，0 调用点，0 测试，且它的读侧在同一次提交里变了（`postProcessBreaks` 强制 newCombo、难度值钳制），所以 `serialize(parse(x))` 对任何有 break 的图已经不再逐字节忠实——它会写出作者从未写过的 NewCombo 位，并静默改写越界难度值。两处改动在重新 parse 后语义稳定，所以不会有任何东西发现。它作为"格式写侧"是静态正确的（节序、effects 位域、type 位 4-6、五字段 hitSample、mania hold 的 `endTime:sample` 打包都与 parser 镜像），但它不可能完整：内存模型不持有多数 `[General]` 键、`[Colours]` 的 SliderBorder/SliderTrackOverride、背景 x/y 偏移、storyboard AST。另需澄清：常被引用的"往返测试发现了两个真 parser bug"发生在序列化器开发期，**从未作为 spec 进过 git**，两个 bug 早已修好。

**可选项**：(a) 留下 + 补一个把已知模型边界损失钉死的往返 spec（并修 `:57-60` 那条引用已不存在 parser 代码的 Bookmarks 注释）；(b) 原样留着，接受一个无测试孤儿；(c) 删掉，并撤销 `ACCEPTANCE_AUDIT.md:54` 那句已成假话的"有 round-trip 测试"。

**答完之后能做的**：`parser.ts` 的三处 parity 改动获得唯一可行的自动化对照面（往返）；`docs/` 少一条假陈述。

### Q4 parity 工作的可证伪标准是什么？

**问题**：本次归档改了大量**数字**：taiko `i=2`（每张 taiko 图的星级都变）、mania `OverallStrainEvaluator` 重写（每张有重叠长条的图都变）、taiko 血量常量、taiko combo/bonus 分流、catch 掉血拟合、catch tick 边缘裕度、osu! 的三条判定/HP/计分规则。每一处的依据都是注释里引用的 C# 片段，没有一处有数值夹具。而 CLAUDE.md 保留 classic 的理由正是"classic 可以和 rosu-pp/oppai-ng 交叉校验，current 没有任何外部实现可比对"——也就是说**所有 current 侧的 parity 改动在本仓库内不可证伪**。

**为什么重要**：这是一条标准，不是一堆分散的"要不要写测试"。定了它，才知道下一个 parity 改动的完成定义是什么；不定，则每一轮 parity 工作都只能靠"注释里贴了 C#"自证。它同时决定 catch 假 classic 分叉（选 Classic 静默拿 current）要不要真的去补。

**可选项**：(a) 从真实 osu!lazer 抓少数几张图的 golden 值做夹具，作为 current 侧的验收线；(b) 接受"注释里引用 C#"就是标准，并把 classic 的交叉校验用途正式降级；(c) 规定 current 的改动只允许做能通过 classic + 外部实现验证的那部分。附带要一起答的：catch 是否真的补一个 20260706 之前的 classic 计算器，还是给 catch 隐藏/置灰版本切换并改掉那两条假注释。

**答完之后能做的**：taiko/mania/catch 的一批数值改动从"无人能验"变成"有验收线"；`registry.ts:42-44` 与 `catch/calculator.ts:3-7` 可以改对；R13 里那一大片零覆盖有了优先级依据。

### Q5 判定的坐标契约：绝对指点设备该按哪个空间算？

**问题**：`renderer.ts` 用 0.8 缩放画 playfield，`CursorInput` 读未缩放的父级——鼠标玩家自洽（光标和物件同受 0.8），但数位板/触屏的物理接触点与绘制光标有 0.8 增益错配，DOM flashlight 以物理指针定心而不是可见光标，且 `gameplay-judgement.spec.ts` 把 PF=0.8 烘进 `toClient`、在 demo 夹具上注入最坏 40.0px 误差（半径 40.96px，余量 2.3%，尚未计 stacking）。官方 lazer 的 `OsuPlayfieldAdjustmentContainer` 是连输入一起变换的，所以现状是一处**有意的偏离，且只记在 renderer 的注释里**。

**为什么重要**：它决定 harness 时基修复能不能真的让 osu! 那条 spec 变绿——如果不同时定下 `toClient` 的方向，修完时基仍可能红，或者把现在通过的 `gameplay-hiterror.spec.ts` 翻红。

**可选项**：(a) `CursorInput` 反解 root 变换（对齐 lazer，spec 的 PF 因子和注释同时变正确，FL 遮罩也要跟同一因子）；(b) 判定保持原始空间，从两个 spec 里删掉 PF 因子，并在 `renderer.ts` 写明绝对指点是已知非 parity；(c) 把 0.8 上提到共享 stage——但那会动到四模式共用的 letterbox 契约。

**答完之后能做的**：7 处 `installTrackTimeCapture` 消费者的时基修复可以和坐标口径一次改完；两条已知红测试有了明确的完成定义；平板/触屏玩家的体验有了定论。

### Q6 病态谱面在**游玩**时该怎么办？

**问题**：星级侧现在静默截断到 10000（浏览不再崩），但 `modes/catch/convert.ts` 没有任何上限——注释点名的那张真图一旦真去玩就照样打死标签页。现状是三种里最差的一种："浏览正常、一玩就崩"。另外 `MAX_EMPTY_SECTIONS_PER_GAP` 的截断被注释描述为"结果不变"，实际是数量级的数值变化，且 taiko!classic 与 catch 的同型循环还没守卫。还有那条只记在测试注释里的 ~2500-3000 物件超线性导入成本悬崖。

**可选项**：(a) 在 `modes/catch/convert.ts` 镜像同一个 10k cap，接受"能玩但数值静默变形"；(b) 在导入/meta 阶段检测并在 SongSelect 里把该难度标为不可玩（需要一个现在不存在的 UI 元素）；(c) 截断 + 非致命警告。附带：截断改变星级时，要不要把该难度的 SR 记成"未知"而不是一个更小的错数。

**答完之后能做的**：三个缺守卫的循环可以一次补齐；导入路径的失败模式有了统一语义；那条成本悬崖是"待查 bug"还是"已知边界"有了定性。

### Q7 谱面自带打击音要不要接上？

**问题**：`SamplePlayer.setBeatmapFiles()` 在 `src/` 里没有调用点，所以 `.osz` 里的自定义打击音、`HitSample.filename`、custom index ≥ 1 在**实际运行的应用里永远解析不到**，全部静默回落到皮肤（这是静默降级，不是报错）。缺的只是 `App.svelte` 三个游玩入口里 `preloadDefaultSamples()` 旁边的一行。

**为什么它需要人来定**：补上必然打破 `tests/hitsound.spec.ts:193` 和 `:248` 把 `decodeAudioData` 钉死在 13 次的两条断言——那是有意设的绊线，必须在同一次改动里被**有意**更新，否则会被读成打击音回归。`docs/PARITY.md` 把这条标成"已修"，高估了实际状态。

**可选项**：(a) 接上并同时更新两条基线断言；(b) 明确接受"只用皮肤采样"，并把 PARITY 那条改回未实现。

### Q8 存档兼容：旧成绩还算数吗？

**问题**：本次一口气改了 osu! 的三条计分/HP 规则（尾巴 miss 不断 combo、combo 结束加成改判、tick 门控）、taiko 的整套 combo/bonus 分流与血量常量、mania 的 rank 门槛与长条封顶、catch 的准确率分母。IndexedDB 里已存的成绩是按旧规则产生的，而 Results 与 SongSelect 的本地成绩面板会把新旧数字并排比较。持久化的成绩结构里没有任何计分版本字段。

**可选项**：(a) 加一个计分版本戳，按版本显示/过滤；(b) 一次性清空或迁移；(c) 接受漂移，在 UI 里说明。

### Q9 catch 到底是不是键盘唯一？

**问题**：普通游玩下的鼠标操作被删除了（对齐官方：`CatcherArea.Update()` 从不读实时指针，鼠标只属于 RX）。但这是浏览器构建：触控板/触屏/数位板用户实际上无法玩 catch，除非选 RX，而 RX 又会绕开刚刚被恢复的 walk/dash 模型。`Settings.svelte:1452` 还在告诉用户鼠标拖动可用。

**可选项**：(a) 保持键盘唯一，改掉文案；(b) 作为明确标注为"非官方"的可选项恢复指针跟随；(c) 计分游玩保持键盘唯一，检测到粗指针/触摸设备时自动启用 RX 式鼠标控制。

### Q10 mania 的三个具体取舍

- **掉手是否立刻断 combo**？官方发 `HoldNoteBodyJudgement`（MinResult = ComboBreak），本移植不发。做了就意味着长条贡献 3 个判定而不是 2 个，改变 `totalJudgements`、combo 分分母和所有既有 mania 成绩。选项：(a) 在 `handleKeyUp` 空分支发一个只断 combo 的判定（便宜、不动准确率）；(b) 完整 body-tick 模型；(c) 接受偏离并与缺失的 `HpMultiplierNormal` 拟合一起记为已知简化。
- **`SkinSource` 要不要加 per-column 颜色查询**？被删的 Argon 注释和它的替代者用同样的措辞承认同一个缺口："SkinSource 不暴露 mania 每列颜色查询，无论什么皮肤都用这套配色"。这是 mania 唯一一处需要改动四条缝之一的事项。反对理由也成立：双色调的"亮度交替 = 哪根手指"编码会被用户配色破坏。
- **taiko 强击模型走多远**？`tryUpgradeToStrong` 用"窗口内按另一个键"替代官方的"第一个键仍按住"，`recordDrumrollTick` 干脆无条件给强击 tick 加成。修正需要给输入路径加按住状态，是设计改动不是 bug 修复。

### Q11 SongSelect 的每难度星级要不要随 mod 实时变？

**问题**：这一个产品决定直接决定 R5 需不需要真做工程（在途去重 + 有界缓存 + 可能的取消），还是整段消失。今天 `starRatingFor` 的整条慢路径只服务"非聚焦行 + 有 mod"这一种情况；无 mod + current 的绝大多数情况走的是零解析快路径。

**可选项**：(a) 每行实时 —— 保留机制，必须补去重与有界缓存；(b) 只有聚焦难度显示带 mod 星级，其余显示无 mod 值并加一个细微标识 —— 慢路径和 `diffBeatmapCache` 一起删掉；(c) 每行实时但排序始终用存储的无 mod 值，让比较器永不触发加载。

**关联的第二问**：`libraryMeta.sets[].starRating` 是权威值还是首帧缓存？现在它在导入时被持久化，而 `loadOszNarrow` 每次未命中缓存的展开都会为每个难度重算同一个值，且没有注入路径。

### Q12 主菜单点唱机允许依赖"用户至少打开过一次选歌"吗？

`buildMenuQueue` 只读 `libraryMeta`（menuQueue.ts:44），而唯一给旧数据补齐 meta 的是 SongSelect 的 `onMount`（SongSelect.svelte:590-592），且 backfill 失败分支只记 error 不写 meta。升级后直奔主菜单 = 静音，与空库无法区分。db.ts 的七个独立 IndexedDB 数据库注定跨 store 不原子，所以这是个长期问题而不是一次性 bug。选项：(a) 接受；(b) 把补齐移到应用启动/存储层；(c) menuQueue 对缺 meta 的 id 回退到 `library.listIds()`。

### Q13 产品默认值三连（可以一次答完）

- **FPS 表默认开**：它是为了从唯一有 GPU 的那台机器拿真实帧数才打开的诊断决定，代码里没有任何东西标它是临时的，会就这么作为永久默认发布。
- **3300ms 过场最短驻留**：两阶段入场的全部意义是让加载与动画并行，于是动画自己的下限成了每次开局的时间瓶颈，快机器上纯属填充。它同时决定玩家能看到多少 HP 充能动画。
- **HP 起手充能动画**：已经被两种权威来回翻过两次（用户报"看着像坏了"删掉 → 本次按 `HealthDisplay.cs` parity 恢复）。无论保留与否，触发点都必须从 `setup()` 移到 `beginPlayback()`。

### Q14 设置页里 6–7 个未接线的开关

`gameplay.cursor.size`、`gameplay.cursor.autoSize`、`osu.cursor.trail`、`osu.cursor.ripples`、`osu.playfield.border`、`hud.visibility`、`gameplay.keyOverlay.alwaysShow` 全部只被 Settings 自己读回。本次归档给 snaking 建立了接线范式（只接了这一个），还给它们加了搜索词，让死开关更容易被发现。选项：(a) 全部实现（主要是 `modes/osu/renderer.ts` 的工作）；(b) 实现便宜的两个（光标大小、按键显示）其余隐藏；(c) 在有东西之前先撤掉"游玩"分类。

### Q16 `docs/agents/` 引入的第三方约定要不要？

本次提交新增了 `docs/agents/{domain,issue-tracker,triage-labels}.md`（+96 行），它们引用 `CONTEXT.md`、`docs/adr/`、`.scratch/` 三个目录——**三个都不存在**。CLAUDE.md 的处理方式是"缺失时静默继续，不要提示、不要预先补建"。既然接下来要做的正是一次结构化规划，是否采用这套约定（尤其 ADR 目录，考虑到本轮最大的两个空缺就是"删除无 ADR"）需要一个明确回答。

---

## 5. 事实核查说明

### 5.1 事实核查逐行确认的（可当作证据用）

- **R1 seek 泵取消竞态**：确认。`GameplayScreen.svelte:1130-1207` 与 :1000 / :1023-1025 / :1230 的读码结论一致，`isSeeking` 除模板外无读者。
- **R2 taiko 分母**：确认，并给出了量化（10%/25%/全 finisher → 丢 90.5k / 149k / 214k）。`scoring.ts:87` 与同函数自身注释直接矛盾。
- **R3 catch 双翻转**：确认，且给出数值反例（slides=2 → 官方 0.072 vs 本移植 0.928）。
- **R5 `starRatingFor` 无去重**：确认，`grep -n inFlight src/ui/SongSelect.svelte` 无结果。
- **R6 mania tap overlay**：确认，实际运行编译后的 builder 取到了输出 SVG（tap 填充 `rect rx=4` vs 供给它的开放路径 overlay）。
- **R7 HP 充能与 `start` 门**：确认（:748 早于 :783 与 :652）。
- **R15 worker 内 rAF**：**实测**。用本仓自带 Chromium 向 Blob worker 投递，`typeof self.requestAnimationFrame === 'function'` 为真且回调触发——难度 survey 把它列为"无法从仓库判断"的开放问题，现已可结论化为一条待修的机制问题，不是待决策问题。
- **archive refs 的独有内容**：`archive/2026-09-06/restart-baseline` == bd291d0；`head` == 79099bb；`stash-0` 从 79099bb 分叉，`stash-1`/`stash-2` 从更早的 <pruned> 分叉。排除 `src/editor/**`、EditorScreen、History.svelte、`tests/editor*` 后，任一 stash 中存在而 bd291d0 中不存在的文件**只有一个**：`tools/_tmp-history-shot.mjs`。"是不是丢了活"这个问题可以关闭。
- **P1 剩余渐变的实测基线**：`src/app.css` 出现次数 0；`src/ui/*.svelte` 共 33 行（GameplayScreen 6 / MainMenu 14 / Results 6 / SongSelect 3 / Settings 2 / OffsetWizard 1 / HitErrorBar 1），MainMenu 那 14 行全是 mask 或 repeating hatch。**本文采用这组数字**，不采用测试 survey 的"~90 hits"（那是按多行声明的行数计的）。
- **`collectPageErrors` 实测口径**：22 个 spec 调 `page.goto`，16 个装收集器，缺 6 个（`mod-defs`、`mod-gameplay-effects`、`mod-rate`、`input-track-time-rate`、`skin-parser-mania`、`hitsound-beatmap-samples`）。

### 5.2 事实核查推翻的 survey 结论（本文已按修正版写）

1. **`gameplay-slider-texture-poison.spec.ts` 守的不是它头注释说的两个修复**。测试 survey 把该头注释当事实转述；渲染 survey 读了代码，后者为准：`batchMode` 全仓只存在于该 spec 的注释里，ramp texture 已被 SDF 重写整体删除，"我们没有任何一个设自定义 shader"也是假的。
2. **osu! 的 0.8 缩放对真实玩家的影响被夸大了**。玩法逻辑 survey 写"平板/触屏点击处离物件绘制位置最远 ~51 单位"，但 `cursorLayer` 在 `root` 之下（renderer.ts:1260-1269），鼠标玩家对准可见光标即命中，且系统光标被隐藏。本文采用收窄版（R19 a/b/c）。
3. **"catch 两版一致"不成立**。难度 survey 把 classic/current 切换整体记为"完好且可切"，taiko/catch survey 引 `docs/ALGORITHMS.md:24-26/:793` 反证，后者为准：选 Classic 的 catch 静默拿到 current 算法，两条声称一致的注释都不在本次 diff 里（既有漂移）。

### 5.3 CLAUDE.md 的证据地位（重要）

`git cat-file -e 79099bb:CLAUDE.md` 失败——**`CLAUDE.md` 是 bd291d0 内部新增的 +165 行**，不是既有权威文档。它是与被它描述的代码同批次写成的自述，不是对代码的独立检查。十份 survey 里有九份把它当独立权威引用（"CLAUDE.md 已经点出…"）。已被这轮调查证伪的四处：

1. "`textureLibrary.ts:278` 记着当前是 Round six" —— round 六的标题在 :280，round 七在 :326；
2. `installTrackTimeCapture` 的消费者名单漏了 `catch-dash-speed` 与 `gameplay-hiterror`，且错误地包含了在同一提交里丢掉该协议的 `gameplay-judgement-catch`；
3. `collectPageErrors` 的 16/22 分账（见 5.1，两个被点名的"纯单元 spec"实际会开页面）；
4. 四条缝一节仍把 `DifficultyCalculator.calculate` 写成同步返回 `DifficultyAttributes`，而 `types.ts:54-59` 已改成 `Promise`。

本文凡引用它时都以代码行为准，把它当作被审查产物的一部分。

### 5.4 完全无人调查的部分

以下文件在本次 diff 里有实质改动，**十份 survey 无人认领**（内容见 §1.11）：

- `src/ui/GameplayBackground.svelte`（+32，含一个针对"跳转还是会卡"的独立冻结修复，无测试）
- `src/beatmap/parser.ts`（+50，三处会移动四模式数值的 parity 改动，无测试）
- `src/ui/LoadingScreen.svelte`（+287，新纳入 git，在每次屏幕切换的首帧路径上；其版权边界声明与两阶段入场门的交互无人核实）
- `CLAUDE.md`（+165，新建）与 `docs/agents/*.md`（+96，新建，引用三个不存在的目录）
- 十个小文件：`difficulty/applyMods.ts`、`difficulty/osu/current/speedEvaluators.ts`、`.gitignore`、`ui/DebugHarness.svelte`、`ui/OffsetWizard.svelte`、`ui/MusicVisualizer.svelte`、`ui/GameplayTransition.svelte`、`ui/HitErrorBar.svelte`、`ui/hitErrorStats.ts`、`ui/Settings.svelte` 的搜索词块

### 5.5 本次调查的边界

- **没有任何 survey 重跑过门禁**。`0 errors / 7 warnings` 与 `175 passed / 2 failed` 是归档时记录的数字，本轮全部结论来自读码与局部实测，不是来自一次新的 `npm run build && npx playwright test`。
- **`npm run shot` 无参必然 exit(1) 是推断，不是实测**（推断链完整：默认 `'all'`→枚举全部 key→6 个屏幕点击 `src/` 中出现 0 次的按钮名→写 `*.FAILED.png`→exit 1）。
- **本轮没有人看过任何一张渲染出来的图**。开发机无 GPU，SwiftShader 软件光栅化。mania 七轮重设计的最终形态、两个 kiai wash、LoadingScreen、以及全部 P1 扁平化结果，**从未在有 GPU 的机器上被人眼验收过**（`LoadingScreen.svelte:1-52` 自称走过截图轮，是唯一的例外声明，未经复核）。任何"看起来对不对"的判断都不在本调查的能力范围内。
- **`renderer.ts:2546-2550` 的 `kiaiGradient.destroy()` 标为未验证余量**，不是已证 bug：poison spec 在这棵树上通过，且如果 batcher 路径被污染，Graphics/approach circle 会大声报错。列出它是因为守着它的那条注释断言得比代码能支持的更强。
- **2026-07-28 的 parity 审计文档不存在于仓库任何位置**（`docs/`、`docs/agents/`、`docs/research/` 均无，`.scratch/` 不存在）。它只以 38 处带 `confirmed_bug`/`high_suspicion` 标签的代码注释存在。因此**无法区分"审过并有意不修"与"根本没审到"**——R2 和 R3 这两个半落地项到底属于哪一类，无从判断；taiko 转盘 requiredHits 的近似、鼓卷 tick 模型是否被审查过，同样无从判断。
- 证据薄的地方已就地标注（`tests/gameplay-seek-stability.spec.ts:24-31` 的 ~2500-3000 物件成本悬崖只有一条测试注释为据，未独立复现）。
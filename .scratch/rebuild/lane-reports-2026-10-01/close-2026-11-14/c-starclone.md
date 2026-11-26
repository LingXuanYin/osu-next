# c-starclone：250（选歌页星级不经主线程中转整份谱面）

分支 `impl/c-starclone`，基于集成分支 `b9d21194`。提交：
- `8a6c2735`：先红 spec。
- `3945f23f`：实现与单测。
- `70bfa0e3`：并入集成分支 `f1f30101`，只有复查报告与票面文件，无冲突。
- `42177b08`：回归修正，见「远端回归」。
- `7e51155a`：并入集成分支 `<pruned>`（249 的 catch 改动，与本票文件无重叠）。
- 末次提交：本报告与证据。

## 核对

票面与复查 F N-1 的说法与当前代码一致：
- `src/beatmap/oszOffThread.ts:52-58`：`worker.onmessage` 里 `decode(result)` → `rehydrateParsedBeatmap`。主线程在这里接收 oszWorker 解析出的整份谱面，这次接收本身就是一次结构化克隆反序列化。
- `src/screens/songSelectRawBeatmap.ts:64-75`：`loadOszDifficulty` 取回整份 `Beatmap`，在主线程上按「内容身份|难度文件名」常驻缓存。
- `src/screens/songSelectStarRating.ts:350-358`：在 `setTimeout` 防抖之后先 `loadBeatmap`，再 `calculate`。
- `src/difficulty/workerClient.ts:131,163-164`：`postMessage` 发出 `{ ...beatmap }` 与控制点快照。主线程在这里同步克隆整份谱面。
- 选歌页的跟随器对每个可见难度行都发请求，所以展开含大难度的集合就会触发，选中的是哪个难度都一样。

官方：
- `osu.Game/Beatmaps/BeatmapDifficultyCache.cs:39` 用 `ThreadedTaskScheduler(1, …)`。
- 同文件 `:187-200` 在后台线程上取谱面（`GetWorkingBeatmap` → `GetPlayableBeatmap`）并计算。Update / Draw 线程不碰谱面对象。

先红读数（远端，`8a6c2735`，×3，`c-starclone/red/`）：
- A（开着 EZ 点重集）：最长任务 372 / 806 / 403 ms，LoAF 全部归因 `Worker.onmessage`。
- B（停在重集上加开 DT）：393 / 377 / 373 ms，也是 `Worker.onmessage`。

在 Chrome 里，主线程收到 Worker 消息时的反序列化记在 `Worker.onmessage` 名下。B 里的谱面在主线程缓存里，发出时的克隆落在同一个任务（`setTimeout` → `calculate` 链在 onmessage 的 then 里）。读数与复查 S6 的 337–765 ms 同量级。

## 设计（做法一：星级 Worker 从归档字节自己解析）

- **`src/difficulty/archiveDifficulty.ts`（新）**：
  - `ArchiveBeatmapCache.calculate(request)`：解析过的谱面按 `key = 内容身份|难度文件名` 留着。请求带字节就解析（`retain` 为真时留下）；只带键而缓存里没有，回 `not-cached`；难度不在归档里，回 `missing-entry`。查缓存、解析、落缓存都在第一个 `await` 之前做完，所以 Worker 里先到的计算与后到的 `forget` 消息不会交错。
  - `computeDifficulty` 是四模式计算器的分派，原先 `worker.ts` 里的 switch 抽了出来。
- **`src/beatmap/oszWorkerProtocol.ts`**：抽出 `parseArchiveEntry(data, name)`。oszWorker 的 `parseEntry` 与星级 Worker 共用这一段解压与解析，解析代码只有一份。
- **`src/difficulty/worker.ts`**：新增两种消息，原 `DifficultyWorkerRequest` 不变（导入与过渡屏手里有谱面，照旧走它）。
  - `{kind:'archive'}`：用这个线程的 `ArchiveBeatmapCache` 算，回 `ArchiveDifficultyOutcome`。
  - `{kind:'forget'}`：丢掉对应的解析结果，不回消息。
- **`src/difficulty/workerClient.ts`**：新增 `calculateDifficultyFromArchive` 与 `forgetArchiveDifficulties`。
  - 没有 Worker、或 Worker 永久坏掉时，在主线程上用另一份 `ArchiveBeatmapCache` 跑同一段代码。
  - 在途请求遇到 Worker 崩溃，用同一份字节在主线程上重算（字节是拷贝不是转移，所以还在）。只带键的在途请求回 `not-cached`，由调用方带字节重发。
  - `PendingEntry` 改成 settle / fallback 闭包，两种请求共用一套崩溃处理（34b 的语义不变，原有 3 条崩溃单测照旧绿）。
- **`src/screens/songSelectRawBeatmap.ts`**：`RawBeatmapLoader` 从「取谱面」改成「算属性」（`attributes` / `starRating`）。
  - 解析过的键（`parsedKeys`）下次只发键：不读 IndexedDB，不发字节，换 mods 只重算。对应官方 `WorkingBeatmap` 留着解析结果。
  - 对方回 `not-cached` 时作废账，带字节重发。
  - D162 的代次保留：发出时代次变了，传 `retain:false`；结果回来时代次变了，不记账。`forget` 同时发给 Worker。
  - 删掉了在途合并：跟随器 `maxConcurrent` 为 1，同一时刻只有一条计算在飞，第二条开始时第一条已经记了账。
  - 诊断钩子 `cachedCount` / `cachedContentHashes` 保留，口径从「主线程缓存了几份谱面」变成「Worker 留着几份解析结果」。43o / 16b 的 spec 读的是同一个钩子。
- **`src/screens/songSelectStarRating.ts`**：跟随器按「交给 `calculate` 的难度」做成泛型 `S`，默认 `Beatmap`，过渡屏不变。选歌页用 `ArchiveDifficultyRef`（setId + 内容身份 + 难度文件名，没有谱面内容），行为不变。
- **`src/shell/beatmapDifficultyCache.ts`**：`starCalculatorForDisplay(real)` 包一层诊断日志和 43i 的覆盖钩子；`calculateStarRatingForDisplay` 改成它包 `calculateStarRatingReal`，导入与过渡屏不变。
  - 选歌页交给 `__ow43iCalculateStarRating` 的第一个参数从 `Beatmap` 变成难度引用 `ArchiveDifficultyRef`。引用带 `metadata.version`（难度名，与 `Beatmap` 同形），钩子按难度名认难度的读法在两种来源下相同；73 靠它钉星级（第一轮回归里缺这个字段导致 73 红，见回归）。43i 的钩子只把参数透传给 `__ow43iRealCalculate`，后者已改成同一个归档直算入口。
- **`src/screens/SongSelect.svelte`**：
  - 跟随器接归档直算。
  - 排行页的满连击（43p）原先共用 `rawBeatmapLoader.get` 的主线程谱面，改为直接 `loadOszDifficulty` 读选中这一份。它只在排行标签、选中项变化时读一次，结果按键缓存在 `maxComboCache`。

主线程现在不再为星级持有任何难度的 `Beatmap`。选中难度进入游玩时走 `loadArchive` → `handle.load()`，路径未动。

## 先红（`8a6c2735`）

`tests/250-star-rating-off-main.spec.ts`，由复查 S6 改成正式 spec。夹具：Tiny 加 20 万行 mania「Huge」，外加一个轻集。
- **A**：先停在轻集上、开 EZ（这时重集收起，Huge 不在可见行），再点重集。窗口终点是全局星级缓存里出现 `…|huge.osu|mania|EZ`，再加 500 ms。这样保证窗口里一定有 Huge 的这一次计算，不靠固定时长。
- **B**：停在重集上加开 DT，终点是 `…|huge.osu|mania|DT,EZ`。此时 Huge 已解析，改前是在主线程上克隆缓存里的谱面。
- 判据：窗口内 `longtask` 最长 < 200 ms。依据是改前最小读数 337 ms（复查 S6b），以及复查 S6a 没有重集时的切集 ≤ 52 ms。
- 远端 ×3 全红：A 372 / 806 / 403，B 393 / 377 / 373（`c-starclone/red/`）。

单测先红：`archiveDifficulty.test.mts` 在模块不存在时整文件失败；`songSelectRawBeatmap.test.mts` 换成新接口后同样。

## 改后

- **远端**（`3945f23f`，×5，`c-starclone/green/`）：5 passed。A 的最长 longtask 为 0 / 55 / 0 / 0 / 0 ms，B 五次都是 0（窗口内没有 ≥ 50 ms 的任务）。剩下的 LoAF 只有 60–72 ms 的界面帧（点击处理 33 ms）。
- **本机**：`node tools/local/e2e.mjs c-starclone 42680 --gpu tests/250-star-rating-off-main.spec.ts`，1 passed。
- **数值**：`archiveDifficulty.test.mts` 用 12 份谱面覆盖四模式（ppy 合成夹具与本仓边界谱面：nan / 极快 / 零长滑条、旧版堆叠、taiko strong、catch 小水滴、mania 双台 CS11）。每份 × 5 组 mods：无、HR、DT+HD、EZ+HT、DT 速率 1.35 设置值，第二组起走解析缓存。与改前链路 `deepEqual`，全部属性字段逐位相等。改前链路是：oszWorker `parseEntry` → structuredClone → `rehydrateParsedBeatmap` → `buildWorkerRequest` → structuredClone → `handleDifficultyWorkerRequest`。
- **边界**：`workerClient.test.mts` 新增两条：
  - 用假 Worker 在另一侧跑 `handleArchiveDifficultyRequest`，双向过 structuredClone，断言来回消息里任何一层都没有 `hitObjects`；判据先确认能认出改前那种消息。`forget` 传到 Worker；忘掉之后只发键回 `not-cached`。
  - Worker 在归档直算在途时崩溃：带字节的请求在主线程上重算，结果正确；只带键的回 `not-cached`。
- **单测**：本票相关 6 个文件 72 条全绿（`c-starclone/unit/unit-250.txt`）。
- **变异**（`c-starclone/mutation/raw-loader.txt`）：
  - m1，发出时不看代次：红 1 条（D162 读 store 时 forget）。
  - m2，回来时不看代次就记账：红 1 条（D162 等计算时 forget）。
  - m3，`forget` 不传给 Worker：红 2 条。
  - m4，`not-cached` 后不作废账：0 条红，是等价变异。之后的带字节重发会重新记账；作废只在重发也失败时有用（不留一条会误导下一次只发键的账）。

## 远端回归

受影响面（用 `git grep` 找到的，依据是用到了跟随器、星级钩子、全局星级缓存、D162 钩子、难度 Worker 消息形状，或选歌页的星级 / 满连击显示）：
- 全部 `tests/43*.spec.ts`（25 份）。
- 第二轮补上 245-songselect-resume-race：它用同一个拖慢 worker 的钩子。

第一轮（`3945f23f`，`c-starclone/regression/`）：
- reg1（43c–43m，13 份）：204 passed。
- reg3（14 份）：87 passed，10 failed：
  - **73 ×7**：选中行的星级显示「未知」（期望 0.10 等）。原因在本票：73 用 43i 的覆盖钩子 `__ow43iCalculateStarRating` 按 `beatmap.metadata.version` 钉星级，选歌页交给钩子的难度引用没有这个字段，钩子抛错，跟随器按「失败保留原值」处理。夹具难度在导入时算出 0 星，所以显示「未知」。
  - **16b-loader-footer-stars HR ×1**：期望先显示无 mod 的 3.18，实际一上来就是 HR 的 3.45。原因在本票：测试钩子 `installDifficultyDelayHook`（`tests/helpers/loader16b.ts`）只拖慢带 `beatmap`+`mods` 的 Worker 消息，选歌页的归档直算换了消息形状，没被拖慢。选歌页的 HR 值先进了全局缓存，过渡屏直接命中。
- 修正（`42177b08`）：
  - `ArchiveDifficultyRef` 加 `metadata.version`（与 `Beatmap` 同形，选歌页从集合元数据取难度名），覆盖钩子在两种来源下读法一致，73 不用改。
  - 拖慢钩子同时认 `kind: 'archive' / 'forget'`。这是测试仪器跟着消息形状改，判据不变。

第二轮（`42177b08`）：16b-loader-footer-stars、73、245、16b-s4-shared-parts、250、43i、43o-d162 共 7 份，47 passed（`regression/c-starclone-reg4-1*`）。

第一轮里 reg1、reg2 那 25 份 43 系 spec 在 `3945f23f` 上跑过；`42177b08` 只改了难度引用多一个字段与测试拖慢钩子，没有对它们重跑。

## impeccable

`SongSelect.svelte` 只改了脚本段，没有改样式或模板。`detect --json` 输出 `[]`（`c-starclone/impeccable/SongSelect.svelte.json`）。用户可见的界面没有变化，不走截图三轮。

## check

`npm run check` 退出 0：
- `3945f23f`：9868 / 9868。
- `42177b08`：9868 / 9868。
- 并入 `<pruned>` 后（`7e51155a`）：9875 / 9875，末尾 20 行在 `c-starclone/check/check-e3697542-tail.txt`。本机 250 在这一提交上 1 passed。

## 范围外发现

- 测试拖慢钩子是按消息形状写死的：`tests/helpers/loader16b.ts:806-821`、`tests/16b-s4-shared-parts.spec.ts:331-343`。本票换了选歌页的消息形状，所以前者跟着改了；后者只拖导入那一路（仍带 `beatmap`），这次不受影响。以后再换 Worker 协议，这类钩子会静默失效，表现为「拖不住」：用例红在时序断言上，不是报错。建议 Worker 客户端暴露一个测试用的统一拖慢点，代替各 spec 各自猴补丁 `Worker.prototype.postMessage`。


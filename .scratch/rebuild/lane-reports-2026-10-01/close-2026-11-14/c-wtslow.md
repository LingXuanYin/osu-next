# c-wtslow：256 难度 Worker 测试拖慢点

分支 `impl/c-wtslow`，基于集成分支 `46cfb785`（交付时集成分支未前进，无需合并）。

## 核对

票面说的两处补丁都在：`tests/helpers/loader16b.ts` 的 `installDifficultyDelayHook`（当时 806-821 行）和 `tests/16b-s4-shared-parts.spec.ts` 的 `installPersistentWorkerDelay`（331-343 行）。两处都按消息形状挑（`beatmap`+`mods`，或 `kind: 'archive' | 'forget'`），且都猴补丁整个 `Worker.prototype.postMessage`。

另有一处差异：s4 那份补丁不认 `kind: 'archive'`。250 把选歌页星级改成归档直算之后，s4 的「读库被拖慢」只拖得住重建里走旧形状的请求，这就是票面说的静默失效，现状里已经存在。

## 做法

- `src/difficulty/workerClient.ts`：新增 `postToDifficultyWorker(worker, message)`，三处 `postMessage`（计算、归档直算、`forget`）都走它。它读页面全局 `__owWorkerPostHooks.difficulty`，有就 `hook(message, send)`，没有就直接 `postMessage`。不看消息形状。生产页面上这个全局不存在，代价是一次全局属性读取。
- `tests/helpers/loader16b.ts`：`installDifficultyDelayHook` 改成注册这个拖慢点。延时存 `sessionStorage.__owDifficultyDelayMs`（跨刷新保持，s4 需要）。拖慢点保持消息先后顺序：中途把延时改小或改回 0 时，后发的消息不会越过还在拖的先发消息（`forget` 越过归档直算会让解析结果被错误留下）。每拖一条记一次数。
- 新增 `difficultyDelayHits`、`expectDifficultyDelayEngaged(page, since)`：设了拖慢却一条都没拖到，抛带说明的错误。`setDifficultyDelay` 在页面没装拖慢点时直接抛错。
- `tests/16b-s4-shared-parts.spec.ts`：删掉自己的补丁和 `setLibraryDelay`，改用共用的；首次进入、再次进入、`returnToSongSelectOnce` 三处加「拖慢确实生效过」断言。「从游玩回来」那条不加：恢复不读库，没有请求是正常的。
- `tests/16b-loader-footer-stars.spec.ts`：「初值：worker 被拖慢」那条加同样断言。HR 那条不加：命中缓存时本来就没有请求。
- 判据一个都没动。

## 先红 / 改后

- 单测 `src/difficulty/workerClient.test.mts` 末尾新增一条（假 Worker + 注入拖慢点，三种消息都应经拖慢点，放行前不到 Worker，未注入时直接发）。接线前红：`有拖慢点时，消息在拖慢点放行之前不会到 Worker  actual: 3, expected: 0`。接线后 16/16 绿。
- 浏览器侧的「改坏就报错」，用临时分支提交 `7f9ccba4`（把客户端读的通道名 `difficulty` 改成 `difficultyX`，不并入）在远端跑 s4、footer-stars、245：25 条里 5 条红，其中两条是新的明确报错：
  `难度 worker 的拖慢点没有拖过任何消息（累计 0 条，起点 0）：客户端没走 __owWorkerPostHooks.difficulty，或这一段没有发出难度请求`
  （s4 首次进入、s4 再次进入各一）。另外三条（footer-stars 两条、s4 的 0.5 s 恢复补间）因为拖慢没生效，在时序或文本断言上红，原来的静默漏拖就是这个表现，现在至少有两处能直接指出原因。
- 改后：提交 `903d2bd0` 远端（RTX 4090 D，槽位 3）7 份 spec 49 passed：`16b-loader-audio`、`16b-loader-flow`、`16b-loader-footer-stars`、`16b-s4-shared-parts`、`245-songselect-resume-race`、`250-star-rating-off-main`、`song-select-difficulty-worker`。
- `npm run check` 退出 0，单测 9882/9882，`test:tools` 9/9。

## 本机 e2e

没有跑。改动只在测试仪器和一处纯 postMessage 转发，没有界面改动，远端结果可作验收依据。

## impeccable

没有改 `.svelte` / CSS，不适用。

## 受影响的 spec 面

用到 `installDifficultyDelayHook` / `setDifficultyDelay` 的只有三份：`16b-loader-footer-stars`、`16b-s4-shared-parts`、`245-songselect-resume-race`（只装钩子，不设延时）。其余 import `loader16b` 的 spec 没用到被改动的函数。

## 范围外发现

无。

## 证据

`c-wtslow/`：`remote-green*.txt`（改后）、`remote-mutation*.txt`（通道名改坏）、`check-tail.txt`。

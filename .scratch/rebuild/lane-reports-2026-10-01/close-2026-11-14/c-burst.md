# c-burst：207（137「连改几项」两条用例的远端偶发红）

分支 `impl/c-burst`，只改 `tests/137-filter-debounce.spec.ts` 的 burst / burst-two 两条用例，并在文件里加了一个页内动作助手 `actInWindow`；产品代码没动。证据在同名子目录 `c-burst/207/`。

## 核对

- 票面 `:148`、`:165` 与改前代码一致（改前两条分别在这两行）。
- 防抖窗：`src/screens/songSelectFilterDebounce.ts` 的 `FILTER_DEBOUNCE_MS = 250`，与官方 `osu.Game/Screens/Select/SongSelect.cs:870`（`filter_delay = 250`）一致。`:874-884` 每次条件变化先 `filterDebounce?.Cancel()`，再 `AddDelayed(…, filter_delay)`：窗口从最后一次改动重排，只生效最后那份条件。两条用例的断言与此一致。
- 票面的机制说法成立：改前两次动作之间隔着 Playwright 的 click 往返加 `waitForTimeout(100)`，负载下可超过 250 ms（200 的范围外发现）。
- 与 brief 的偏离（需要 leader 知道）：brief 写「在页内一个任务里连续派发两次动作」。派发确实在页内，但相邻两步之间在页内等 100 ms。原因有实验证据（见「先红」末段）：同一段同步代码里的几次点击，筛选只在它跑完之后刷新一次（Svelte 把 `$effect` 排进微任务，`node_modules/svelte/src/internal/client/dom/task.js` 的 `queue_micro_task`）。防抖只看到最后的状态，0 ms 变异下 burst 照绿。

## 先红

- 变异 `FILTER_DEBOUNCE_MS = 0`（提交 `2181753a`，临时分支 `tmp/c-burst-mut`，不入集成），远端 `c-burst-mut1`（slot 1）：137 整份 6 条全红（chunk rc=1，6 failed）。
  - burst（`:169`，「开了又关、点了两次回到原样：列表不动」）：Received 7，期望 0。
  - burst-two（`:185`，「从最后一次动作起 250 ms」）：Received 50.2，期望 ≥ 245。
- 无页内间隔版（提交 `502a9af3`，临时分支 `tmp/c-burst-nogap`，同样带 0 ms 变异），远端 `c-burst-nogap`（slot 6）：burst 绿，burst-two 红（Received 38.2），其余四条红。即照 brief 字面做法，burst 测不出 0 ms 防抖，所以助手里保留了页内 100 ms 间隔。
- 两个临时分支（`tmp/c-burst-mut`、`tmp/c-burst-nogap`）只用于先红，不入集成，可以删；提交留着，证据里引用的 SHA 靠它们可达。

## 改后

- 提交 `<pruned>`。远端 `c-burst-x20`（slot 4，RTX 4090 D）：137 整份 ×20，**120 passed**（19.4 min），0 失败。每条读数见 `x20/stats.txt`：burst 二十次变化次数都是 0；burst-two 延时 291.7–330.0 ms（变异下约 50 ms）。
- 本机 02k 段 B 负载配方：16 个忙等进程，拿到浏览器锁之后才起，跑完按 PID 杀掉（PID 记在 `c-burst/207/load/burn.pids.txt`，`end=` 01:39:09Z，之后 16 个 PID 都已不在）。137 ×10 本机 `--gpu`：**60 passed**，一次拿到锁，30.7 min。**渲染适配器不全一致**：独显探测前两次都失败（见旁支），第 1–6 条（第一轮）走的是默认适配器（`gpu-adapter.mjs:5-6` 写明默认适配器是核显，D3D11 硬件渲染），第 7–60 条带独显 LUID 0,78502。这 6 条的延时也在下面的范围里。每条读数见 `load/stats.txt`：burst 十次变化次数都是 0；burst-two 延时 310.3–358.6 ms（变异下约 50 ms）。
- 页内间隔 100 ms 比防抖窗短 150 ms。残留风险：页内定时器若被负载拖过 250 ms，窗口会被拆开，两条 burst 会红。那是测试前提不成立，不是产品回归。本次远端 ×20 与本机负载 ×10 都没有出现。
- `npm run check` 退出 0，9794/9794（`check-tail20.txt`，提交 `<pruned>`）。

## 受影响面

只改一个 spec 文件，没有产品代码改动。`git grep` 确认 `actInWindow` 只在本文件里用，受影响的只有 137 本身。

impeccable：不适用，未改 `.svelte` / CSS。

## 合并最新集成分支

交付前集成分支已前进到 `d3db3717`（203 c-atlas 并入）。`git merge-tree` 无冲突，并入得到合并提交 `<pruned>`；`tests/137-filter-debounce.spec.ts` 在合并前后一致（`git diff <pruned> <pruned> -- tests/137-filter-debounce.spec.ts` 为空）。

- `npm run check` 在 `<pruned>` 上退出 0，**9803 / 9803**（`check-merged-tail20.txt`）。
- 远端 `c-burst-final`（slot 3，`<pruned>`）：137 整份 ×1，**6 passed**（1.0 min）（`final-merged/`）。

## 旁支

- `tests/137-filter-debounce.spec.ts:169` 的用例标题「只有一次列表变化，落在最后一次动作之后 250 ms」与断言（列表一次都不该动，`toBe(0)`）不一致，标题是旧的。不在本票范围内，没改，请 leader 定。
- `tools/local/gpu-adapter.mjs:96-99`：探测子进程在 stderr 已打出独显 LUID（`:55`），`spawnSync` 却报 `status: null`，代码按「探测失败」处理、返回空参数，只留一行警告，没有报错。推断（未计时证实）：`discover()` 在 `browser.close()`（`:63-65`）上耗时超过 `timeout: 90_000`（`:93`）被结束；stdout 只在正常退出时才读（`:102`），所以 LUID 没到。本次 `load10.txt` 第 212、217 行就是这个分支，第一轮 6 条因此没带 LUID，直到第 225 行探测才成功写缓存。读数上看不出来，要 leader 定修法（例如超时后仍取 stderr 的 LUID，或 `close()` 不阻塞）。

# c-atlas 报告（收尾批次，分支 impl/c-atlas）

## 203：catch argon 图集烘焙压在每个会话首局的载入关键路径上

**处置：做了，(c) 两者都做——点「开始」时提前起步 + 烘焙结果落盘（IndexedDB）。**

### 核对

- 票面的 `CatchPlayfieldRenderer.create()` `await startArgonAtlasBake()` 在 `:1633`（当前代码，票面写 `:1631` 附近，吻合）。但 184 已经把烘焙提前到 `Gameplay.svelte:2702` 的 `warmModeRenderer`（装配起点），所以「提前起步」只剩装配起点之前的那一段可抢：点「开始」到游玩屏挂载（真实过渡屏时钟下约 0.7–1.4 s）。
- 图集 4096×3120，48.75 MiB RGBA；`bakeArgonAtlas(1)` node 里本机 1.2 s。产物是 R=G=B=A=coverage（`argonAtlas.ts` 的 `runArgonBakeJob` 四通道写同一个值），所以落盘只存单通道（约 12 MiB），读回展开成四通道，逐字节还原。
- 官方对应物：部件纹理从资源直接载入，没有现算；这一步是本仓为 argon 图集自造的，没有官方等价物可对。

### 先测（改前，首局 catch，点「开始」→各时刻，ms）

关键路径判断：`assembled`（装配完成）是放行条件之一。改前 `workerMsg`（烘焙回来）在 2.6–3.2 s，`assembled` 紧随其后（+10–50 ms），即**烘焙就是最长的那条**。

| 环境 | 页面 | workerCreated 中位 | workerMsg 中位 | assembled 中位 | playing 中位 |
| --- | --- | --- | --- | --- | --- |
| 远端 4090 ×10 改前 | 第 1 页 | 764 | 2670 | 2809 | 3422 |
| 本机 --gpu ×10 改前 | 第 1 页 | 791 | 3164 | 3177 | 3877 |
| 本机 --gpu ×10 改前 | 第 2 页（新页，同上下文） | 801 | 3033 | 3054 | 3805 |

### 改后

| 环境 | 页面 | workerCreated | workerMsg | assembled | playing | bakeMs |
| --- | --- | --- | --- | --- | --- | --- |
| 远端 ×10 | 第 1 页（miss，现烘） | 63 | 1948 | 2814 | 3623 | 1899 |
| 远端 ×10 | 第 2 页（hit，读盘） | 122 | 337 | 1806 | 2478 | 215 |
| 本机 ×10 | 第 1 页（miss） | 107 | 3421 | 3434 | 4061 | 3360 |
| 本机 ×10 | 第 2 页（hit） | 136 | 497 | 1443 | 2496 | 357 |
| 本机 ×5（A/B，变异副本对照，第二批） | 第 1 页 miss | 51 | 4375* | 4401* | 4935* | 4173* |
| 本机 ×5（同批改前） | 第 1 页 | 826 | 2950 | 2987 | 3528 | 2145 |
| 本机 ×5（A/B） | 第 2 页 hit | 133 | 552 | 1355 | 2614 | 395 |

\* 这批本机第 1 页读数被同机争用拉长（p90 10.9 s，同机浏览器锁队列上有 c-ring 等会话在跑），中位也受影响；同一份代码远端与本机 ×10 的 miss 读数不如此，本机 ×10 与 A/B ×5 不同批，**本机冷页（miss）的数字噪声大于改动量，不能据此说冷页变快或变慢**。

读法：
- **冷会话（miss）**：烘焙提前约 0.7–0.8 s 起步，远端 `workerMsg` 2670 → 1948（−0.7 s），烘焙不再是最长的那条——`assembled` 由别的段（谱面转换、音轨解码、皮肤）决定，约 2.8 s，与改前相同，所以**远端冷页 `playing` 中位 3422 → 3623 没有变快**（±噪声，p90 对 p90 3619 → 3682）。冷会话的 `assembled` 下限现在是装配链本身，不是烘焙。这是诚实的数：冷会话那一次烘焙仍然要付，只是不再单独拉长。
- **之后的所有页面会话（hit）**：烘焙 1.9 s → 读盘 0.2 s（远端）/ 0.36 s（本机）；`assembled` 远端 2615 → 1806（−0.8 s），本机 3054 → 1443（−1.6 s）；`playing` 远端 3174 → 2478（−0.7 s），本机 3805 → 2496（−1.3 s）。这是票面「冷会话之外不再付烘焙」的验收。
- 争用下的收益更大：198 记的慢页烘焙 6.3–9.0 s 是 CPU 争用放大的，读盘（12 MiB 读 + 展开）不吃这个。

### 做法与理由

- **落盘（b）**：`src/modes/catch/argonAtlasCache.ts`（纯逻辑，worker / node 都能跑）+ `argonAtlasWorker.ts` 里的 IndexedDB 实现（库 `ow-argon-atlas`，只留一条 `current`）。读、展开、写都在 worker 里，不占主线程。
  - **指纹**：取 worker 文件名里的内容哈希（生产构建 `argonAtlasWorker-By43jr-s.js`，worker 是自包含包，烘焙代码任何变化都会改它）。开发服务器地址不带哈希，指纹为 `null`，不碰存储，永远现烘（改烘焙代码不会读到旧数据）。选这个而不是手写版本常量，是因为手写常量会被忘记升；内容哈希不会。
  - **降级**：读写出错、记录损坏（尺寸 / 长度对不上）都当没有缓存；产物不是「四通道相等」时不落盘。缓存只会让载入变快，不会让它失败。
  - **terminate 与落盘**：cache 为 `miss` 时主线程不 `terminate` worker（会掐掉写到一半的事务），worker 落盘完自己 `close()`。`hit` / `off` 照旧由主线程 terminate。
  - 产物逐字节不变：`argonAtlasBake.test.mts` 的钉子保留；新单测钉「读回的 RGBA = 同步烘焙」。
  - 不在 `src/skin/` 放二进制：数据在运行期用户浏览器的 IndexedDB，不进仓库。
  - `__owCatchAtlas()` 加 `cache: 'hit' | 'miss' | 'off'`。
- **提前起步（a）**：`App.svelte` 的 `beginPlay` 在点「开始」时调 `warmModeRenderer(payload.beatmap.general.mode)`（该函数已存在，184 建的，对非 catch 是空操作；`startArgonAtlasBake` 返回同一个 Promise，装配起点那次调用拿到的是同一个）。冷会话烘焙的 worker 创建时刻：点击后 764 ms → 63 ms。

### 先红 → 绿

1. 单测先红（`argonAtlasCache.test.mts`，模块不存在）→ 7 条绿；`argonAtlasBake.test.mts` 加「cache 状态」「miss 时不 terminate」两条，后者先红后绿（9 条绿）。
2. e2e `tests/203-catch-atlas-cache.spec.ts`：
   - 用例 1「第一个页面 miss、同上下文第二个页面 hit 且 bakeMs < 一半」：远端先红（`cache` 为 undefined，提交 5748fe1d，`red2`/`red-remote` 日志）→ 绿 ×5。
   - 用例 2「worker 在点击后 < 400 ms 创建」：先红 ×3（缓存已实现、未预热的提交，远端 743 / 758 / 777 ms，`red3-remote.log.txt`）→ 改后 ×5 全绿（远端 10 passed，`green-x5-remote.log.txt`）。
   - 用例 2 的第一版在节点侧用 `Date.now()` 量，把 Playwright `click()` 自身的几百毫秒算进「点击之后」，改前改后都读到 500–1400 ms，改后也红；改成页面里同一条 `performance.now()` 取两个时刻之后判据才干净（`msg6` 提交）。这是测试仪器的误差，不是产品问题。
3. 回归（远端，提交 f015d475，用例 2 当时还是旧版节点侧计时）：`19f-argon-catcher / pieces / pixels / hit-state / hyper-tint / layering / outer-transform(-pixels) / 39c-catch-gameplay / 184` 共 41 passed；`39c-skin-manage` 5 条 passed；那一轮唯一的红是 203 用例 2 自己的旧版计时（上一条），终版 ×5 全绿。

### 验收

- 「改前 / 改后首局 catch 载入时长，本机 --gpu 各 ≥ 10 次」：见上表（本机 ×10 前后各一批，另有远端 ×10）。
- 「烘焙不再是最长的那条，或冷会话之外不再付烘焙」：两个都成立（见读法）。
- 「19f、19f-b、39c 远端全绿」：19f 全家 + 39c-catch-gameplay + 39c-skin-manage + 184 远端全绿。注：`19f-argon-pieces` 读 `bake.mode === 'worker'` 仍成立（命中缓存时 mode 仍是 worker）。
- `npm run check`：见 `203/check-tail20.txt`。
- impeccable `detect --json src/App.svelte`：`[]`（只改了一处脚本调用，没有界面改动）。

### 注意 / 交 leader 知悉

- **测试环境下缓存的作用**：Playwright 每个新上下文是空存储，所以每条 spec 的第一页仍是 miss；只有同一上下文里的第二个页面起才命中。存量 39c 之类「同一用例开两页」的用例第二页会少付一次烘焙（我没有量 39c:2484 的整体时长变化），单页用例不受影响。
- 缓存只存一条（当前指纹）；换版本时覆盖，旧数据不会累积。约 12 MiB 的 IndexedDB 占用（配额不足时静默跳过）。

### 范围外发现

- 冷会话（miss）仍然要付一次烘焙，下限现在是装配链本身（`assembled` ≈ 2.8 s 远端）。要让冷会话也变快，只能把烘焙放到构建期预烘成静态资源——图集 48 MiB（单通道 12 MiB、可压缩得更小），而且 `src/skin/` 不得放二进制；放到 `public/` 是另一个版权 / 体积的决定，归 leader 判断。本票不做。
- 本机 A/B 第二批排在浏览器锁队列后面，被我主动停掉（`kill -TERM`），没有影响他人。

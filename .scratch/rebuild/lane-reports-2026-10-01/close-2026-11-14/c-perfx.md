# c-perfx（152、155）实现报告

分支 `impl/c-perfx`，基于 12705094，交付前并入集成分支 f6ae2cf7（合并提交 09cd2a5b）。两张票都做了。

## 152：先试听再开始，开局不再读库、不再解整份归档

### 核对

- 票面说法成立。`SongSelect.svelte` 的 `loadPreviewArchive` 只在 `cachedArchive?.setId === setId` 时复用缓存，否则 `library.raw.get` + `loadOszEntries`，结果不进 `cachedArchive`；`start()` → `loadArchive()` 要再读一次库、再 `loadOsz` 整份。
- 官方依据：试听与开局是同一个 `WorkingBeatmap`（`BeatmapManager.GetWorkingBeatmap` 经 `WorkingBeatmapCache` 带缓存），开局不为音轨再读一次存储。
- `playTrackCache.ts`（105）的键是「归档对象 + 音频名」：改后同一集开局多次拿到的是同一个整份归档对象，49f 的「重开复用解码」不受影响（单测「整份之后……给同一份整份归档」锁住这一点）。

### 改动

- 新模块 `src/screens/songSelectArchiveCache.ts`（`SetArchiveCache`，最多一集）：
  - `entries(setId, wanted)` 给试听：只解还没解过的名字；已经解成整份时直接给整份。
  - `full(setId)` 给开局 / 看回放 / 成绩详情：试听解过的文件不再解，只补解其余的（新的 `exceptNames` 选择器，`oszWorkerProtocol.ts`），解成整份后放掉原始字节。
  - 同一集上的操作串行（试听的解压还在飞时点开始，开局等它解完再补解，同一批文件不解两遍）；换集合丢掉旧的一份；`forget(setId)` 用于删除与被重新导入替换。
- `osz.ts` 导出 `unzipOsz`、`archiveFromFiles`（`loadOsz` / `loadOszEntries` 改成调它们，行为不变）。
- `SongSelect.svelte`：`cachedArchive` 换成 `archiveCache`。导入替换时的作废从 `reacquireSelectionAfterImport` 挪到 `forgetReplacedBeatmaps`：原位置在「没有选中项」时提前 return，被替换的集合留在缓存里（旧缺陷，顺手改了）。
- 内存：试听过、还没开局的那一集，缓存里多留一份原始 .osz 字节（开局补解要用）；解成整份后放掉。改前缓存里留的是整份解压结果，量级相当。

### 先红

- 单测 `src/screens/songSelectArchiveCache.test.mts`（6 条）：模块不存在时红（`c-perfx/152-unit-red-1.txt`），改后 6/6。
- e2e `tests/152-preview-start-archive.spec.ts`：P =「试听 → 开始」开局期间读库次数为 0；D =「不试听直接开始」对照（≥ 1）。改前（临时分支 `tmp/c-perfx-152-red`（已删），cf380b9f = 12705094 + spec）远端 ×5：P 冷 / 暖 10/10 红（每次读库 1 次），D 10/10 绿（`c-perfx/152-remote-before-2.txt`）。

### 成对读数（远端 4090，各 ×5，冷 = 新浏览器第一次，暖 = 同一浏览器先走一遍轻集）

同一时段成对跑（改前 cf380b9f 17:41–17:49、改后 <pruned> 17:47–17:54，`c-perfx/152-readings-3.txt`；更早的一对见 `152-readings-2.txt`，结论相同）。中位数，ms：

| 档 | 点开始 → 过渡屏出现 改前 / 改后 | 点开始 → 装配完成 改前 / 改后 | 开局期间读库次数 | 试听首响（点行 → `play()` 兑现）改前 / 改后 |
| --- | --- | --- | --- | --- |
| P 冷（试听后开始） | 266 / **139** | 2497 / 2371 | 1 → **0** | 451 / 500（均值 500 / 502） |
| P 暖 | 247 / **106** | 1642 / 1512 | 1 → **0** | 482 / 483 |
| D 冷（不试听直接开始） | 350 / 353 | 2697 / 1927 | 1–2 / 1–2 | — |
| D 暖 | 314 / 300 | 1672 / 1364 | 1–2 / 1–2 | — |

- 票面要的「试听后开局回到与直接开局相当」：过渡屏出现的时刻，试听后开局现在比直接开局早约 200 ms（不读库、只补解缺的文件）；改前两者相当。
- 试听首响不变慢：冷档中位数 451 → 500，但两边均值 500 / 502，逐次读数区间重叠（改前 441–655、改后 479–523）；第二对 `152-readings-2.txt` 冷档 455 → 481、均值 479 → 475。判为噪声。
- 「装配完成」主要是游玩屏装配（650 ms 进场 + 挂载、解码音轨），不经过归档读取这一步。D 改后比改前快 300–700 ms，两对读数都是这样，原因没有查清：D 的路径（`full()` 一次解整份）与改前 `loadOsz` 做的事相同。P 改后的「装配完成 − 过渡屏出现」与改前持平（2231 / 2232 ms）。这一项不影响本票结论，记在这里备查。
- D 的读库次数 1–2：开局的那次读库，加上选中随开局落到 Tiny 时详情区自己的那次读（详情区 `library.raw.get` 是另一条路径，本票不动）。
### 回归

- 改后 c016715a 远端：152、124、38c、43s、49f、16d 共 52/52（`c-perfx/152-remote-reg-1.txt`）。147 的两条用例是 38c:337、43s:186，在 38c / 43s 里。

## 155：主菜单点 logo 之后的主线程长任务

### 结论

长任务是**站点图标的光栅化**，不是点击音，也不是换版式的样式重算。点击音让页面第一次出声，媒体会话随之变成活动；浏览器为媒体会话取来源图标，在渲染进程主线程上把 `public/favicon.svg` 整张光栅化。原图标是 Vite 模板的闪电，带 15 层 `feGaussianBlur` 光晕与一个蒙版，这一下要 87–107 ms，落在点击后 26–93 ms，正好压在点击后的第 2–4 帧上。改法：图标去掉滤镜与蒙版，光晕换成一条线性渐变。

### 取证（远端 trace，`c-perfx/155-trace-*`）

- 诊断 spec（`155-diag.spec.ts.txt`，只放在临时分支）录 trace，列出渲染主线程上 ≥ 40 ms 的任务与资源请求；点击（click）与不点击（noclick）各 ×3。
- 改前，点击的 3 次都有：`ResponseBodyLoader::DidFinishLoadingBody` 104–121 ms，其中 `SkCanvas::drawPicture` 87–107 ms、`SVGImage::DataChanged` 5–9 ms，请求的是 `/favicon.svg`（资源类型 Other）。不点击的 3 次都没有这个请求，也没有长任务（`155-trace-before-late/`；菜单一到 Initial 就点的时机 `155-trace-before-early/` 一样）。
- 调用链（`155-trace-before-late/click-0-excerpt.txt`）：点击 3.2 ms → 浏览器进程 31–33 ms 依次收到 `AudioContextManager`、`MediaPlayerHost`、`MediaSessionObserver`、`AudioFocusManager`、`MediaControllerImageObserver` → 渲染进程 41.5 ms 收到 `blink.mojom.ImageDownloader` → 41.6 ms 发出 favicon 请求 → 52 ms 起主线程任务 120 ms。
- 改后同一个点（`155-trace-after-late/click-0-excerpt.txt`）：`DidFinishLoadingBody` 11.4 ms，`drawPicture` 0.6 ms；≥ 40 ms 的任务只剩工具栏 200 ms 后出现（`App.svelte` 的 `applyToolbarStep`，官方 `ButtonSystem.cs` 的延时显示）那一次的 48–58 ms 和设置页空闲预挂载的 41–46 ms。
- 与 142 区分：这一段在渲染进程主线程上，trace 里是 Skia 的 CPU 光栅，不是 GPU 进程的着色器编译。

### 成对读数（远端 4090，×20，`c-perfx/155-readings-early.txt`、原始 JSON 在 `155-readings-raw/`）

量法照 05d：菜单进到 Initial、画面停稳就点（不另外等）。firstFrame = 点击 → 点击后第一帧读完几何；stall = 点击后 400 ms 内超出两帧的帧间隔之和。

| 档 | firstFrame p50 / p95 / max 改前 → 改后 | stall p50 / p95 改前 → 改后 | 点击后 200 ms 内最长的长动画帧 |
| --- | --- | --- | --- |
| 冷 | 55 / 173 / 177 → 51 / **78.5** / 109 | 0 / 100 → 0 / 33 | 改前 20 次全在 89–142 ms（多数无脚本归因），中位 114；改后中位 71，3 次 ≥ 100（见下） |
| 暖 | 33 / 40 / 41 → 33 / **41** / 42 | 50 / 83 → **0 / 17** | 改前 20 次全在 73–117；改后 18/20 次没有 |

- 改前冷档复现了 05d 的读数：5/20 次 firstFrame 148–177 ms（05d 远端 140–195）。改后冷档最大 109 ms。
- **验收「改后 p95 ≤ 60 ms」：暖档达到（41）；冷档没有达到（78.5）。** 冷档超过 60 的 4 次（`155-readings-raw/after/155-cold-{0,1,10,19}.json`），有 3 次点击之前的帧间隔中位数就有 50–83 ms（新浏览器在菜单出现约 0.9 s 时还在首次编译着色器），第一帧晚是因为帧本身慢；这 4 次点击后 200 ms 内都没有 ≥ 100 ms 的长帧。按票面补充线索的处理方式，这一段归 142 的裁定（首次编译的连带开销）。
- 改后冷档另有 3 次在点击后 55–131 ms 出现 103–168 ms 的长帧（cold-12、15、16），第一帧都不晚（40–52 ms）；没有录 trace，不知道是什么。暖档没有这种帧，按冷档专有处理，没有继续定位。
- 暖档的改前问题不在 firstFrame（光栅化在第一帧之后才开始），在 stall：改前每次都有 33–83 ms 的停顿，改后 18/20 次为 0–17。剩下的一次（warm-10，97 ms 无脚本长帧在点击后 124 ms）只出现一次，trace ×3 里没有复现，没有定位。
- 另一种时机（先等 2.5 s 再点，`155-readings-late.txt`）：不录 trace 时改前 ×20 也读不到停顿，录 trace 时同样有 favicon 光栅化。所以停顿只在 05d 那种「菜单一出现就点」的时机下稳定可见；改后这两种时机都没有这一段。

### 改动

- `public/favicon.svg`：去掉蒙版与 15 个 `feGaussianBlur`，光晕换成一条 `linearGradient`（紫 → 浅紫 → 蓝），路径不变。截图三轮（`155-favicon-round1..3.png`，16 / 32 / 96 px，浅色与深色标签栏底）：第 1 轮纯色，第 2 轮斜向渐变蓝只在尾尖，第 3 轮横向渐变，蓝落在右侧边缘，与原图标在标签页尺寸下观感接近。
- `src/faviconRaster.test.mts`：图标里不许出现滤镜、蒙版、模糊、`clip-path`，大小 ≤ 2 KB。先红：对旧图标 2/2 红（`155-unit-red.txt`），新图标 2/2 绿。
- `tests/155-logo-click-stall.spec.ts`：照 05d 的时机量，读数写进 annotation `155` 与 `OW_ARTIFACT_DIR`。单次判据只拦粗的退化：两档 firstFrame < 200，暖档 stall < 200。冷档的 firstFrame 受 GPU 首次编译影响，单次卡 60 会误报（改后 1/20 次是 108.7）。
- 没有改 `MainMenu.svelte`。票面列的候选：先等 2.5 s 再点时，点击处理整段 16–18 ms（含点击音、状态切换），微任务里换版式的样式重算 1–2 ms，不是原因。点击音本身仍然是触发条件（它让媒体会话变活动），该响的音照响。
- 留下的一处（没有改）：菜单一出现就点的冷浏览器里，点击处理本身改前 3 次 trace 有 2 次是 58 / 88 ms，其中一次里强制样式与布局 26 ms（推断是 `MainMenu.svelte` `handleActivateLogo` 里的 `buttonEls[1]?.focus()` 要布局，菜单刚挂上时 DOM 还脏着；trace 没有 JS 栈，未核实）；改后 3 次都 < 40 ms。样本小，冷档专有，没有继续定位。
## 门禁

- 并入集成分支两次（ce46698a → 合并 44fe29fa；f6ae2cf7 → 合并 09cd2a5b），没有冲突。09cd2a5b 上 `npm run check` 退出 0，9690/9690（`c-perfx/check-tail20.txt`）。
- 远端，合并 44fe29fa（`c-perfx/final-remote-1.txt`）：152、155、124、38c、43s、49f、16d、05d、117、140 十个文件 69 过 1 败。败的是 140 B（主菜单出现后 933 ms 处 128 ms 的长任务，用例不点 logo、不出声）；对照见下一条。
- 140 B 对照（`140-perf-round3.spec.ts:162` ×10，同一时段）：集成分支 ce46698a（不含本段）2/10 红，同一个签名（主菜单出现后约 950 ms 处 103–109 ms 的长任务，`c-perfx/140b-base-remote.txt`）；本段合并 44fe29fa 10/10 绿（`140b-head-remote.txt`）。判为存量偶发红，不是本段引起的。
- 远端 ×5（`c-perfx/final-x5-remote-1.txt`）：155 与 05d 共 20/20。
- 远端回归跑在 44fe29fa；第二次并入（09cd2a5b）只多带进 `PlayerLoader.svelte`、`blurFilter.ts` 等别段的改动，与本段文件不重叠，只重跑了 check。
- 本机没有跑 e2e：先红、改后、回归都在远端；改动不涉及只在本机出现的现象。本机浏览器锁只用于 favicon 截图三轮（`tools/local/shot.mjs`，`--no-build`）。
- impeccable `detect --json src/screens/SongSelect.svelte`：`[]`。155 没有改 `.svelte` / CSS（图标是 `public/` 下的 SVG）。
- 临时分支都已删：`tmp/c-perfx-152-red`（cf380b9f，152 改前 + spec）、`tmp/c-perfx-155-base`（7a02b141）、`tmp/c-perfx-155-base2`（5dcc4279，155 改前 + spec + 诊断）、`tmp/c-perfx-155-diag-after`（442f2f90）。远端结果在 `<gate-dir>/c-perfx-*`。

## 受影响的 spec 面

- 152：用到选歌页开局 / 看回放 / 成绩详情 / 点唱机试听的全部 spec（`SongSelect.svelte` 的 `loadArchive`、`loadPreviewArchive`）；本段跑了 152、124、38c、43s、49f、16d。全仓回归里与「导入替换后缓存作废」相关的是 35b / 35c 系列。
- 155：只改了 `public/favicon.svg`。任何读 favicon 请求或数长任务的 spec（05d、117、124、140）。

## 范围外发现

1. **站点图标仍是 Vite 模板的 logo**（`public/favicon.svg`，ec56b46d 时从模板带进来）。本票只把它变便宜，没有换成本站自己的图标；换不换、换成什么属于产品形态，交 leader / 所有者。
2. **点 logo 后 200 ms 工具栏第一次出现的那一帧 48–58 ms**（`App.svelte` `applyToolbarStep` 的延时 `run`，强制样式与布局约 36 ms；官方 `ButtonSystem.cs` 也是 200 ms 后 `toolbar.Show()`）。低于 longtask 的 50 ms 线，偶尔越过；在 155 改后 trace 里是点击后最长的主线程任务（`155-trace-after-early/`）。
3. **冷浏览器、菜单一出现就点时，点击处理本身 58–88 ms**（3 次 trace 有 2 次，强制布局 26 ms，推断与 `MainMenu.svelte` `handleActivateLogo` 的 `buttonEls[1]?.focus()` 有关，未核实）。
4. **152 的 D 档「装配完成」改后比改前快 300–700 ms**，两对读数一致，原因没查清（见 152 节）。不是退化，但说明「装配完成」这个读数里有本票之外的变量。

# c-settcold：230（设置抽屉冷启动第一次展开）

分支 `impl/c-settcold`，基于集成分支，末次并入 `ca8ce81e`。改了 `src/App.svelte`（空闲预热）、`src/settings/SettingsScreen.svelte`（`onIdleMounted` 回调与 `--beat-length` 预写）、`src/settings/drawerAnimator.ts`（三个预热函数）、`src/settings/drawerAnimator.test.mts`，新增 `tests/230-settings-drawer-cold-open.spec.ts`。

## 核对

票面说法成立：冷启动单跑第一次点「设置」，click 到下一个宏任务远端 134–164 ms，同页暖态 27–45 ms。抽屉外壳在点击前已由 124 预挂，慢的是首次样式与布局。

## 先红

`tests/230-settings-drawer-cold-open.spec.ts`：同一页面里冷启动第一次打开（冷）与之后两次打开（暖）各量 click 到下一个宏任务；冷 ≤ 两次暖读数较大者 × 1.5 + 40 ms。

- 改前（基线 `2c3149ab` + 最终判据，远端 ×5）：5/5 红，冷 144–158 ms（`remote-final-red-summary.txt`）。
- 改后（`a6669a70`，远端 ×5）：5 passed，冷 39.6–101.3 ms（`remote-final-green2-summary.txt`、`remote-readings.txt`）。

判据余量的依据：预热之后点击任务里的样式、布局、聚焦已与暖态同量级，剩下的差在首次绘制与光栅 / GPU 任务（trace：冷 RasterTask 19+10 ms、GPUTask 52 ms，暖态 3–8 ms），那是首次渲染成本（`tools/local/README.md`「量长帧先分冷暖」），不归抽屉布局。所以余量取 40 ms，没有要求冷等于暖。暖基线取较大者，因为暖态单次读数在 15–60 ms 间抖，取最小值曾被一次 15.1 ms 拉低而误红一次。

## 改法：一个原因拆成五笔账

远端 trace 逐项拆开冷启动点击任务里多出来的成本，每笔都挪到空闲期：

1. 抽屉收着时是 `content-visibility: hidden`，约 1100 个元素从没布过局。外壳与每个分区在空闲回调挂上后，`prewarmDrawerLayout` 打 `data-leaving`、读一次布局、摘掉（同步段内，抽屉在视口外且透明，不可见）。
2. 同步解锁再锁回没有把布局结果留在树上（预解锁读 17 ms，冷点击里仍有 1600 对象的整树 Layout）。分区挂齐后改用 `prewarmDrawerFrame`：`data-leaving` 撑过两层 rAF（一整个渲染帧）再摘；展开 / 滑出已开始（`data-shown` 已写）则不摘。改后预解锁读 0.6 ms，冷点击里不再有整树 Layout。
3. Poppins 是 `font-display: block` 的网络字体，预热时才开始加载，加载完又弄脏布局：字体还在 loading 时，等 `document.fonts.ready` 再在空闲回调里预热一遍。
4. `CSS.registerProperty`（节拍逐帧属性）原先在第一次 `attachBeatSync` 时才登记，会让整份文档样式失效，落在第一次点击里（约 1300 元素、18 ms）：App 初始化时 `registerBeatFrameProperties()`。
5. `--beat-length` 是继承属性，展开后第一帧首次写它又让抽屉整树重算（约 15 ms）：预热时先写成此刻值（`settleBeatLength`），`attachBeatSync` 比对到相同行内值就不写。
6. 另有两笔小的：`settingsPopIn` / `overlayPopOut` 两个界面音效样本首次点击才合成（约 8 ms），预合成；搜索框首次 `focus()` 冷 18.3 ms、暖 2.2 ms，页面无焦点时预聚焦再失焦（`prewarmDrawerFocus`，冷降到 3.4 ms）。

按 API 计时的探针（冷暖同页）见 `probe21-per-api-timing.ts.txt`，冷暖 trace 探针见 `probe14-cold-warm-trace.ts.txt`。探针 spec 只在临时分支里。

不改 206 / 124 的既有判据与抽屉动画时序：预热函数不碰 `data-shown`，展开 / 滑出已开始时一律不动。

## 回归（远端）

- `bc34a8af`：存量 spec 第二组（`140`、`131`、`32c`、`118`）37 passed（5.3 m，`remote-final-regB-summary.txt`）。
- 第一组（`05f` 整份、`206`、`124`、`123`、`177`、`190`、`140`、`131`、`32c` 共 9 份）：`bc34a8af` 上 83 passed（14.1 m，`remote-final-regA-summary.txt`）。
- 两组回归跑在 `bc34a8af`，之后只改了 `tests/230-settings-drawer-cold-open.spec.ts` 的暖基线（`a6669a70`），产品代码无差别。

## 门禁

- `npm run check` 退出 0（`c-settcold/check-tail.txt` 末 20 行；单测 `drawerAnimator.test.mts` 新增两条预热用例）。
- impeccable detect（`impeccable-App.svelte.json`、`impeccable-SettingsScreen.svelte.json`）：App.svelte 零发现；SettingsScreen.svelte 两条 `bounce-easing`（`:2022`、`:2403`），都在样式块里的既有行（我的改动只在脚本里，行 117–120 与 892 之后），是官方 `OutElasticHalf` / `OutElasticQuarter` 的曲线，照官方保留。
- 没有改模板与样式，用户看得见的变化只有「首次打开抽屉的第一帧不再被主线程占住」，没有版面变化，故未做截图三轮。

## 未解决 / 只有远端读数

- 冷启动仍比暖态多 10–60 ms：剩下的是首次绘制与光栅 / GPU 任务，不是抽屉布局。要再压需要走 142 一类的渲染路径，范围外。
- 全部读数来自远端 Linux + RTX 4090 D；本机没有跑（浏览器锁排队）。

## 范围外发现

1. `src/audio/ui/uiSamples.ts` 的 `uiSampleSamples` 是首次使用才合成的惰性缓存，任何界面音效第一次播放都在调用任务里付合成成本（`settingsPopIn` 约 8 ms）。这里只预合成了抽屉的两个；其他首次点击路径（主菜单、选歌页）同理，建议统一在启动空闲期预合成。
2. 搜索框一类文本输入第一次 `focus()` 冷 18 ms：同类首次聚焦成本可能出现在别的输入框（选歌页搜索框）。

# c-sslayout（261）实现报告：F-04 已修；D-N2 核对不成立，跳过

分支 `impl/c-sslayout`。本票的提交：

| 提交 | 内容 |
|---|---|
| `6f2cdf43` | 先红：`tests/254-cold-first-costs.spec.ts` 的 F-04 由 `test.fixme` 转成正式用例 |
| `984c131b` | 修 F-04 |
| `367ac9c8` | 并入集成分支 `<pruned>` |
| `<pruned>` | `tests/43m-c-global-selection.spec.ts` E14：推帧直到全局落定，不写死 5 帧（回归里露出来的用例脆弱点，见「回归」） |
| `06378c6b` | 再次并入集成分支 `2b1869a2` |

诊断 spec 只在工作树里跑过，不入库；副本见 `c-sslayout/tools/261-diag.spec.ts.txt`。E14 的诊断 spec 提交在临时分支 `tmp/c-sslayout-e14`（`3f8938d5`、`1231f174`）与 `tmp/c-sslayout-e14base`（`f14c88a5`）上跑远端，交付时删掉分支；副本见 `c-sslayout/tools/261-e14diag.spec.ts.txt`。

## 结论

| 项 | 处置 | 先红 / 判据 |
|---|---|---|
| F-04 | **已修**。库读完的那次回调里不再同步读样式 / 排版，读写挪到排版之后或下一帧 rAF。 | `254-cold-first-costs.spec.ts` 的 F-04：改前远端 ×3 红（23 / 25 / 29 ms），改后 ×3 绿（0 / 0 / 0 ms） |
| D-N2 | **核对不成立，跳过**。起播窗口里的长排版跟挂起的选歌页无关：把选歌页 `display: none` 后长帧照样出现。「约 1600 个脏对象的整页重排」是 Playwright 的 trace 快照，不是产品代码。 | 没写用例（理由见下） |

## F-04

### 核对：链条以当前代码为准

c-cold 列的是 254 合并时的链。按当前代码重新录了一遍本机 trace（`readings/F04-local.txt` 上半段，`ec63bd0c`，非压缩构建，栈对到产物）。库读完的 IDB 回调里，依次读布局的有这几处：

| 环 | 位置 | 改前读数（本机） |
|---|---|---|
| 1 | `src/shell/Marquee.svelte` `onMount` 里的 `measure()`。标题楔形的跑马灯在全局选中落定时首挂。c-cold 的链里没有这一环，是它现在排在最前 | 强制 UpdateLayoutTree 18.4 + Layout 19.4 ms（345 个脏对象） |
| 2 | `PanelLayers.svelte` 键盘选中层首挂：`getComputedStyle(host, '::after')` 加 `animate({ pseudoElement })` | 0.5 ms（上一环已经排过） |
| 3 | `SongSelect.svelte` 列表滚动口的 `bind:clientHeight` / `bind:clientWidth`（Svelte `bind_element_size` 建立时同步读一次） | 0.6 ms |
| 4 | `writeListScrollTop`：立即居中写 `scrollTop` 再读回 | 0.5 ms |
| 5 | 入场聚焦搜索框 `focusSearchResting` | 0.4 ms |
| 6 | 页签高亮条测量 | 1.6 ms |

后面几环之所以便宜，是因为第 1 环已经把整页排过一遍。拿掉任何一环，代价就落到下一环上（254 的实验也是这样）。所以六环一起改。

### 改法

照官方：轮播的滚到选中项在每帧更新里做（`osu.Game/Graphics/Carousel/Carousel.cs:954-973` 的 `Update`、`:1010-1020` 的 `UpdateAfterChildren`），不在数据到达的回调里做。

- **Marquee**：挂载时不同步量。尺寸观察器开始观察后，必在这一帧排版之后、绘制之前回调一次，第一帧画的就是量过的样子。`contentKey` 的 effect 跳过挂载那一次；之后内容变化仍同步量，行为不变。
- **PanelLayers**：只改新挂载、且是键盘选中项的面板。
  - 淡入从样式基础值 0 起，不读计算样式。官方 `keyboardSelectionLayer` 是 `Alpha = 0`（`osu.Game/Screens/Select/Panel.cs:152-158`），`:225-231` 从此值 `FadeIn`；本仓样式里 `::after` 的基础值也是 0。
  - 动画在下一帧 rAF 里起，起点回填为挂载时刻，时序与原先相同。
  - 非首挂的切换仍从计算样式起。
- **SongSelect**：
  - 滚动口的 `clientHeight` / `clientWidth` 只从尺寸观察器取（`observeListClientSize`，观察内容盒，竖向滚动条出现时也会回调）。列表挂上前高度先取窗口高：滚动口从选歌页顶伸到屏幕底，与窗口同高。
  - 立即居中（挂载、筛选完成）时，先把滚动状态设成目标，可见范围由它推出，DOM 在同一次更新里就按目标位置挂面板；`scrollTop` 放到 rAF 里写。这时 DOM 已是终态，这一帧只排一次版，读回是干净的。
  - 在 rAF 写之前，几处会碰滚动位置：动画居中的起点、滚轮转发、`offsetScrollPosition`、翻页的页大小。它们都改从待写的目标起算（`listScrollTopNow`）。同步写入、滚轮会作废待写的那一次。这期间的滚动事件是旧位置上的夹取，不拿来覆盖状态。
  - 入场聚焦、页签高亮条测量从微任务挪到 rAF。

rAF 在同一帧的绘制之前跑，所以画面上第一帧与原先相同。这次改动玩家看不出差别，没走截图三轮。会碰到这些行为的存量 spec 都在回归清单里（43d 高亮条、43g 居中、43l 聚焦、43n 键盘层动效、148 / 05b 跑马灯）。

### 读数

- **远端**（RTX 4090 D，`readings/remote-red-green.txt`），库读完回调的强制样式与布局：
  - 改前 `6f2cdf43`：×3 分别 29 / 23 / 25 ms，该脚本 42 / 33 / 37 ms；
  - 改后 `984c131b`：×3 都是 0 ms，该脚本 7–14 ms。
- **本机**（`readings/F04-local.txt` 下半段，`--trace off`）：
  - IDB 回调 0 ms 强制；
  - 整页排版落在下一帧本来就有的那次排版里，或落在 rAF 里（5–8 ms，这时 DOM 已是终态）。
- 同一帧之后还剩两类排版，都与本票无关：
  - 尺寸观察器回调带来的小排版；
  - 1624 个脏对象的整页排版，失效原因是 `Fonts changed`，即网页字体加载完成。

## D-N2（核对不成立，跳过）

票面说法是：过渡屏撤下与 HUD 挂载在同一帧，把挂起、隐藏的选歌页一起重排，约 1600 个脏对象。按当前代码核对，读数在 `readings/DN2-local.txt`。本机 `--gpu`，解锁 vsync，demo osu 谱面 Ctrl+Enter，真实过渡屏时钟。比较了三个变体：原样；把挂起后的选歌页设成 `display: none`；设成 `content-visibility: hidden`。

1. **约 1600 个脏对象的那次整页排版是 Playwright 的 trace 快照**。
   - 栈是 `visitNode < visitChild < …`，没有 URL，是 Playwright 注入的快照脚本。c-cold 的读数里也出现过 `captureSnapshot`。
   - 配置是 `trace: 'retain-on-failure'`，测试期间 tracing 一直开着，`page.evaluate` / `expect` 这类动作前后都要拍 DOM 快照。
   - 加 `--trace off` 之后，这次排版消失。
   - 选歌页 `display: none` 时它照样是 1624 个脏对象，所以不是选歌页。
2. **`--trace off` 后起播窗口里仍有 95–199 ms 的长帧**，主体是 rAF 回调里的强制样式与布局（56–123 ms）。这一点在三个变体里都一样，所以长帧不来自选歌页。
   - 逼排版的是游玩帧循环 `src/screens/Gameplay.svelte:3127`：`stageEl?.getBoundingClientRect()` 每帧无条件调用，可它只在 `playState === 'resumeGate'` 时有用。起播那几百毫秒里过渡屏退场、工具栏滑出，每帧都有脏排版，这一读就每帧逼一次（30–72 ms）。
   - 另一处是 `src/settings/keyCounterFade.ts:42`：首挂时 `getAnimations()` + `getComputedStyle`，强制排版 20–44 ms。
3. 这两处都在游玩外壳 / HUD 里，不在本段范围内。247（c-loader）正在改 HUD 的挂载时机。给挂起的选歌页加 `contain: layout`，对它们没有作用。另外，`main.is-dormant` 本来就是 `contain: strict`（204）。

所以没有补 D-N2 的先红用例：要用「起播窗口内最长布局」做判据，本段范围内没有能把它改绿的改动。建议改成两张票，见「范围外的发现」第 1、2 条。

## 回归与门禁

- **`npm run check`**：
  - `984c131b`：退出 0；
  - 并入集成分支后的 `367ac9c8`：退出 0，9902/9902 + 9/9；
  - 再次并入后的 `06378c6b`：退出 0，9907/9907 + 9/9，末尾 20 行见 `c-sslayout/check-tail.txt`。
- **本机**（`367ac9c8`）：`node tools/local/e2e.mjs c-sslayout 42681 --gpu tests/254-cold-first-costs.spec.ts --repeat-each=2` → 4 passed（`readings/local-254-e2e.txt`）。
- **远端 254 ×3**：`984c131b` 上 6 passed；并入后的 `367ac9c8` 上（`c-sslayout-final-254`）也是 6 passed。
- **远端回归** `c-sslayout-reg-1`（`984c131b`，清单 `tools/reg-1.txt`，40 份）：
  - 结果：466 passed、2 failed、1 skipped。跳过的是 204:179，原本就带条件跳过。
  - 汇总与重跑在 `readings/remote-regression.txt`。两条红的处置如下。
  - **`43j-songselect-mods-panel:1364` OPTIONS-DANGER**：既有的不稳定用例，不是本票引起的。
    - 现象：`:1390` 的 `selectDifficulty` → `globalSettled` 等 15 s 超时。
    - 依据：同一条在基线 `ec63bd0c`（没有本票改动）×4 里红 1 次，错在同一行；头 ×4 全绿。
  - **`43m-c-global-selection:733` E14a**：用例本身脆弱，本票改变了真实帧的快慢，把它露了出来。已改用例（`<pruned>`），判据不变。
    - 现象：头 ×5 红 1 次，基线 ×5 全绿。失败时推完 5 帧注入帧，楔形仍是 Ash-E。
    - 原因：防抖每帧按 `1000 / fps` 封顶（`songSelectGlobalSelection.ts:82`，官方 `SongSelect.cs:444-445`）。帧率计只在防抖循环跑着时喂帧，累计满 250 ms 才算一次帧率（`:112-131`）。E14 装注入帧源之前走过几轮真实 rAF 的防抖；累计满了，帧率就是真实的 60，一帧注入的 31.25 ms 只算 16.7 ms，5 帧合计 83 ms，到不了 150 ms；没满，帧率是 0，不封顶，5 帧 156 ms 正好到点。所以红不红取决于前面那几轮真实帧有多快。本票把首进选歌页的强制排版挪走，真实帧变快，就更容易累计满。
    - 证实：诊断变体在装帧源之前多走两轮真实防抖，把帧率计先暖起来，再推 5 帧。头 3/3、基线 3/3 都停在待决、楔形仍是 Ash-E，推到 10 帧就落定。所以基线上同样会红，只是前面几轮真实防抖累计不满 250 ms 时碰不到。
    - 改法：逐帧推，直到不再待决（至多 40 帧）。本条要的是「读取期间全局落定到别的难度」，与推了几帧无关。
    - 改后读数（`<pruned>`）：E14a / E14b ×5 全部 10 passed；43m-c 整份加 254 共 26 passed。
- **交付前末次远端**（`c-sslayout-final-2`，`<pruned>` = 再次并入 + 报告）：254、43m-c、43g、43n 面板动效、148，60 passed。
- **impeccable**：`detect --json` 对 `PanelLayers.svelte`、`Marquee.svelte`、`SongSelect.svelte` 都是 `[]`（`c-sslayout/impeccable-*.json`）。

## 影响到的 spec 面

- `src/shell/Marquee.svelte`：跑马灯挂载时不同步量宽。用到它的有选歌页楔形标题 / 艺术家、点唱机浮层标题 / 艺术家 / 播放列表行；spec 有 148、05b-marquee、252。
- `src/screens/PanelLayers.svelte`：新挂载的键盘选中项，淡入在 rAF 里起。spec 有 43n、43m、252。
- `src/screens/SongSelect.svelte`：
  - 滚动口尺寸改走尺寸观察器；
  - 立即居中的 DOM 写入挪到 rAF（滚动状态先到位）；
  - 入场聚焦、页签高亮条测量挪到 rAF。
  - spec 有 43c / 43d / 43g / 43l / 43m / 43o、120、129、244、251。
  - 在立即居中之后、下一帧之前，同步读 `listEl.scrollTop` 的用例会读到旧值。回归里没有这样的用例。

## 范围外的发现

1. **`src/screens/Gameplay.svelte:3127` 每帧无条件 `getBoundingClientRect()`**。
   - 起播窗口里它每帧逼一次整页排版（本机 30–72 ms，`readings/DN2-local.txt`），这才是 D-N2 长帧的主体。
   - 改法：只在 `playState === 'resumeGate'` 且有指针时读；或者用尺寸观察器缓存舞台矩形。
   - 官方：只在恢复门弹出时取一次光标位置（`osu.Game.Rulesets.Osu/UI/OsuResumeOverlay.cs:68-83` 的 `PopIn`），平时不量。
2. **`src/settings/keyCounterFade.ts:42` 首挂时 `getAnimations()` + `getComputedStyle`**。
   - 起播时强制排版 20–44 ms。
   - 改法：首挂时直接用 `next === 1 ? 0 : 1` 当起点，不读计算样式；c-cold 对 `PanelLayers` 用的是同一个办法。
   - 官方：`osu.Game/Screens/Play/HUD/KeyCounterDisplay.cs:70-80` 的 `Content.FadeTo` 从 drawable 自己记着的当前 Alpha 起，不需要读。
3. **perf 类读数要关掉 Playwright tracing**。
   - 配置缺省 `trace: 'retain-on-failure'`，测试期间每个动作（`page.evaluate`、`expect` 轮询）前后都拍 DOM 快照，会强制一次整页排版（本机 56–69 ms）。
   - 复查 D 的 D-N2「约 1600 个脏对象」就是它。其他用 `expect.poll` 或 `evaluate` 卡起播时刻的帧间隔读数，也可能混进这一帧。
   - 建议：量长帧的 spec 跑 `--trace off`，或在用例里 `test.use({ trace: 'off' })`，并在 `tools/local/README.md`「量长帧先分冷暖」里补一句。
4. **从主菜单进选歌页，点击那一下的强制排版**。
   - 选歌页挂载时 `claimSharedLogo` 的 `geometry()` 同步量页脚 logo facade：`SongSelect.svelte` 认领共享 logo 的 effect，即 `logoHeld` 那一段。
   - 在点击回调里逼整页排版，本机 28–49 ms，每次从主菜单进来都有，不只新文档。
   - 不在 F-04 的链里（那一条只看库读完的回调）。改它会动共享 logo 交接的时序（05e / 117 的判据），本段没碰。
   - 与新开的 268（开始游玩那一帧的 `claimSharedLogo` 强制布局）是同一个函数的另一处调用时机，建议并进 268 一起做。第 1 条（每帧 `getBoundingClientRect`）不在 268 的范围里。
5. **选歌页防抖的帧率计只在防抖循环跑着时喂帧**（`src/screens/songSelectGlobalSelection.ts:317-326`，`createFpsMeter` `:112-131`）。
   - 后果：帧率是若干轮之前、跨轮累计出来的值。官方 `FramedClock` 每帧都更新（osu-framework `Timing/FramedClock.cs:57,73-84`），帧率始终反映最近 250 ms。
   - 真实使用里影响很小：帧率很少突变，封顶只挡长卡顿。但它让依赖「推几帧注入帧」的用例对前面真实帧的快慢敏感，上面 E14 就是这样。
   - 低优先级，要不要照官方改由 leader 定。

## 临时物

- 临时分支 `tmp/c-sslayout-e14`、`tmp/c-sslayout-e14base`：交付时删掉。
- 临时目录 `.tmp/c-sslayout-*`：交付时删掉。远端产物在 `<repo>/<gate-dir>/c-sslayout-*`。
- 诊断时临时给 `vite.config.ts` 加过一行 `OW_NOMINIFY` 开关（不压缩，栈好对到源码），没有提交，已撤。

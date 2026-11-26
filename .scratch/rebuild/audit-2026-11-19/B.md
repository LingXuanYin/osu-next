# 模块 B（选歌页）复查：2c308a56

复查对象：集成分支 `rebuild/lanes-2026-10-01` 的 `2c308a56`。原发现见 `.scratch/rebuild/audit-2026-11-16/findings.md` 的 B 节。官方引用都指 `../ppy-osu-ref/osu` @ `pinned-b11b274d`。

**结论**
- 原 12 条：10 条已修，2 条部分修好（B-04、B-05），没有未修的，也没有裁定保留的。
- 新发现 6 条：中 3 条，低 3 条，没有高。
  - 3 条中级里有两条和「挂起 / 恢复」有关。129 号票让选歌页改成留在屏幕栈里，原来「卸载就不用做」的前提不再成立。
    - 挂起时非选中面板不向右让开（N1）。
    - 从过渡屏返回时，选歌页要等过渡屏退场走完才淡入（N2）。
  - 第三条：单独成行的难度面板仍是调试式的一串文字，里面露出了 .osz 文件名（N3）。
- 流畅度：同一份采样脚本在远端 60 Hz 下，除开始游玩和首次进页两处外，各交互的 p95 都不比 11-16 差。打开 Mods 浮层的最长帧从 267 降到 80 ms，搜索打字的最长帧从 186 降到 53 ms。
  - 两处例外都已有票：开始游玩后过渡屏里的长帧归 247；进页时的冷浏览器着色器编译是 142 号票接受的代价。

## 1. 复核表

证据目录：`<repo>/.tmp/recheck-2026-11-19/B/`。
- `remote1/`：远端 `recheck-B-1`，即 11-16 的 motion / logic / perf 三份 spec 原样重跑，外加 M13–M16。
- `remote2/`：远端 `recheck-B-2`，跑的是 `tests/120-songselect-ux.spec.ts`（24 条全过）和 raf。
- `local/`：本机 `--gpu`。static 三档视口加 static2，DPR 2；real-1280 用真实谱面，只在本机跑；motion / logic 本机重跑一遍。

| 编号 | 标题 | 状态 | 证据 | 说明 |
|---|---|---|---|---|
| B-01 | 集合面板遮罩斜切方向反了 | 已修 | `local/static-1280/11-set-collapsed.png`（对照旧图 `audit-2026-11-16/B/static-1280/11-set-collapsed.png`）；`remote2/120/B01-shade.json` | 遮罩矩阵 c = −0.800，左下角亮三角消失。三档视口和带背景图的面板都看过，`local/real-1280/02-set-with-bg.png` |
| B-02 | 难度行硬切出现 / 消失 | 已修 | `remote1/motion/M3-click-other-set.json`、`M2-click-set.json`；`remote2/120/B02-fadein-fit.json`、`B02-fadeout-fit.json` | 新行 opacity 0 → 1，400 ms OutQuint，误差 0.002。旧行淡出加右移，误差 0.005。起播延迟约 50 ms |
| B-03 | 进页三块硬切出现 | 已修 | `remote1/motion/M1-enter.json`；`remote2/120/B03-fit.json` | 左侧楔形 −119 → 10.7 px，筛选栏 +133 → 0，页脚 +75 单位 → 0。误差 0.015，起播约 34 ms。进页途中有一帧 228 ms，是冷浏览器首编着色器，142 号票已接受 |
| B-04 | 开始后选歌页一帧消失，卡 213 ms | **部分** | `remote1/perf/P8-start.json`、`remote1/motion/M13-start.json`、`local/motion/M13-start.json` | 退场已改成 300 ms OutQuint 淡出，误差 0.003（`B04-fit.json`），楔形和页脚的收起也照官方。剩下的差距：按 Enter 之后画面 105–130 ms 内没有任何变化，淡出要到 100–170 ms 才起步。官方在按下的同一帧推入 PlayerLoader（`SoloSongSelect.cs:127`），当帧开始淡出（`SongSelect.cs:691-697`）。原因是 `start()` 先 await `loadArchive` 和 `handle.load()` 才切屏（`SongSelect.svelte:4804,4815`），中间有一个 65–87 ms 的长帧（LoAF，脚本是 `IDBTransaction.oncomplete`，47–70 ms）。之后过渡屏里 158–243 ms 的长帧归 247 |
| B-05 | 页签切换内容瞬间替换 | **部分** | `remote1/motion/M9-to-ranking.json`、`M9-to-details.json`；`remote2/120/B05-fit.json` | 详情 → 排行榜已照官方：详情 300 ms OutQuint 淡出并左移 88.8 px（100 单位），排行榜同时淡入，误差 0.007。缺的是排行榜 → 详情：详情只淡入，x 一直停在 10.66。官方 `BeatmapMetadataWedge.cs:261-266` 的 PopIn 是 `FadeIn` 加 `MoveToX(0, 300, OutQuint)`，从上次 PopOut 留下的 −100 滑回来。`SongSelect.svelte:5303` 的 `in:fade` 少了这段位移 |
| B-06 | 标题楔形缺星级胶囊、子楔形、统计图标 | 已修 | `local/static-1280/01-title-wedge.png`（三档视口都看过）；`remote2/120/B06-title-wedge-*.png` | 星级胶囊按星级取底色，难度子楔形带底和内底条，长度和 BPM 是图标加数值。胶囊在 ≥9 星时字色不对，见新发现 N4 |
| B-07 | 轮播框描边裁剪、无出血、无渐变 | 已修 | `local/static2-1280/50-bleed-full.png`、`51-bleed-top.png`、`52-bleed-bottom.png`；`local/static-*/geometry.json`；`remote2/120/B07-*.png` | 描边 0，圆角 0；面板滑到筛选栏楔形底和页脚下面；右侧有黑 0 → 0.5 的渐变 |
| B-08 | 搜索无 250 ms 防抖 | 已修 | `remote1/perf/P4-type.json`；`remote2/120/B08-debounce.json` | 150 集的库，按 70 ms 间隔敲 9 个字：列表只换 1 次，在最后一键之后。帧 p95 59.5 → 25.9 ms，最长 185.9 → 53.1 ms |
| B-09 | 无结果只有一行小字 | 已修 | `local/static-1280/45-no-results-full.png`、`46-no-results.png`（1024、1920 同名）；`local/static2-1280/state.json`；`remote1/motion/M15-*.json` | 占位在轮播区居中：幽灵图标 50 单位（44.4 px）、标题 28.4 px、说明句，「清除」可以点。600 ms OutQuint 淡入，0.9 → 1 缩放，图标 4 s 一个周期上下浮。回弹的时机有偏差，见 N6 |
| B-10 | 多一层 120 ms 线性悬停提亮 | 已修 | `remote1/motion/M12-hover-in.json`、`M12-hover-out.json`；`remote2/120/B10-hover.json` | `.panel-bg-hover` 已删，只剩 `.pl-hover`：进 100 ms OutQuint，出 1000 ms OutQuint。离开 440 ms 时 opacity 0.055，和闭式值一致 |
| B-11 | Mods 按钮文字带计数 | 已修 | `local/static-1280/state-after-mods.json`（`" Mods "`）；`local/real-1280/82-after-close-with-mods.png` | 选了 DT DA 后按钮仍是「Mods」，计数只在上方的概要条里 |
| B-12 | 右键菜单一滚就关 | 已修 | `remote1/logic/L6-context-menu.json`（`c_wheel`）；`remote2/120/B12-menu.json` | 滚一格后菜单还在，跟着面板移了 −120 px |

## 2. 新发现

### N1（中 · animation-timing · 已证实）选歌页挂起和恢复时，非选中面板不向右让开，也不从右边回来

- **位置**：轮播面板的横向偏移，`src/screens/songSelectLayout.ts:30-31`。注释写着「本仓开局时选歌页直接卸载……没有挂起态 ⇒ 恒为 0，不实现」。129 号票起选歌页挂起后不再卸载，这个前提已经失效。
- **官方**：`Screens/Select/BeatmapCarousel.cs:753-770`。`VisuallyFocusSelected` 为真时，`selectionFocusOffset` 以半衰期 100 ms 向 300 单位逼近（`DampContinuously`），非选中面板 X 加上这个值，选中面板不加。`SongSelect.cs:693` 在 `OnSuspending` 设为 true，`:717` 在 `onArrivingAtScreen` 设为 false。
  - 效果：按开始后，300 ms 淡出里其余面板向右滑走约 262 单位，只留选中项；回来时它们从右边滑回。
- **实测**：远端 M13，按 Enter 后 0–520 ms 逐帧读面板 x，前 6 个面板一直是 708 / 720 / 788 / 790 / 806 / 816 px，没有位移。只有根节点在淡出。
- **复现**：1280×720，选中一个难度，按 Enter，逐帧读 `[data-panel-kind]` 的 rect.x；之后从过渡屏点返回，再读一遍。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/remote1/motion/M13-start.json`；`<repo>/.tmp/recheck-2026-11-19/B/remote1/motion/M14-back-from-loader.json`

### N2（中 · animation-timing · 已证实）从过渡屏点返回，选歌页要等过渡屏退场走完才露面淡入，官方两者同时

- **位置**：`src/App.svelte:1433-1439`。`handleLoaderExited('back')` 要等 PlayerLoader 的 `onExited` 落下才调 `handleBackToSelect`；`onExited` 在 `CONTENT_OUT_MS` = 300 走完之后才发（`PlayerLoader.svelte:139-142,324`）。之后选歌页还要分两帧醒来（177）才开始淡入。
- **官方**：返回时 `PlayerLoader.OnExiting`（`Screens/Play/PlayerLoader.cs:429-438`）执行 `ContentOut()`，屏幕延后 `CONTENT_OUT_DURATION`（`:55`，300 ms）才过期。栈在同一帧对选歌页调 `OnResuming`（`SongSelect.cs:671-689`），`FadeIn(300, OutQuint)` 立即开始，两者交叉。
  - 本仓 `SongSelect.svelte:3529` 登记过的偏差只覆盖结算页那条路径（晚 100 ms 加两帧）。
- **实测**：
  - 本机：点击在 62 ms 内完成；过渡屏 370 ms 卸载；选歌页 393 ms 变成 visible，约 460 ms 起淡入，615 ms 到 0.97。
  - 远端：过渡屏 477 ms 卸载，选歌页 493 ms 可见，约 540 ms 起淡入，743 ms 到 1。
  - 用户看到的是先淡到只剩背景，约 300 ms 后选歌页再淡入，而不是交叉淡化。
- **复现**：1280×720，选中难度按 Enter，在过渡屏上点「返回」；逐帧读 `[data-testid=song-select]` 的累乘 opacity / visibility 和 `[data-testid=player-loader]` 是否还在。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/local/motion/M14-back-from-loader.json`；`<repo>/.tmp/recheck-2026-11-19/B/remote1/motion/M14-back-from-loader.json`

### N3（中 · layout · 已证实）单独成行的难度面板（按难度排序 / 分组时）是一串调试式文字，含 .osz 文件名，没有官方的三行结构

- **位置**：`src/screens/SongSelect.svelte:5745-5751`。首行是「艺术家 — 标题」；次行是 `{row.set.filename} · {variant}{version} · {creator} · {mode} ·`，再接星级胶囊。
- **官方**：`Screens/Select/PanelBeatmapStandalone.cs:126-176,229-239`。
  - 第 1 行：标题（`TitleUnicode` / `Title`）。
  - 第 2 行：艺术家。
  - 第 3 行：星级胶囊，接 `[键数]` 和难度名，再接「mapped by 作者」（`BeatmapsetsStrings.ShowDetailsMappedBy`）。
  - 面板上不显示文件名，也不显示模式文字。
- **实测**：真实谱面按星级排序，1280 宽。次行是「2425501 UNDEAD CORPORA…」和「2478873 Imperial Circus De…」，都是 .osz 文件名被截断。难度名和谱师被挤到截断之外，看不到。
- **说明**：43o 票面 Q3 写的是「单独难度面板的内容不动」，那是范围划分，不是写了理由的不修裁定。原审计因为没跑真实谱面，把这一项列在「没查到」里。
- **复现**：导入任意几份谱面，排序选「按星级」，看轮播里的面板。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/30-standalone.png`；`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/31-standalone-active.png`

### N4（低 · ui-detail · 已证实）标题楔形的星级胶囊在 ≥9 星时字是白色，同一难度在轮播里的胶囊是金色

- **位置**：`src/screens/SongSelect.svelte:5214`。`--ss-diff-text` 只取 `starTextBand` 的黑 / 白两档，没有用 `starTextCss`（≥9 星的文字谱）。轮播行的胶囊在 `:5660` 用了。过渡屏的胶囊（`PlayerLoader.svelte:229`）也是同样写法。
- **官方**：两处都是同一个 `StarRatingDisplay`（`Beatmaps/Drawables/StarRatingDisplay.cs:162-165`），字色取 `ForStarDifficultyText`（`Graphics/OsuColour.cs:67-76`），≥9.0 星走 `STAR_DIFFICULTY_TEXT_SPECTRUM`。
  - 本仓按 `songSelectStarColour.ts` 的裁定改用自选色，但 ≥9 星同样应该走文字谱（43n / D198）。
- **实测**：Mothtek「Destiny」9.94★。标题楔形是深紫底白字，轮播行是金色字。
- **复现**：导入一份 ≥9 星的谱面，选中它，对比左上胶囊和轮播行的胶囊。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/03-title-wedge.png`；`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/04-carousel.png`；`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/01-mothtek-full.png`

### N5（低 · ui-detail · 已证实）标题楔形的长标题被省略号截断，官方是跑马灯滚动

- **位置**：`src/screens/SongSelect.svelte` 的 `.ss-title` / `.ss-artist`（标题与艺术家按钮，单行截断）。
- **官方**：`Screens/Select/BeatmapTitleWedge.cs:57-59,125,141`，标题和艺术家都包在 `MarqueeContainer` 里。`Overlays/MarqueeContainer.cs:35,62,125-138`：溢出时先停 1000 ms，再以 50 px/s 左移到尾部，循环；不溢出时 300 ms OutQuint 归位。
- **实测**：1024×768 下「Yuuaku no Inori - Anima immo…」被截断，不会滚动。
- **复现**：1024×768，选中一份长标题谱面，看左上楔形。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/90-1024-full.png`；`<repo>/.tmp/recheck-2026-11-19/B/local/real-1280/91-1024-title-wedge.png`

### N6（低 · animation-timing · 已证实）无结果占位的缩放回弹在每次按键时立刻触发，官方在筛选生效后才弹

- **位置**：`src/screens/SongSelect.svelte:5880`。`{#key scopeFilterSignature}` 按实时的条件签名（`:2671`，读 `searchQuery` 实时值）重建占位内容，所以每敲一个字就从 0.9 弹一次；而列表要 250 ms 防抖后才变。
- **官方**：`SongSelect.cs:908-936` 的 `updateNoResultsPlaceholder` 由 `newItemsPresented` 调用，也就是防抖后的筛选完成之后，在 `:930` 设 `noResultsPlaceholder.Filter = carousel.Criteria`。`NoResultsPlaceholder.cs:42-52,128-134`：Filter 变化才 `ScaleTo(0.9) → 1, 1000 OutQuint`。连续打字时只在停手 250 ms 后弹一次。
- **实测**：远端 M15，占位已显示，再敲一个「q」：28 ms 后整块缩到 0.9 重新弹，早于 250 ms 防抖。
- **复现**：搜索框输入 zzzzzzzz 等占位出现，再连续敲几个字，逐帧读 `[data-testid=no-results-body]` 的 transform。
- **证据**：`<repo>/.tmp/recheck-2026-11-19/B/remote1/motion/M15-no-results-refilter.json`

## 3. 覆盖面与没查的部分

**覆盖**
- **原 12 条的复现**：沿用 11-16 的 motion / logic / perf / static / static2 / real / raf 七份 spec，只改了证据目录和导入方式，复现步骤不变。
  - motion 新增四段：M13 加采样筛选栏和详情区，M14 从过渡屏返回，M15 无结果占位的进场 / 回弹 / 浮动 / 退场，M16 列表滚动中开右键菜单。
  - static 新增：三档视口的几何 JSON 和无结果截图。
- **远端**：两次运行都全绿。`recheck-B-1` 34 条 2.8 分钟，`recheck-B-2` 24 条 3.8 分钟。拉回的产物见 `remote1/`、`remote2/`。
- **本机 `--gpu`**：static 三档视口加 static2，4 条；real 1 条，6.9 分钟；motion 加 logic，24 条。截图每张都看过。本机 RDP 下 rAF 约 32 Hz，帧时序结论只取远端。
- **流畅度**：远端同一份 perf spec（150 集合成库）和 11-16 的读数对比如下。两次不在同一时段，远端 6 个槽位都有负载，所以只对差距大的项下结论。

| 交互 | 11-16 p50 / p95 / 最长 / >25 ms 帧数 | 2c308a56 |
|---|---|---|
| P1 点集合 | 16.7 / 36.1 / 61.3 / 8 | 16.8 / 24.9 / 46.1 / 4 |
| P2 开 Mods | 16.5 / 216.6 / 266.9 / 7 | 16.8 / 25.1 / 79.7 / 4 |
| P4 搜索打字 | 16.7 / 59.5 / 185.9 / 6 | 16.9 / 25.9 / 53.1 / 5 |
| P7 进页 | 16.5 / 38 / 70 / 9 | 16.5 / 35 / 73.6 / 12 |
| P8 开始（2 s） | 22.3 / 404.6 / 404.6 / 5 | 18.3 / 166.5 / 170.4 / 10（长帧在过渡屏，归 247） |
| M1 从主菜单进页 | 16.7 / 51 / 123.7 / 14 | 16.3 / 38.1 / 228.1 / 10（228 ms 是冷着色器首编，142 已接受） |
| M2 点远处集合 | 16.6 / 45.9 / 173.9 / 10 | 16.6 / 25 / 51.7 / 5 |
| M7 开 Mods | 16.8 / 197.6 / 256.6 / 7 | 16.6 / 24 / 82.4 / 3 |

- **交互边界**（L1–L6）：结果和 11-16 一致。
  - 自动重复按 ↓：遍历与回绕正确。
  - Mods 连点、点暗幕、退场中重开：状态都正确。
  - 展开中缩放窗口：选中项保持居中，相对位置 0.50。
  - Mods 浮层里的 Esc 顺序和直接打字进搜索框：正确。
  - 连点集合、右键菜单：与上次相同。

**没查**
- **右键菜单在列表滚动动画进行中是否跟着面板走**：M16 那次点击没有触发滚动（scrollTop 一直是 208），仍然没测到。
- **DT 下星级不变**：开了 DT DA，楔形和轮播的星级 800 ms 后仍是 2.82（`local/real-1280/82-after-close-with-mods.png`），BPM 和长度已按 1.5 倍变了。可能只是长谱面的星级重算还没完成，没有追；归 43i 的范围，建议 leader 顺手核一下。
- **按 Enter 后的 IDB 读取**：没有在本机做成对的改前 / 改后测量，B-04 的残余只有本次的读数。
- **没有覆盖的面**：星级条拖动手感、下拉框键盘操作、触屏、IME、皮肤布局层、音效时序；没跑 impeccable（只审计、没改代码）。
- **筛选栏上缘与工具栏之间约 5 px 的缝**：滚动中能隐约看到面板（`local/static2-1280/51-bleed-top.png`）。官方选歌页相对工具栏的布局没有逐像素核对，不计入发现。
- **真实谱面截图**（`local/real-1280/`）来自本机 test_map，只能留在 `.tmp`，不能入库。

# 收尾批次段 c-unit：49r 49t 50g 47p

实现方：haiku（max）。实现方的运行规则不允许它写报告类 `.md`，本文件由 leader 依它的返回整理入库；逐票证据由实现方提交在同名目录 `c-unit/`。

## 结论

四张票都按先红、改、回归做完。分支 `impl/c-unit` HEAD `<pruned>`，已并入集成分支 `<pruned>`（合并提交 `5da84cf1`），再由 leader 并入集成分支 `b1258d8d`。

- `npm run check`：`5da84cf1` 上 9144/9144（277 s）；并入前 `668ed688` 上 9116/9116。
- 远端 RTX 4090 D（Linux，NVIDIA WebGL，workers 1），同一份 22 行清单，经 `<remote-runner-dir>/<remote-runner>`：
  - 基线 `5880645f`：48 个用例 47 过 1 红。红的是旧版 TR19a 第一条断言，它假定 Windows 顺序（松开后还有 contextmenu 可数），Linux 上没有；不能单凭它证明 47p 的缺陷，47p 的缺陷由单测的红证明。
  - 分支 `<pruned>`：48/48。
  - 并入后 `5da84cf1`：48/48。
- 本机 e2e run 1（`node tools/local/e2e.mjs c-unit 42690 --gpu`，11 个 spec、139 个用例）：130 过 9 红，用时 36.4 分钟，等锁重试 137 次。红的是 `16b-s4:451`（计时前提 387.7 ms，要求 < 250 ms）与 43m 八条（30 s 超时）。这 9 条在远端基线、分支、并入后都过；本机是 30 s 计时上限加同机负载（推断，本机基线对照按 leader 指示撤回、改投远端）。

## 逐票

**49r 搜索 star 关键字按两位向下取整**
- 核对：官方 `BeatmapCarouselFilterMatching.cs:81` 用 `FloorToDecimalDigits(2)`，`:143` 滑块 userStar 用原值；`FilterQueryParser.cs` 星级容差 0；`FormatUtils.cs:16-20`。
- 先红（114 个用例中 3 条）：`star<=5.5`、`star=5.5` 命中 5.509，`star>5.5` 不命中 5.509。
- 改动：`matchesCriteria` 的 star 分支改为 `floorToDecimalDigits(row.diff.starRating, 2)`，userStar 不动。

**49t reconcileLibrary 先读 meta 快照，再读 raw 键**
- 核对：原读序 raw 在前、meta 在后，两库之间没有事务；`import.ts:245`（写 raw）先于 `:247`（写 meta），导入交错时新 meta 会被当孤儿清掉。成立。简报写的 `SongSelect.svelte` 两处 reconcile 调用（`:3032`、`:4196`）当前不存在，只有 `:496` 一处。
- 先红（9 个用例中 1 条）：两次读之间导入写入新谱面集，新 meta 不被当孤儿清掉。
- 改动：`metaEntries` 快照先于 `rawIds`，签名与返回结构不变。

**50g 设置写入防抖 100 ms，页面隐藏时写出待写的键**
- 核对：改前防抖 300 ms，没有隐藏刷写。官方 `osu.Framework/Configuration/ConfigManager.cs:354-362` `QueueBackgroundSave` 100 ms；Dispose 整份保存在 `:385-392`（简报行号差一行）。
- 有意偏离：官方 Dispose 整份保存，本仓只写待写的键（符合票面）。
- 「关页即不丢」做不到，只能缓解：`tests/39b-imported-skin-gameplay.spec.ts:666` 实测页面隐藏时 pagehide 里的写入有时不提交；刷新前仍须等写回落盘（注释已写明）。
- 先红（24 个用例中 5 条）：99 ms 未写、100 ms 写一次；100 ms 内连续改只写最后值；页面转隐藏立即写出、取消计时器；缺省订阅 visibilitychange(hidden) / pagehide；解除桥接后一并摘掉。
- 改动：`debounceMs` 缺省 100；`bindPersistence` 可注入 `subscribePageHide`，缺省监听 document 的 visibilitychange（hidden）与 window 的 pagehide，无 DOM 时为空操作。

**47p 右键绝对滚动：松开时只在本次手势没吞过 contextmenu 才记欠一次**
- 核对：改前 `end()` 在右键松开时一律记欠一次；官方 `osu.Game/Graphics/Carousel/Carousel.ScrollContainer.cs:193-231`。`SongSelect.svelte` 调用点（本段未改）：begin `:1293`、end `:1299`、pointerDown `:1306`、contextMenu 的 preventDefault `:1391`。
- 先红（36 个用例中 1 条）：进行中吞过 contextmenu（Linux 顺序），松开后不再欠一次。
- 改动：会话加 `swallowedInGesture`，begin 清、进行中吞时置位，end(right-release) 只在它为假时记欠。
- spec：`tests/43m-songselect-keyboard-traversal.spec.ts:1051`（TR19a）改为两段手势：第一段数可信的原生 contextmenu 恰好一次被吞，并验残留的合成事件不被吞；第二段验按住期间的合成 contextmenu 被吞。

## 受影响的 spec 面

- 选歌键盘与右键：43m 的 9 个用例（TR01、02、03、04、06、07、13a、17、19a），43v `:477`，34d（49r）。
- 设置持久化与刷新（50g）：05b、33a、05c、32d、32e、32f、39c-skin-manage、39b `:658`、39c-catch `:1119`。
- 读库与导入（49t）：16b-s4 `:451`、34c、38h、39l。
- 通知卡右键吞菜单（同类逻辑）：38b 整文件。
- 43m 整文件 44 个用例中 35 个不在远端清单里，只在本机 run 1 跑过且通过。

## 范围外发现

1. `src/shell/Toolbar.svelte:300` 抬起时置 `contextMenuOwed`、`:113-117` 吞下一次 contextmenu、`:121-125` 按下时清。Linux 上关浮层那次右键的 contextmenu 先于 pointerup 到达，标记悬到下一次 pointerdown，期间键盘菜单键 / Shift+F10 的 contextmenu 会被吞（只读推断，没在浏览器复现）。官方 `osu.Framework/Graphics/Cursor/ContextMenuContainer.cs:68-91` 右键在 OnMouseDown 直接开菜单，没有松开再吞的逻辑。→ leader 开成 68 号票。
2. `src/screens/SongSelect.svelte:1213` 注释没写 47p 的新条件，还把 Toolbar 当范本。→ 并入 68。
3. `src/shell/NotificationTray.svelte:170` 的标记在按下时设置，两种顺序都不受影响，不用改。

## 证据

`c-unit/` 下每票子目录 `49r/`、`49t/`、`50g/`、`47p/`（verify / red / green / regression）；`c-unit/impeccable.txt`（不适用：没有 .svelte / CSS 改动）；`c-unit/regression/`（check 末尾 20 行四份、e2e run 1 汇总、远端三份）。门禁原件在 `<repo>/<gate-dir>/c-unit-*`，不入库。

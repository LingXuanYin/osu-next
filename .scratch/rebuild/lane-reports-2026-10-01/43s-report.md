# 43s 报告：回到选歌页时点唱机先续播旧曲目、再切到选中谱面（错曲目闪响）

**状态**：✅ 2026-10-15 关闭（D166、D168 核销）。实现 sonnet xhigh，起点 `ca5652f`；三段：第一阶段（不跑浏览器）、第二阶段、第三轮。
**证据**：[`43s-evidence/`](43s-evidence/)。第三轮的日志在根目录（`r3-*`、`r3final-*`），第二阶段的在 `phase2/`，leader 复跑在 `leader/`。
**裁定**：票面「裁定」与「裁定订正」两节，本报告不重述。

## 根因与修法

- **根因（规则表 R8）**：官方开始游玩只走 `SelectAndRun`（`SongSelect.cs:545-563`），先改全局选中再开始；`MusicController` 的音轨跟着全局选中换，所以进游玩时音轨就是被玩的那份。本站的 `start()` 路径当时跳过了选中，于是点唱机留在乙。回到选歌页时，挂载里的无参 `ensurePlaying()` 先续播了乙。
- **修法**：`start(row)` 在校验都通过之后、`onStart` 之前选中这一行，中间没有 `await`。已经是选中行时只对齐点唱机那一半（`syncJukeboxToRow`）。
  - 这个位置是实现方实测定的。第一版放在 `start()` 开头，结果 38c 的 38e「窗口里进入游玩」用例 3/3 红：校验的几个 `await` 期间，选中曲目先开播了（新元素 `playCalls: 1`），`handleStart` 的 `pause()` 才赶到。挪到 `onStart` 之前后，选中触发的加载还在飞，紧接着同步进入 `pause()`，按 38e 的语义元素建好但不播。第一版的证据在 `phase2/design1-*.log.txt`。
- **进入方式**（裁定第 1 条及其订正）：`App.svelte` 给 `SongSelect` 传 `arrival`。
  - `'resume'`（从游玩或结算回来，官方 `OnResuming`）：`jukebox.resume(true)`，用户暂停过也播，从暂停处接着播。
  - `'enter'`（从主菜单进来，官方 `OnEntering`）：官方每次进入都新建实例，`isNewTrack` 恒为真。所以点唱机没在播、也没有在飞的开播请求时，`jukebox.play(id)` 从预览点重开。
- **D168**：挂载时点唱机当前曲目与 `initialSelection` 不同集，就不恢复 `initialSelection`，选中跟着点唱机。两种进入方式都适用。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/App.svelte` | `Screen` 的 `select` 带 `arrival`；`handleMenuPlay` 给 `'enter'`、`handleBackToSelect` 给 `'resume'`；`<SongSelect>` 传参；改正 `handleStart` 里过时的注释 |
| `src/screens/SongSelect.svelte` | 新 prop `arrival`；`onMount` 按进入方式处理；恢复效果加 D168 判据；`start(row)` 先选中；抽出 `syncJukeboxToRow`；三处调用点改传整行；删掉不再用到的 `StoredDifficultyMeta` 导入 |
| `tests/43s-songselect-return-jukebox.spec.ts`（新） | 10 条，复用 38e 的 `tests/helpers/jukeboxLoadWindow.ts`，结算页那条复用 `gameplay-osu-tracer` 的精确点击实现 |
| `tests/38c-jukebox-next-plays.spec.ts` | 只改 D166 那行注释：已在 43s 修好，断言由哪几条用例承担 |

`src/shell/jukebox.ts` 与 `JukeboxPopover.svelte` 没有改。

## 用例与红绿

| 用例 | 性质 | 修复前 | 修复后 |
| --- | --- | --- | --- |
| ①a 点唱机在乙、从甲进游玩、回来（无加载窗口） | 必须先红 | 红（乙的元素被 `play()`） | 绿 |
| ①b 同上，乙的加载拖在 6 s 窗口里 | 必须先红 | 红 | 绿 |
| ④ 从甲进入游玩后，游玩屏挂载时点唱机手里是甲 | 必须先红 | 红（手里是乙） | 绿 |
| ② 用户暂停过、选中就是当前曲目，从游玩回来：播放 | 必须先红 | 红（15 s 一直静音） | 绿 |
| ⑦ D168：回主菜单、点唱机换到乙、再进选歌页 | 必须先红 | 红（选中停在甲） | 绿 |
| ⑥ 用户暂停过、经主菜单进入：从预览点重开 | 必须先红 | 第二阶段代码上红 | 绿 |
| ⑧ 从结算页回来：同一个元素从暂停处接着播 | 新路径 | `8abb57e` 上红 | 绿 |
| ②b 用户暂停在乙、从甲进游玩 | 护栏 | 绿 | 绿 |
| ③ 同一首、没有用户暂停：从暂停处续播同一个元素 | 护栏 | 绿 | 绿 |
| ⑨ 点唱机在播时经主菜单进入：不重开 | 护栏 | 绿 | 绿 |

- 修复前：在 `8abb57e` 的 `src` 上，第一次运行 5 红 3 过（当时 8 条）；`--repeat-each 2` 时 16 条里 10 红，两次都是同样的 5 条。第三轮在同一份 `src` 上跑 10 条，3 过 7 红（`r3-head-19c2ad4-src.log.txt`，`6cd7d38` 与 `8abb57e` 的 `src/` 相同）。
- 修复后：`--repeat-each 3`，30/30（`r3-green-repeat3.log.txt`）。
- 修复前的判据是只增不减的 `play()` 计数：①a、①b 在 `8abb57e` 上都读到乙的元素回来之后被 `play()` 过 1 次（`phase2/red-125c630-run1.log.txt`）。
- 时延（D3D11 硬件，修复后，第二阶段与第三轮各 `--repeat-each 3`）：回到选歌页到甲出声，② 2–4 ms、③ 2–6 ms、⑧ 2–3 ms；经主菜单进入的重开（⑥）115–138 ms。实现方报告里「修复前 129–195 ms」在证据里找不到原始记录，不引用。

## 变异（终稿上，每组一个 `mut-copy` 副本）

| 变异 | 打红的用例 |
| --- | --- |
| q1 `start()` 不先选中 | ①a、①b、④、②b |
| q2 回来不强制播放（无参 `ensurePlaying()`） | ②、②b、⑧ |
| q3 恢复 `initialSelection` 时不看点唱机当前集合 | ⑦ |
| q4 `'enter'` 保持用户暂停（旧写法） | ⑥ |
| q5 `'enter'` 改用 `resume(true)` | ⑥ |
| q6 结算页回来传 `'enter'` | ⑧ |
| q7 `'enter'` 在播时也重开 | ⑨、⑦ |
| q8 回来用 `play(id)` 重开 | ②、③、⑧ |
| q9 选中恢复永远找不到那一行 | 无（10/10 绿） |

每条用例至少被一组打红。q9 全绿正是裁定第 5 条要的证据：挂载时的播放只碰点唱机当前曲目，不读 `selected` 与 `sortedRows`，选中恢复卡住也不会静默。

## 回归

- 基线：`8abb57e`，撤掉本票文件。终稿：本票全部改动。四组串行，`--gpu`。
- 基线 238/238；终稿 238/238，31 个文件逐文件一致（`phase2/baseline-counts.log.txt`、`r3final-counts.log.txt`）。本票 spec 单独跑。
- 没有改动任何既有断言。

## 登记的偏离

1. `'enter'` 用 `jukebox.play(id)` 重开会清掉用户暂停，官方这一路不清（`requestedByUser` 为假）。官方只在「音轨停着、又选中同一首」时才读这个标记（`SongSelect.cs:498`），而调用之后音轨就在播了。不为此改 `jukebox.ts`。
2. 选中发生在校验之后、`onStart` 之前，而不是 `start()` 一开头。理由见「根因与修法」。

## 新登记的欠账

- D169 → **38g**：官方游玩与结算期间禁用全局选中，点唱机不能换曲；本站结算页的浮层仍能换。
- D170 → **28b**：进入选歌页时如果音乐没在播，官方让音量从 0 以 800 ms OutQuint 渐回（`SongSelect.cs:721-732`）；本站直接以增益 1 开播。

## 没有实测的

- `'enter'` 遇到在飞的开播请求（`startPending` 为真）时什么都不做：浏览器用例只覆盖了「在播」和「停着」两种进入状态。这个分支按 38e 的快照语义读码判断。
- logo、Enter、页脚的「开始」走 `startSelected()` → `start(row)` 的「已经选中」分支，语义由 ②、③ 覆盖。43d 的「四个 Options 动作」在回归里通过，没有单独为本票再跑。
- 观看回放（`handleWatch`）不重新选中。排行榜列出的是 `selected` 的成绩，而 `selected` 与点唱机的当前集合双向同步，读码判断不会出现「点唱机手里是旧曲目」。

## leader 复核

- 回源头核了 R5、R7、R8、R9，以及 `OnEntering` 那条：`MainMenu.cs:486` 每次进入都新建实例，`lastTrack` 是实例字段，所以 `isNewTrack` 恒为真。裁定第 1 条前后错了两次（票面验收第 2 条、第一次订正），都是实现方在规则表里查出来的，订正写在票面。
- 读了终稿 diff 与 ⑥ ⑧ 的断言：读的是元素身份、`play()` 计数、`currentTime`、旧元素是否释放，不是「浮层显示播放」这类旁证。
- 在终稿上新构建，复跑本票 spec、38c、shell-toolbar-jukebox 共 43 条，43/43；`npm run check` 退出 0（`leader/`）。

# 43s：回到选歌页时点唱机先续播旧曲目、再切到选中谱面（错曲目闪响）（追加票）

**Status:** done

**阻塞**：**43p**（同一文件 `src/screens/SongSelect.svelte`，43p 正在改）。排在 43j 之前：这是可闻的缺陷，修法小。
**性质**：产品缺陷（可闻）+ 功能 parity。**起因**：DEBTS **D166**（2026-10-14 leader 复跑 38e 的端到端时查出）。

## 现象（leader 实测）

点唱机的当前曲目与选歌页的选中谱面不是同一首时进入游玩（例：点唱机「下一首」换到 B，然后从选歌页进入 A 的游玩），退出游玩回到选歌页：

1. B 的元素先被续播。实测 `playedRanges: 1`、`currentTime` 0.0047 s，`paused: false`。
2. 不到 1 s 内 B 被释放，点唱机切到 A。

结果是 B 在 A 之前**真的响了一下**。不是 38e 引入的：没有加载窗口时同样如此（B 在播 → 进游玩 `pause()` → 回来先续播 B）。

证据：`tests/38c-jukebox-next-plays.spec.ts`「窗口里进入游玩」那条用例的诊断副本，每秒一次探针读数（`seq` / `src` / `paused` / `playCalls` / `playedRanges` / `currentTime`）。四次运行里三次在第一次采样时 B 已被释放，一次正好采到 B 在播。

## 机制

- `src/screens/SongSelect.svelte` 的 `onMount`（`d7c8d70` 上约 `:1627`）直接调**无参**的 `jukebox.ensurePlaying()`。此时 `refresh()`（异步读库）还没把选中恢复，所以它续播的是**点唱机手里的旧曲目**。
- 随后选中恢复成 A，`:877` 的 `jukebox.ensurePlaying(row.set.id)` 判定 `isNewTrack`，切到 A。

## 官方

`osu.Game/Screens/Select/SongSelect.cs:489-508` 的 `ensurePlayingSelected()` 读 **`music.CurrentTrack`**（`:494`）：

```csharp
ITrack track = music.CurrentTrack;
bool isNewTrack = !lastTrack.TryGetTarget(out var last) || last != track;
if (!track.IsRunning && (music.UserPauseRequested != true || isNewTrack))
    music.Play(isNewTrack);
```

官方的 `MusicController` 跟着全局 `Beatmap`（选中谱面）换轨（`osu.Game/Overlays/MusicController.cs:97-100` → `changeBeatmap`，`:466`），所以 `CurrentTrack` 就是选中谱面的音轨。官方没有「先续播另一首」这一步：进游玩时全局音轨已经是被玩的那份谱面。（2026-10-14 订正两处：行号原写 `:489-507` 少一行，由 38e 核出；原写「作用对象是 `Beatmap.Value.Track`」不准确，实际读的是 `CurrentTrack`，由 leader 复核时发现。）

## 要建什么

1. 规则表：官方回到选歌页时音轨的来源与续播条件（`SongSelect.cs` 的 `OnResuming`、`ensurePlayingSelected`、`lastTrack` 的维护），逐条带出处。
2. 修：回到选歌页时只对**选中谱面**做 `ensurePlayingSelected` 语义。选中还没恢复时不续播点唱机的旧曲目。修法（推迟到选中恢复之后，或别的形状）写明理由。（2026-10-15：修法与范围已由下面「裁定」定下，以裁定为准。）
3. 不改 38e 的点唱机语义（`src/shell/jukebox.ts`）。若认为必须改，先停下说明。

## 裁定（2026-10-15，leader，审第一阶段报告后）

依据是第一阶段报告的规则表 R1–R9，以及下面引用的官方源码（`pinned-b11b274d`）。leader 回源头复核了 R5、R7、R8、R9。按三层 parity 裁定（根目录 `CLAUDE.md`「协作与工具」）。

1. **回到选歌页照官方强制播放（R9）。**
   - 官方 `OnResuming`（`SongSelect.cs:671-689`）在 `ensurePlayingSelected()` 之后无条件调 `music.Play(requestedByUser: true)`。`MusicController.cs:174-185`：`requestedByUser` 为真时清掉 `UserPauseRequested`；`restart` 为假，只在没在播时从当前位置 `StartAsync()`。
   - 官方注释说这一点以后可能会改（"not sure this should be a permanent thing"）。我们照钉住的版本做。
   - 从主菜单进入（`OnEntering`，`:663-669`）只做 `ensurePlayingSelected()`：用户暂停照常保持，新曲目除外（`:498`）。
   - 本站要区分两种进入方式：`App.svelte` 的 `handleMenuPlay`（`:131-133`）对应 `OnEntering`，`handleBackToSelect`（`:440-447`）对应 `OnResuming`。`initialSelection` 当不了这个信号，因为 `lastSelection`（`:88`）跨挂载保留，从菜单进入时也不为空。
   - 本票因此可以改 `App.svelte` 的这两个函数、`<SongSelect>` 的传参（`:474`），以及 `:316-326` 那段说「`onMount` 调 `ensurePlaying()`」的注释。
2. **D166 的根因是 R8，修在源头。**
   - 官方开始游玩只走 `SelectAndRun`（`SongSelect.cs:545-563`）：先 `Beatmap.Value = …`，再 `startAction()`。`MusicController` 跟着全局选中换轨（`:97-100`；`changeBeatmap`，`:466-514`），所以官方进游玩时音轨就是被玩的那份，不存在「点唱机在 B、玩的是 A」这个状态。
   - 改法：`start()` 先选中，语义同 `selectRow()`（选中、换队列条目、`ensurePlaying(row.set.id)`），然后再开始。这样回到选歌页时，点唱机手里的就是被玩的那份。
   - 第一阶段设计的挂载时分支（`.tmp/43s-patch/onmount-new.txt`）不再是 D166 的修法。挂载时的逻辑照官方，即本裁定第 1 条（进入方式）加第 3 条（选中）。
3. **进入选歌页时的选中照官方「全局选中 = 当前音轨」（D168，并入本票）。**
   - 官方点唱机换曲改的就是全局 `Beatmap.Value`（`MusicController.cs:513-514`），所以从主菜单进入时，选中的是点唱机当前那首。本站的 `lastSelection` 只记「刚打的具体难度」，点唱机换走以后它就不再是全局选中。
   - 读码推断的现状（未实测，先证红）：打完 A，回主菜单，点唱机下一首换到 B，再进选歌页。恢复效果会把选中拉回 A，点唱机从 B 切回 A。
   - 改法：只在点唱机当前曲目与 `initialSelection` 同一个集合（或点唱机没有曲目）时恢复 `initialSelection`；否则选中跟着点唱机（既有的 `syncSelectedFromJukebox` 与 `runEmptySelectionFallback`）。两种进入方式都适用。
4. **游玩与结算期间锁住换曲，不在本票（D169 → 38g）。**
   - 官方 `PlayerLoader.cs:61` 与 `ResultsScreen.cs:45` 声明了 `DisallowExternalBeatmapRulesetChanges`。游玩与结算期间，`MusicController` 的 `prev()`（`:244`）与 `next()`（`:348`）直接返回；点唱机浮层的上一首、下一首、列表按钮禁用，播放 / 暂停仍可用（`NowPlayingOverlay.cs:416-425`）。
   - 本站结算页照常显示工具栏，浮层也能换曲。38g 落地之前，结算页换曲后回选歌页按第 3 条走：选中跟着点唱机。
5. **选中恢复不能让点唱机一直静默。** 第一阶段报告指出，`lastSelection` 指向的行不存在时，恢复效果的 `if (!row) return` 会一直等下去。按第 2 条修好后，回到选歌页时点唱机手里就是那份谱面，挂载时的续播不再依赖恢复。实现方核实这一点，写进报告。

## 验收条件

1. 端到端，用 38e 落地的测试侧窗口工具 `tests/helpers/jukeboxLoadWindow.ts` 与元素探针：
   - **点唱机换到 B、从 A 进游玩、回到选歌页 ⇒ B 的元素在回到选歌页之后 `play()` 调用为 0；首先出声的是 A**。
   - 窗口版与无窗口版各一条。
   - 现状下这两条必须红。红了再修。
   - （2026-10-15 依「裁定」第 2 条加）进入 A 的游玩、游玩屏挂载时，点唱机当前曲目是 A。现状下必须红。
2. （2026-10-15 依「裁定」第 1 条改写）进入方式决定播放：
   - 从游玩或结算回到选歌页，照官方 `OnResuming` 播放：用户暂停过也播放，并清掉用户暂停。
   - 选中谱面就是点唱机当前曲目时，从暂停处续播，不回预览点。
   - 从主菜单进入，照官方 `OnEntering`：~~用户暂停过就保持暂停~~。（2026-10-15 第二次订正：官方新实例的 `isNewTrack` 恒为真，音轨停着就从预览点重开，用户暂停也播。以「裁定订正」第 2、3 条为准。）
   - 断言都照官方条件写。
   - 订正：原写「用户暂停过（`UserPauseRequested`）时回到选歌页保持暂停」，与官方相反，是开票时写错的。
3. （2026-10-15 依「裁定」第 3 条加）打完 A、回主菜单、点唱机换到 B、再进选歌页 ⇒ 选中在 B 的集合里，B 不被打断，A 的元素 `play()` 为 0。现状下必须红；不红就停下报告。
4. 变异，都在 `mut-copy` 副本里做，每条新用例至少被一组打红（2026-10-15 依「裁定」改写；原文只有「把无参 `ensurePlaying()` 放回挂载时立即调用」一组）：
   - `start()` 不先选中，打红第 1 条；
   - 回到选歌页不强制播放，打红第 2 条里「用户暂停过也播放」那条；
   - 恢复 `initialSelection` 时不看点唱机当前曲目，打红第 3 条。
5. 回归：`tests/38c-jukebox-next-plays.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`、`tests/05b-*.spec.ts`、`tests/35b-*.spec.ts`（选中重取）、43 系列选歌页 spec、`tests/gameplay-osu-tracer.spec.ts`（选歌 → 游玩 → 结算）；`npm run check` 退出 0。
6. 关票核销 D166、D168。

## 端口块

**42030–42039**（`node tools/local/e2e.mjs 43s 42030 --gpu tests/<spec>`）。

## 裁定订正（2026-10-15，leader，审第二阶段报告后）

1. **第 1 条里「从主菜单进入……用户暂停照常保持」是错的。** 实现方在第二阶段报告里指出，leader 回源头核实：
   - 官方每次从主菜单进入都新建一个实例：`MainMenu.cs:486`，`this.Push(new SoloSongSelect())`。
   - `lastTrack` 是实例字段，初值为空（`SongSelect.cs:483`）。所以进入后第一次 `ensurePlayingSelected()` 的 `isNewTrack` 恒为真（`:496`）。
   - 音轨没在跑时走 `music.Play(isNewTrack)`（`:504`），也就是 `Play(restart: true)`，从 `RestartPoint` 重开（`MusicController.cs:182-183`）。`RestartPoint` 是预览点，由 `ensureTrackLooping` → `PrepareTrackForPreview(true)` 设置（`SongSelect.cs:534-535`、`WorkingBeatmap.cs:123-141`）。
   - 用户暂停过也照样播放。`requestedByUser` 为假，所以 `UserPauseRequested` 不会被清掉（`MusicController.cs:179-180`）。
   - 音轨在跑时什么都不做。
2. **改为照官方。**
   - `'enter'`：点唱机当前曲目没在播，也没有在飞的开播请求（快照的 `playing` 与 `startPending` 都为假）时，从预览点重开当前曲目，用户暂停过也播放。
     - 用现成的 `jukebox.play(id)`。它会清掉用户暂停，官方不清，记为偏离，不改 `jukebox.ts`。理由：官方只在音轨停着、又选中同一首时才读这个标记（`SongSelect.cs:498`），而这里调用之后音轨就在播了。
   - `'resume'`：不变，仍是 `resume(true)`。
   - 点唱机没有当前曲目：不变，由选中逻辑接手。
3. **验收第 2 条随之改写。** 「从主菜单进入……保持暂停」作废，以本节第 2 条为准。
   - 用例 ⑥ 改成「从预览点重开」，在第二阶段的代码上必须红。
   - 点唱机在播时从主菜单进入不重开：既有 spec 已覆盖就引用它，没有就加一条护栏。
4. **加一条从结算页回来的端到端。** 验收第 2 条写的是「游玩或结算」，第二阶段只走了暂停菜单退出。
5. **新查出一处，不在本票。** 进入选歌页时如果音乐没在播，官方让音量从 0 以 800 ms OutQuint 渐回（`SongSelect.cs:721-732`，`DuckMomentarily`，`OnEntering` 与 `OnResuming` 都走）；本站点唱机开播时增益直接是 1（`src/shell/jukebox.ts:431`）。登记 D170，交 28b：那张票做的是同一套 `MusicController` 压低机制。

## 关票（2026-10-15）

[报告](../lane-reports-2026-10-01/43s-report.md)、[证据](../lane-reports-2026-10-01/43s-evidence/)。D166、D168 核销。

- 第 1 条：①a、①b、④ 在 `8abb57e` 上红、修后绿。
- 第 2 条：② ③ ⑥ ⑧ ⑨ 照「裁定订正」写断言；⑥ 在第二阶段代码上红、修后绿；⑧ 走结算页。
- 第 3 条：⑦（D168）在 `8abb57e` 上红、修后绿。
- 第 4 条：9 组变异，每条用例至少被一组打红。
- 第 5 条：回归 238/238，与基线逐文件一致。leader 另在终稿上新构建复跑本票 spec、38c、shell-toolbar-jukebox，`npm run check` 退出 0。
- 登记的偏离两处：`start()` 在校验之后、`onStart` 之前选中；`'enter'` 用 `jukebox.play(id)` 会清用户暂停。两处的理由都写在代码注释与报告里。

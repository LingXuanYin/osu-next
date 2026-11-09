# 38c：点唱机在 `<audio>` 取流之前就撤销了它的 blob URL（console 报 `ERR_FILE_NOT_FOUND`）（追加票）

**Status:** done

**阻塞**：无。只碰 `src/shell/jukebox.ts` 与它的单测；第 4 条可能碰 `src/screens/background/BackgroundLayer.svelte`。
**性质**：产品缺陷。玩家听不出来（换首本身正常），但每次快速换首都可能在 console 留一条错误，并违反「选歌页零 console 错误」这条测试契约。
**起因**：DEBTS **D88**（2026-10-12 02c 诊断 D78 第 3 项查出）。
**状态**：✅ 2026-10-13 关票（[关票报告](../lane-reports-2026-10-01/38c-report.md)）。

## 现象与机制（02c 实现方的证据，leader 已读过日志；产品侧竞态 leader 没有独立复现）

- `tests/43c-layout-seams.spec.ts` 偶发一条 `console.error: Failed to load resource: net::ERR_FILE_NOT_FOUND`。失败请求是 `blob:http://localhost:<port>/<uuid>`，32,044 字节（夹具 `toneWav(2)` 的音频），类型 `media`；CDP 里是 `Network.loadingFailed`，`canceled:false`，initiator `{type:"other"}`。
- 来源是 `src/shell/jukebox.ts`：
  - `defaultAudioHost`（`:140-145`）：`new Audio(url)`，blob URL 由 `:143` 创建。
  - `#startTrack`（`:419` 起）在 `:434` 创建 URL。
  - `#teardownElement`（`:327-339`）只 `pause()` 并丢掉元素引用，随即在 `:336` 撤销 URL。
  - 触发链：`SongSelect.svelte:590-594` `selectRow()` → `jukebox.ensurePlaying` → `#startTrack` → `#teardownElement`。
  - 实测：URL 创建后 28–102 ms 被下一次 `#startTrack` 撤销，撤销后 39–90 ms 上报失败。即元素还没开始取流，URL 已经没了。
- 独立复现（`.tmp/02c-logs/diag-blobrace.txt`，各 20 次，cpu 1× 与 10× 结果相同）：
  - 同一任务内 `new Audio(url)` + `play()` 后立即撤销：20/20 出错。
  - 先 `pause()` + `removeAttribute('src')` + `load()` 再撤销：0/20。
  - 只 `pause()`，延后 0/5/20/50/100 ms 再撤销：都是 0/20。⇒ 「晚一点撤销就好」这个说法不成立。触发条件是元素的取流还在排队时 URL 已被撤销，在测试里要靠主线程负载才排得出来。
- 真实 spec（HEAD 版 43c 三条，`cpu:6 + jank:400/200` 串行 ×10，共 30 次）：6 次红，每次都恰好是这一条错误；另有 1 次超时，同时也记到这条错误。
- A/B（实现方在 `.tmp` 副本里改，`src/` 没动）：`#teardownElement` 撤销前先摘 `src` 并 `load()`。自写复现循环从 10/16 降到 0/32；同一份 HEAD 43c spec 在副本上同负载 ×10，30/30 过。
- 现场 JSON 在 `.tmp/02c-diag-43c-real/`、`.tmp/02c-diag-hunt/`，负载注入工具在 `.tmp/02c-harness/`（`make-copy.mjs`、`tests/02c-load.tmp.ts`；用法见各文件头）。

## 要建什么

1. `#teardownElement`：撤销 URL 之前先释放元素的媒体资源（`pause()` → `removeAttribute('src')` → `load()`），这是 HTML 规范里中止取流、释放资源的标准做法。顺序写进注释，理由指向本票。
2. `JukeboxAudioHost.createElement` 的返回类型补上 `removeAttribute(name: 'src'): void` 与 `load(): void`。单测里的假宿主同步补上，并**断言调用顺序**（释放在撤销之前）。拔线：把释放那两步删掉，这条单测必须红。
3. `#startTrack` 里「加载期间被取代 → 立即撤销」（`:434-437`）那条分支：此时还没有元素，不需要释放；写一句注释说明为什么这里可以直接撤销。
4. 同一契约的另一处：`BackgroundLayer.svelte` 的 `<video>`。它在 `$effect` 的清理函数里撤销旧 URL（`:86-93`），而 `<video>` 的 `src` 要等之后的 DOM 更新才换掉。用同样的负载（`cpu:6 + jank:400/200`）快速切换两份带视频的谱面，看会不会出同一签名：
   - 出了，就按同一契约修（先让元素放掉旧 `src`，再撤销）；
   - 不出，就写明试了什么、多少次，不改。
   `StoryboardView.svelte` 的图片 URL 只在组件卸载时统一撤销，不在范围内。

## 验收

- HEAD 版 `tests/43c-layout-seams.spec.ts` 三条，在 `cpu:6 + jank:400/200` 下串行 ×10：修复前能复现（给出次数），修复后 0 次出这条错误。负载注入沿用 `.tmp/02c-harness/` 的副本方式，**入库的 spec 不加注入代码、不加错误放行名单**。
- 拔线：在副本里撤掉第 1 条的释放步骤，同样负载下错误重新出现。
- **换首照常响**（02c 实现方明确没验证这一条）：从真实入口连续切换至少三首，断言最后一首确实在播放：点唱机报告播放中，且 `<audio>` 的 `currentTime` 在推进。找一份已有的点唱机端到端（`grep -rln "jukebox" tests/`）加这条断言，或新写一条。
- 第 4 条的结论（修了 / 没复现）写进关票记录。
- 回归：`tests/43c-*.spec.ts`、`tests/shell-toolbar-jukebox.spec.ts`、`tests/05b-*.spec.ts`、所有断言 console 零错误且经过选歌页的 spec（至少 `tests/43d-*.spec.ts`）。`npm run check` 退出 0。

## 关票（2026-10-13，leader）

验收逐条满足，数字与证据见 [`38c-report.md`](../lane-reports-2026-10-01/38c-report.md)：负载下 HEAD 版 43c 三条 ×10，修复前 30 次里 14 次出这条错误，修复后 0/30，拔线（删释放两步）11/30；leader 从原始 JSON 重数一致，并用打包名确认「修复后」跑的就是最终字节；单测拔线与「颠倒顺序」变异都精确红在顺序断言上；换首照常响的新 spec 5/5；回归 130/130；`npm run check` 0。

- **第 4 条结论：没复现，因为走不到。** 产品入口从不把 `videoBytes` 传进游玩（`App.svelte:488`、`Gameplay.svelte:160`、`BackgroundLayer.svelte:66`），`<video>` 分支整个不可达。登记 **D99**，开 **[37b](37b-background-video-wiring.md)**：背景视频接线，同一撤销契约随它做。
- **新登记**：**D100** → **[38e](38e-jukebox-pause-during-load.md)**（加载窗口里浮层误报在播；加载期间按的暂停会被覆盖）。

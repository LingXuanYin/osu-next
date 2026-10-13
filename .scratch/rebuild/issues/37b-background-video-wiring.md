# 37b：背景视频接进游玩（含撤销顺序、同步、总开关）（追加票）

**阻塞**：无硬阻塞。预计只碰 `src/screens/Gameplay.svelte`（接线）、`src/screens/background/BackgroundLayer.svelte`（撤销顺序、同步）、`src/settings/schema.ts`（第 4 条的开关）与新 spec。`Gameplay.svelte` 同时被第 6 组（16b → 42；27 → 40；30；05c）持有，开工时与正在进行的那张串行。若实现方认为必须改 `src/App.svelte` 或 `src/screens/SongSelect.svelte`，先停下说明（两者分别归第 6 组、第 3 组）。
**性质**：功能 parity（接线缺口）+ 38c 契约的另一处。
**起因**：DEBTS **D99**（2026-10-13 38c 第 4 条核实时查出），并入 D88 的「另一处」。

## 现状（2026-10-13 leader 读码确认）

- `src/App.svelte:488` 只把 `backgroundBytes` 传给 `<Gameplay>`；`src/screens/Gameplay.svelte:160` 的 `videoBytes` 默认 `null`；`src/screens/background/BackgroundLayer.svelte:66` 的 `showVideo = !!videoBytes && …` 因此恒为假。`<video>` 分支、它的同步与 URL 撤销，从产品入口一次都没走到过。
- 没有任何 spec 断言过 `gameplay-background-video`。37 号票在 README 标 ✅，票面四个验收框全是空的。
- 导入路径刻意不解压视频（`src/beatmap/osz.ts:303`「不解压视频正是这个函数存在的意义」），但开游玩时 `Gameplay.svelte` 拿到的是完整解压的 `archive`（`:205` 注释），故事板素材就从这里取（`resolveStoryboardAsset`，`:242-243`）。视频字节可以走同一条路，不必改导入，也不必改 `App.svelte`。
- 38c 的探针（两份带 `Video` 事件的谱面，负载下 8 轮，`gameplay-background-video` 计数恒为 0）存档在 [`38c-evidence/item4-bgvideo-probe.spec.ts.txt`](../lane-reports-2026-10-01/38c-evidence/item4-bgvideo-probe.spec.ts.txt)，可以拿来当端到端的起点。

## 要建什么

1. **接线**：游玩时按 `beatmap.videoFile` 从完整解压的 `archive` 取视频字节，交给 `BackgroundLayer`。取不到（文件缺失、解码失败）时退回静态背景，console 无错误。
2. **撤销顺序（D88 的另一处）**：`<video>` 换 URL 或卸载时，先 `pause()`、`removeAttribute('src')`、`load()`，再撤销 URL，与 `src/shell/jukebox.ts` `#teardownElement()` 同一契约（38c）。顺序写进注释，指向本票与 38c。
3. **同步（spec 故事 440）**：视频跟随音轨位置播放，含 DT/HT 的播放速率与 `videoOffsetMs`；放完后隐藏，露出压暗的静态背景。`BackgroundLayer` 已有这些参数（`trackTimeMs`、`isPlaying`、`videoOffsetMs`），先验证现有实现，缺什么补什么。官方对照与容差写进规则表，逐条带 `file:line`（`pinned-b11b274d`）。
4. **总开关（spec 故事 444）**：设置里一个「故事板 / 视频」开关，关掉时故事板与背景视频都不显示（官方是同一个设置键，不是两个）。先找官方的键与默认值并带出处。
5. **故事板视频的命令（spec 故事 435）**：读官方 `osu.Game/Storyboards/StoryboardVideo.cs` 与 `Drawables/DrawableStoryboardVideo.cs`。如果官方的视频元素会应用故事板命令（缩放、淡入淡出等），照做；如果不会，在关票记录里写明官方依据，故事 435 记为「官方不支持，不适用」。

## 验收

- 端到端从真实入口出发（导入 → 选歌 → 开始游玩）：带视频的谱面里 `gameplay-background-video` 出现、在播（`currentTime` 推进），与音轨位置的偏差在规则表的容差内；DT 下速率正确；放完后隐藏、静态背景可见。视频夹具必须是本仓自己生成的（例如测试里用 canvas + `MediaRecorder` 现做，或用脚本生成后提交），不得用社区谱面的素材。
- 撤销顺序：同样的负载（`cpu:6 + jank:400/200/0.5`，沿用 `.tmp/02c-harness/` 的副本方式）下快速切换两份带视频的谱面 ×10，0 次 `ERR_FILE_NOT_FOUND`；在副本里把释放步骤删掉或挪到撤销之后，能看到错误重新出现，或至少单测的顺序断言变红（写明是哪一种）。
- 总开关：关掉后故事板与视频都不出现，打开后都回来；拔线（让开关不起作用）必须红。
- 视觉验证循环至少三轮，亲眼看 PNG：游玩中带视频、压暗、放完露出静态背景各一张。
- 回归：`tests/36b-*.spec.ts`、`tests/37*.spec.ts`（若有）、所有经过游玩背景的 spec（开工时 `grep -rln "gameplay-background" tests/` 列全），`npm run check` 退出 0。
- 关票时把 37 号票票面的四个空验收框按实际结果更新，或写明由本票补齐。

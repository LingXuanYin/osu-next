# 251：选歌页进出场与挂起 / 恢复的时序（复查 A-04、B-04、B-05、B-N1、B-N2）

**Status:** done

**类别**：bug（观感 parity） · **区域**：选歌页屏幕转场
**来源**：2026-11-19 模块级复查，报告在 `.scratch/rebuild/audit-2026-11-19/`（每条的位置、官方依据 `file:line`、实测、复现、证据都在报告里），证据在 `<repo>/.tmp/recheck-2026-11-19/<模块>/`。

## 条目

- **A-04 残余**：Esc 或工具栏「主菜单」回主菜单时，选歌页在第一帧就离开 DOM。官方 `SongSelect.cs:701-703` 的 `OnExiting` 是 `FadeOut(300, OutQuint)`。原因见 A.md：`src/App.svelte` 里 `selectInStack = false`。
- **B-04 残余**：按 Enter 后 105–130 ms 画面无变化，淡出起步晚 100–170 ms。原因是 `start()` 先 await `loadArchive` / `handle.load()`。官方同帧开始退场：`SoloSongSelect.cs:127`、`SongSelect.cs:691-697`。
- **B-05 残余**：排行榜 → 详情时，详情缺 `MoveToX(0, 300, OutQuint)`，从 −100 滑回。官方见 `BeatmapMetadataWedge.cs:261-266`。
- **B-N1**：挂起和恢复时，非选中面板不向右让开、也不从右边回来。对应官方的 VisuallyFocusSelected，见 B.md。
- **B-N2**：从过渡屏点返回，选歌页要等过渡屏 300 ms 退场走完才淡入。官方是两者交叉同时进行。

## Agent Brief

**Category:** bug
**Summary:** 逐条照官方时序修。B-04 让退场动画与加载并行，加载语义不变。每条补先红：逐帧读数，判据写官方时长与缓动。注意 204 / 129 / 177 / 245 已有的挂起与露面判据，以及 245 修过的挂起竞态，不要回退。
**Acceptance criteria:**
- [ ] 每条有先红，改前红、改后绿（远端）。
- [ ] 视觉三轮；impeccable detect 处理完。
- [ ] 204、129、177、245、16b 系、47u、43 系选歌页 spec 远端全绿；`npm run check` 退出 0。


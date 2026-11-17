# 154：结算页背景进场起点与官方不同

**Status:** done

**类别**：bug（观感 parity） · **区域**：结算页 / 背景
**来源**：99（c-select3，2026-11-17）实现方报告的范围外发现，见 `close-2026-11-14/c-select3.md`。

## Agent Brief

**Category:** bug
**Summary:** 99 给结算页加了谱面背景（模糊 10、亮度 0.5、250 ms）。进场过渡的起点现在取游玩背景的默认外观（亮度 0.3、不模糊）；官方是同一个背景实例从游玩屏连续过来，起点是游玩结束那一刻背景的实际状态（含玩家设置的背景暗度、故事板 / 视频关闭与否）。

**Desired behavior:** 进场起点取游玩屏结束时背景的实际亮度与模糊，250 ms 内过渡到结算页的目标值，曲线照官方 `ResultsScreen` / `BackgroundScreenBeatmap`。

**Key interfaces:** `src/screens/Results.svelte`、`src/screens/background/backgroundVisuals.ts`、游玩屏背景暗度设置的出口。

**Acceptance criteria:**
- [ ] 先红后绿：两种背景暗度设置下，结算页进场第一帧的亮度等于游玩屏最后一帧。
- [ ] 逐帧采样对照官方曲线（motion118 的 `afterFrame` 读法）。
- [ ] 元件级 DPR 2 截图，三个视口，亲眼看三轮。
- [ ] `npm run check` 退出 0；99、46e、46g、46h 在远端全绿；改过的 `.svelte` 跑 impeccable。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `d33b1e68`。c-auto：结算页背景进场从游玩最后一帧的实际亮度与模糊起步，250 ms 线性（线性光）+ 800 ms OutQuint（ResultsScreen.cs:395-406）；先红 resultsBackground.test.mts 6 条 + tests/154-results-background-entry.spec.ts 两组背景设置；三视口截图、impeccable 通过；合并后 check 9704/9704。

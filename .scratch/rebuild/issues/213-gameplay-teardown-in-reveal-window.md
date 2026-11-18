# 213：游玩屏卸载（摘除 + 销毁 17.7–22.9 ms）落在选歌页露面后 60–200 ms 里

**Status:** done

**类别**：bug（性能） · **区域**：游玩屏卸载 / 屏幕栈
**来源**：204（c-reveal，2026-11-18）的范围外发现，见 `close-2026-11-14/c-reveal.md` 与 `c-reveal/204/`。

## 现象

从游玩（暂停退出、结算后）回选歌页时，游玩屏的 DOM 摘除与 Pixi / 资源销毁在露面后 60–200 ms 里同步做完，单帧 17.7–22.9 ms，叠在选歌页入场动画上。官方 `Player.cs:1198` 的注释写明子组件的销毁是异步的，不压在 UI 帧上。

## Agent Brief

**Category:** bug
**Summary:** 先 trace 出这 17.7–22.9 ms 里各项占比（Svelte 卸载回调、Pixi 归还 / 卸载纹理、音频节点断开、DOM 摘除）。照官方「销毁不压 UI 帧」：能挪到空闲时段（`requestIdleCallback` 或入场动画结束后）的挪过去，能拆成多帧的拆开；不改 141 的应用复用与归还语义。
**Acceptance criteria:**
- [ ] 先红：露面后 300 ms 内无单个 > 16.7 ms 的长任务来自游玩屏卸载（trace 归因），改前红。
- [ ] 141、16d、121、129、204 远端全绿；连续三局游玩后内存 / 纹理数不涨（141 的判据）；`npm run check` 退出 0。

## Comments

- 2026-11-18 leader 关票：并入集成分支 `3fbbdf72`。c-teardown 做完，并入 3fbbdf72（并入后 check 9812/9812）。卸载重活经 deferredDisposal 空闲逐项做，canvas 同步 detach，acquirePixiApp 先 flush（141 语义不变）；同步段 4.1–12.2 → 0.6–1.3 ms；先红 213 spec。顺带修 141 / osu-pooling 自 205 起的 canvas 计数红。其余同类计数用例 → 217；mania 销毁读皮肤迫使谱面层延后清除 → 218。报告 close-2026-11-14/c-teardown.md。

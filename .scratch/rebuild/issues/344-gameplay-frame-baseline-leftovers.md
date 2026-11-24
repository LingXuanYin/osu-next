# 344：游玩每帧底噪的剩余来源（诊断留下的未查项）

**Status:** needs-triage

**类别**：性能 · **区域**：游玩
**来源**：2026-11-25，密集段掉帧诊断（集成分支 `b475ff159`，远端 RTX 4090 D、Chromium、1920×1080、60 Hz、真实按键、合成谱；全文和证据在 leader 暂存目录 `perfdense-diag.md`、`perfdense-diag/`）。所有者同日原话：「新版本还是有性能问题，关键在 taiko 和 mania模式，有超多note的时候会疯狂掉帧，正常情况下也偶有掉帧抽帧，不像osu官方客户端那么顺滑，总感觉有一点卡卡的。」所有者的机器约 143 Hz，帧预算 6.94 ms。

## 现象（每条注明实测还是没查）

- **开局第一个物件那一帧 27–35 ms**（实测）。其中 `src/shell/cursorDisplay.ts:249` 的 `frame` 占 5.4 ms，其余是原生，没有往下拆。
- **偶发 MajorGC 11–16 ms，每 50 秒 2–4 次**（实测）。分配来源没查。嫌疑（没量）：`src/screens/Gameplay.svelte:3114`、`:440` 每帧给 `scoreState` 赋一个新对象，依赖它的派生量每帧重算；taiko 的 `getScoreState` 每帧数一遍全部物件（`src/modes/taiko/TaikoRuleset.ts:673`）。
- **两个渲染器每帧扫全部物件**（实测，成本小）：`src/modes/mania/ManiaPlayfieldRenderer.ts:1954`、`src/modes/taiko/TaikoPlayfieldRenderer.ts:1279`，每 1000 个物件约 0.03–0.07 ms/帧。官方只处理活着的物件（`PooledDrawableWithLifetimeContainer.cs:158-164`、`ScrollingHitObjectContainer.cs:181-193`）。
- **游玩页面有 3 个 MutationObserver**（实测），源码里只有 `src/shell/hoverWatch.ts:244` 和 `src/screens/Gameplay.svelte:738` 两处会建，第 3 个是谁没查。
- **每轮开局报一次 `ResizeObserver loop completed with undelivered notifications`**（实测），来源没查。
- `src/shell/hoverWatch.ts:194-249` 每次 DOM 变化都读样式，选歌页、结算页可能也受影响（没量）。343 只处理游玩中。

## 待定

先等 342、343 合入后，在 tip 上重量命中帧和普通帧，再决定这些里哪几条值得做。

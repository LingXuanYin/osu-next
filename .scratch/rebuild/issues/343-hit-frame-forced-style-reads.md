# 343：命中帧上的强制样式重算，加上每局第一次 kiai 的卡顿

**Status:** done

**类别**：性能 · **区域**：游玩（悬停检测、连击计数、kiai 喷泉音）
**来源**：2026-11-25，密集段掉帧诊断（集成分支 `b475ff159`，远端 RTX 4090 D、Chromium、1920×1080、60 Hz、真实按键、合成谱；全文和证据在 leader 暂存目录 `perfdense-diag.md`、`perfdense-diag/`）。所有者同日原话：「新版本还是有性能问题，关键在 taiko 和 mania模式，有超多note的时候会疯狂掉帧，正常情况下也偶有掉帧抽帧，不像osu官方客户端那么顺滑，总感觉有一点卡卡的。」所有者的机器约 143 Hz，帧预算 6.94 ms。

## 诊断结论（实测）

- 远端命中帧比普通帧多 5–6 ms 主线程，主要是强制样式重算。换算到所有者的 143 Hz，命中帧约 6.2–6.5 ms，正好压在 6.94 ms 预算边上（模型）。和 342 一起去掉，模型里超预算的帧 mania 3.4% → 0.2%，taiko 1.9% → 0.3%；只去一个都在 2% 左右。
- 每局第一次进 kiai，卡一帧 40–73 ms。每轮、每个模式都出现，预热过的浏览器里也一样。

## Agent Brief（2026-11-25 leader）

三处，都不影响判定和计分。

1. **`hoverWatch` 在命中帧上读样式。** `src/shell/hoverWatch.ts:194-196` 的 `styleOf` 调 `getComputedStyle`，被 MutationObserver 回调（`:244` 起，`childListIsInert` / `confinedToHitInert`，`:198-249`）在每次 DOM 增删时调用，命中帧上 self 1.7–2.7 ms。327 为了判断增删的节点是不是「不影响命中的叶子」加了这些读取。改法二选一，开工先读文件头注释和 274、327 的票，选一种写进报告：(a) 游玩中（`playing`、没有叠层）不挂这个 MutationObserver，暂停菜单、恢复门、失败层出现时再挂；开关在 `src/shell/MenuCursor.svelte:84-89`。(b) 把读样式换成静态标记（类名或 `data-*`）。官方不读样式，每帧从输入管理器取 `HoveredDrawables`（`osu.Game/Graphics/Cursor/GlobalCursorDisplay.cs:60,76`）。文件头注释写着「宁可多报」：暂停菜单等叠层出现时不能漏报悬停。
2. **连击计数读样式。** `src/screens/hud/ArgonComboCounter.svelte:46-56` 每次连击变化都 `getComputedStyle(el).transform` 两次，再取消、重建动画，约 +0.4 ms。改成在 JS 里记住当前缩放（官方取 `NumberContainer.Scale.X`，`ArgonComboCounter.cs:48`、`:54`），动画的曲线和时长不变。注意动画进行中被打断时，「当前缩放」要取动画此刻的值：用 `Animation` 的进度和曲线自己算，或者用其他不触发样式重算的读法，写明选了哪种。
3. **第一次 kiai 卡顿。** 星幕喷泉的发射音在第一次触发时才在主线程逐样本合成 wav，再 base64、`atob`、解码（`src/audio/starFountainSoundOutput.ts:59-79`、`src/skin/audio/wavSynth.ts:67-176`）；输出对象每局新建（`src/screens/fountain/KiaiGameplayFountains.ts:61`），所以每局都付一次。改成整个应用只合成、解码一次（模块级缓存，按 `AudioContext` 区分），并在加载页（PlayerLoader）阶段预热。官方发射音是皮肤样本，在 `load()` 里建好（`osu.Game/Screens/Menu/StarFountainSounds.cs:26-32`）。

**Acceptance criteria:**
- [ ] 1：游玩中命中帧上 `getComputedStyle` 不再被 `hoverWatch` 调用（用打桩计数的用例，先红）；暂停菜单、恢复门、失败层上的悬停反馈不变（274、327 的悬停用例全过）。
- [ ] 2：连击变化时不调用 `getComputedStyle`（打桩计数，先红）；连续增、断连、动画中途再增三种情形逐帧采样缩放曲线，和改前一致。
- [ ] 3：同一页面连开两局，第二局第一次进 kiai 不再合成 wav（计数，先红）；第一局第一次进 kiai 的那一帧，远端不开 tracing 的读数低于一个 60 Hz 周期的 2 倍；发射音照常响。
- [ ] 成本：mania 7K 和 taiko 密集合成谱，远端成对测量命中帧主线程均值，改前改后写进报告。
- [ ] 回归：悬停、连击计数、kiai 喷泉相关 spec。

## Comments

- 2026-11-25 leader 关票：并入集成分支 `8730591cd`。第二轮：327 C 的偶发按方案 A 修在 hoverWatch 的 tick 路径（受限在脱流、整棵不可点祖先里的动画判为不动，口径同 mutation 路径；同一 tick 内按元素 memo 样式读），单测先红并有变异记录；喷泉音预热挪进加载页空闲回调（成对 ×10：首个长帧中位数 133 → 83 ms，247-2 的 ≥200 ms 长帧另有来源）；kiai 计数主断言补了改前红日志；伪元素口径统一为先判 pseudo；274 加标记根自身属性变化仍报。sonnet 审查两轮，小改后通过。远端：本段 spec 与回归 9 个文件、光标 6 个文件、leader 补跑 13 个受影响 spec（`leader-343-rest13`，76 过）。真实 DOM 上 327 C ×20 由 342 合入时补。

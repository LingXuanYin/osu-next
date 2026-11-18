# 235：界面音效预合成仍在主线程，最长一片 23 ms，超时强制时会压住一帧

**Status:** ready-for-agent

**类别**：bug（性能） · **区域**：界面音效预合成
**来源**：232（c-presynth，2026-11-18）范围外发现，见 `close-2026-11-14/c-presynth.md`。

## 现象

232 的 `src/audio/ui/uiSamplePrewarm.ts` 在主线程空闲回调里逐个合成样本（`src/skin/audio/wavSynth.ts:76` 的 `synthSoundSamples` 是一次性同步循环）。98 片合计约 272–311 ms，远端最长一片 `pauseLoop` 22.9 ms、另一片 18.8 ms。主菜单一直在动画时空闲期很短，超时 200 ms 的强制分支会在帧中间跑完一整片，可能掉帧（未测）。

## Agent Brief

**Category:** bug
**Summary:** 预合成的计算挪进 Web Worker（本仓已有先例：`src/difficulty/workerClient.ts`、`src/modes/catch/argonAtlasBake.ts` 的 `new Worker(new URL(...), { type: 'module' })`），结果用可转移的 `ArrayBuffer` 回主线程写进 232 的共享缓存；主线程只做入缓存。Worker 不可用或出错时退回 232 现有的空闲回调做法。播放时缓存未命中的同步合成路径保持不变。合成参数与输出逐样本不变。
**Acceptance criteria:**
- [ ] 单测：Worker 路径与同步路径的输出逐样本相等；Worker 失败时退回空闲回调路径。
- [ ] 浏览器读数（远端）：预合成期间主线程上属于预合成的单片都不超过 4 ms（用 232 的 begin/end 标记或 Long Tasks），先红是 232 现状。
- [ ] 232、44a–44f、230、05f 远端全绿；`vite build` 产物里 Worker 正常加载；`npm run check` 退出 0。

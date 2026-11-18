# 235：界面音效预合成仍在主线程，最长一片 23 ms，超时强制时会压住一帧

**Status:** done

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

## Comments

- 2026-11-18 leader 关票：并入集成分支 `6925d634`。c-synthworker 做完，并入 6925d634（check 9836/9836）。预合成挪进 Worker，主线程单片最长 0.50 ms（原 18.8–19.9），合计 2.4 ms（原 272）；Worker 失败退回 232 的空闲回调。Worker 加载成功却永不回消息时不补救：此时播放走原有的缓存未命中同步合成，功能不受影响，leader 判不需要看门狗。报告 close-2026-11-14/c-synthworker.md。

# c-synthworker：235（界面音效预合成挪进 Web Worker）

分支 `impl/c-synthworker`，基于集成分支 `cc9cfef3`，末次并入集成分支 `3534122e`（无冲突，该批改动在 `src/shell`、`tests/234*`、报告，与 `src/audio/ui/` 无重叠）。提交：`f8f14998`（端到端用例，先红）、`895eba9b`（实现 + 单测）、并入提交与本报告。

## 核对

票面说法成立：`uiSamplePrewarm.ts` 在主线程空闲回调里逐片合成，`src/skin/audio/wavSynth.ts:76` 的 `synthSoundSamples` 是同步循环，远端最长一片 `pauseLoop`。Worker 先例（`difficulty/workerClient.ts`、`modes/catch/argonAtlasBake.ts` + `argonAtlasWorker.ts`）写法照搬：`new Worker(new URL(..), { type: 'module' })`、`globalThis` 显式形状、`typeof Worker === 'undefined'` 时不加载。`wavSynth.ts` 没改（不需要新导出，`synthSoundSamples` 本来就导出）。

## 设计

- `uiSynthWorkerCore.ts`：协议（请求 `{ids}`，响应每个样本一条 `{id, ok, buffer | error}`）与 `runUiSynthRequest`（`synthSoundSamples(uiSampleSpec(id))`，`.buffer` 转移）。线程入口 `uiSynthWorker.ts` 只是转发；单测的假 Worker 跑的是同一个 `runUiSynthRequest`。
- `uiSamplePrewarm.ts`：`startUiSamplePrewarm` 先试 `deps.createWorker()`，一次请求交出整队（去重、跳过已在缓存里的，`PREWARM_FIRST` 仍排最前）。主线程每收到一条：缓存里已有（期间被播放同步合成过）则丢弃，否则打 begin 标记、`cache.put(id, new Int16Array(buffer))`、打 end 标记。全部送达后 terminate、发 done 标记。
- 退回：`createWorker` 返回 null / 抛错 / `postMessage` 抛错、运行中 `error` / `messageerror`，都 terminate 坏 Worker 并退回 232 原来的空闲回调路径（已送达的保留，只补没送达的）。Worker 里单个样本抛错只报出去，不拦后面。
- 新增 `PREWARM_MARKS.mode`（detail `worker` / `idle`），让 trace 与用例能看出走了哪条路。
- `uiSamples.ts`：缓存加 `put`（已有则保持原来那段）。播放时未命中的同步合成路径与合成参数不变。
- `vite build`：产物里有 `assets/uiSynthWorker-*.js`（5.79 kB）。

## 先红

- 单测：`uiSamplePrewarm.test.mts` 新增 9 条 Worker 相关用例，未实现时 7 条红（`c-synthworker/unit-red.txt`；另两条「没有 Worker / createWorker 抛错」在旧代码上本来就走空闲路径，作为不变量保留）。
- 端到端：`tests/235-ui-samples-presynth-worker.spec.ts` 在 `f8f14998`（只有用例，232 的实现）远端红：`主线程上预合成的单片最长 19.90 ms（pauseLoop），超过 4 ms`（`c-synthworker/red-remote-*`）。

## 改后

- 远端（`895eba9b`，RTX 4090 D）：同一用例绿，98 片，首片起到完成 221 ms，切片合计 2.40 ms，最长 0.50 ms（`resultsStatsPopOut`）；232 用例读数：切片合计 2.5 ms，最长 0.20 ms（232 现状：合计 272 ms，最长 18.8 ms）。模式标记最后一个是 `worker`，没有退回。
- 受影响面（清单 `c-synthworker/rq-list-green.txt`，21 份）：235、232、44a–44f、230、05f，加 87、123、32c、05d、117、124、140、182-toolbar-clock、213、218、41。远端三块 rc=0：124 + 65 + 22 = 211 passed，0 failed（`c-synthworker/green-remote-*`）。
- 本机 `npm run check` 退出 0（并入 `3534122e` 之后）：单测 9836 pass / 0 fail，`test:tools` 9/9（`c-synthworker/check-tail.txt`）。
- 没有 `.svelte` / CSS 改动，不需要 impeccable 与截图；没有跑本机浏览器 e2e，浏览器读数全部来自远端。

## 说明

- 单片 4 ms 判据量的是主线程上属于预合成的那一段（begin/end 标记之间）。Worker 自己的合成时间不在主线程，不在标记里；每条结果的消息派发是单独的小任务，本读数没有单独拆出它的开销（合计 2.4 ms / 98 片）。
- 没有加看门狗：Worker 加载成功却永不回消息的情况不处理（没有现象，加了反而多一条定时器路径）。真实加载失败（404 / CSP）走 `error` 事件退回。

## 范围外发现

无。

# c-tex141：220（141「归还后纹理源」在 213 之后偶发红）

分支 `impl/c-tex141`。一张票：220。证据在 `c-tex141/220/`。

## 结论

**是测量时机，不是泄漏。** 213 把游玩屏卸载的重活（渲染器、喷泉、场景、入场层、Pixi 应用归还）排进空闲队列（`src/engine/deferredDisposal.ts`），结算页刚露面时队列里常还排着 2–5 步，141 在那一刻读 `managedTextures`，读到的是「销毁做到一半」的数：同一套操作下 7 / 18 / 20 / 21 都出现。队列排空后读，30 局全是 7。

## 核对（票面说法对着当前代码）

- 票面「213 把重活移进空闲队列，`acquirePixiApp` 取应用前 flush」：对（`deferredDisposal.ts` 的 `defer` / `flush`，`PixiApp.ts:257-264`，`Gameplay.svelte` 卸载里 `deferDisposal(heavySteps)`；218 之后谱面皮肤层是同步清，不在队列里，队列是 renderer / fountains / scene / entryLayers / pixiApp 五步）。
- 141 的 `after` 读数点：结算页 `toBeVisible` 之后立刻读，canvas 已同步摘出（`detach()`），但纹理源还没销毁。

## 诊断（远端 RTX 4090 D，`c-tex141-diag-1`，提交 `d6a0c104`，临时分支 `tmp/c-tex141-diag`）

只读仪器：`window.__owPendingDisposals()`（队列长度）。临时 spec `tests/c-tex141-diag.spec.ts`（只在临时分支）连打 10 局 osu，每局在结算页露面时读队列长度与纹理源（`afterAtResults`），再等队列为 0 读一次（`afterDrained`），再等 2 s 读一次。3 遍 × 10 局 = 30 局，原始读数见 `c-tex141/220/diag-remote-3x10.txt`。

- 游玩中（`during`）：每遍第 1 局 28，其余 27 局全是 27，不增长。
- 结算页露面时（`afterAtResults`）：30 局里 14 局读到 18–21（队列非空，2–5 项）、14 局队列已空读到 7、2 局队列非空但恰好已做到 7。
- 排空后（`afterDrained`）与再等 2 s（`afterPlus2s`）：30 局全是 7；排空耗时 14–607 ms（第 1 局最长，随后多数 20–200 ms）。
- 没有单调增长；没有 GC 之类的慢变化（排空后 2 s 不变）。

141 原版本同负载 ×10（`c-tex141-base-1`，提交 `d6a0c104`，判据未改）：**4 failed / 6 passed**，4 条都是 `归还后纹理源：第 3 局 20、第 2 局 7`（`c-tex141-base-1-1.log`）。

## 改动

- `src/engine/deferredDisposal.ts`：模块加载时把 `pendingDisposals` 挂到 `window.__owPendingDisposals`（只读，同 `__owGameplayTrackTimeMs` 等测试钩子的做法）。行为不变。
- `tests/141-pixi-app-reuse.spec.ts`：结算页露面后，先同步断言游玩画布已移出 DOM（它不靠队列），再 `waitForFunction(__owPendingDisposals() === 0)`（有超时，没有固定延时；钩子缺失时 `undefined === 0` 为假，会超时红，不会静默放过）再读纹理源。判据没放宽（仍是第 3 局不多于第 2 局，容差 0）。

这张票的修法是测试读数时机，没有产品行为改动，所以没有「先红后绿」的单测，先红是下面的远端 ×10。

## 先红 / 改后（远端，同负载并行）

| 提交 | 内容 | 结果 |
| --- | --- | --- |
| `d6a0c104` | 141 原判据 ×10（`c-tex141-base-1`） | 4 failed / 6 passed（20 > 7） |
| `bd42bb7c` | 改后 141 ×10（`c-tex141-green-1`） | 10 passed |
| `2b35a64c` | 人为泄漏（跳过 `scene.dispose`，临时分支 `tmp/c-tex141-leak`）+ 改后 141 ×3（`c-tex141-leak-1`） | 3 failed：`游玩中纹理源：第 3 局 29、第 2 局 28` |
| `f1592d3b` | 同上、去掉游玩中那条断言，单看归还后（`c-tex141-leak-2`） | 3 failed：`归还后纹理源：第 3 局 10、第 2 局 9` |

新判据仍抓得到真泄漏：每局漏一张纹理，游玩中和排空后的「归还后」两条各自都能单独变红。

## 回归

- `npm run check` 退出 0（末 20 行 `c-tex141/220/check-tail.txt`）。
- 远端 `c-tex141-reg-1`（`bd42bb7c`，16d、213、21b-1、21b-2、36c、gameplay-osu-pooling）：64 passed、1 skipped（21b-2 一条既有 skip）、1 failed。失败是 36c 用例 9a，现场是 `ENOSPC: no space left on device`（远端槽位磁盘写满，`reg-1-remote.txt`），不是用例判据。
- 之后远端 36c 单跑（`reg-2` / `reg-3` / `reg-4`）读数不可信：`reg-2` 11 failed（浏览器 `Target crashed` / `launch ... closed`）、`reg-3` 开头就 ENOSPC、`reg-4` 的 4 条红都是读像素读到 0（`G：期望 77.0 ± 8，实测 0.0`、`σ=0 对官方仿真 RMS 180`），另有几次 `GPU 探针 rc=1：不是 NVIDIA WebGL`。远端槽位的磁盘与 GPU 状态在这段时间不稳，交 leader。
- 36c 用例 5（Overlay 精灵压在命中圈之上，`tests/36c-gameplay-framebuffer.spec.ts:151`）在集成分支 `739c39a0` 上本来就红：远端 `c-tex141-reg-base-3` 同一条同样 `G：期望 77.0 ± 8，实测 0.0`（`36c-case5-baseline-red-remote.txt`）；本机 `--gpu` 读到 153，也红。与 220 无关，范围外发现。
- 本机 `node tools/local/e2e.mjs c-tex141 42870 --gpu tests/36c-gameplay-framebuffer.spec.ts tests/141-pixi-app-reuse.spec.ts tests/213-gameplay-teardown.spec.ts`：19 passed、1 failed（只有 36c 用例 5，同上）；141 与 213 的 3 条全绿（`local-36c-141-213.txt`）。
- 并入最新集成分支（`d45ddb3d`，其中 217 把 141 的 canvas 判据改成 `expectGameplayCanvasDetached`，冲突处保留它的语义，我的读数时机等待放在它之后）得 `21903a9e`；`npm run check` 退出 0（9769 个单测，`check-tail.txt` 是并入后的）。
- 并入后远端 141 ×10：`green-2` 7 passed / **3 failed**（都是 `osu-2：Pixi 应用整页只初始化一次 Expected 1 Received 2`，`merged-green-2-remote-3-inits-red.txt`）；紧接着同提交同时开两份 `green-3` / `green-4`：各 10 passed。同一时段集成分支 `d45ddb3d` 的 ×10（`base-aea0a1fc-x10-remote.txt`，旧判据）只有纹理红（3 条，18 / 20 > 7），没有 inits 红。**inits = 2 没有查出原因**：它是「取应用时池里的槽被借着 / 在建 / 上下文丢失」才会另建（`PixiApp.ts` `acquire`），与纹理读数无关；我的改动在 `acquire` 之前只多等了队列排空；该时段远端槽位在别处也有 ENOSPC / GPU 探针 失败 / 读像素读到 0，疑似环境；没有复现，也没有证据排除。留给 leader 的观察项。
- 受影响面：`deferredDisposal.ts` 只多一行 window 钩子；141 一个 spec。远端存量 16d / 213 / 21b-1 / 21b-2 / gameplay-osu-pooling 全绿（reg-1）。

## 没改的

- `acquirePixiApp` 的 flush 与 `deferredDisposal.ts` 的队列语义没动。真泄漏不存在，所以没有归还 / 卸载上的修改。
- 没有 `.svelte` / CSS 改动，没有用户看得见的界面改动，不跑 impeccable、不截图。

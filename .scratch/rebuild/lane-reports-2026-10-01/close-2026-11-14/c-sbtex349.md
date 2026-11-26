# c-sbtex349：故事板与背景纹理首次使用的卡顿（349）

分支 `impl/c-sbtex349`。收尾提交 `c1096bef5`，本报告所在的提交是这个分支的最后一个。未推送，票面 Status 未改，无署名行。

## 收尾补充（2026-11-26）

- **偏差（leader 已接受）：** 实验臂超标的残留。故事板 10/31 遍有超标臂（基线 15/15），背景 3/8（基线 2/8，超标都在「休息段开始 9000」）。leader 裁定：本票的原因已消除，残留另开。
- **内存：** ImageBitmap 在 `dispose()` 关闭它之前一直持有，所以每张图在 CPU 侧保留一份 w×h×4 的副本，4096² 的图约 64 MB（估算，未实测）。旧的 `<img>` 解码结果由浏览器管理，可以被回收（浏览器行为，本段没有测）。位置：`src/engine/backdrop/imageTexture.ts` 的 `dispose`。
- **已知延迟（另开处理，本票不改）：** 预载并发上限是 4（`src/engine/storyboardStage/textureCache.ts:82`），每个预载工作者要等纹理上传完成才让出槽位（同文件 `:191`），所以加载期在上传队列里的预载纹理最多约 4 张；队列本身没有上限。队列不超过 4 张时，每帧上传目标是 1–2 张（`src/engine/backdrop/textureUploadQueue.ts:66`）。冷 sb-cc 的装配点比基线晚 227 ms（测得）；代码上这段等待的可能来源是上面的槽位机理，没有单独验证。

## 分支与提交

- 分支 impl/c-sbtex349。收尾提交 c1096bef5，它之前是 leader 的 37c4cc1e4，再之前的 HEAD 是 <pruned>。
- 被测代码：受影响面 38 个 spec 文件加 349 像素 spec，共 355 个用例，钉在 7892e1070（当时全过）。之后的改动：leader 的 37c4cc1e4（探针门控 OW_HITCH_PROBE，source-map-js 懒加载），以及收尾提交 c1096bef5。
- c1096bef5 上只重跑了两个 spec（349 像素、gameplay-four-modes）和 npm run check，355 个用例没有在它上面重跑。
- 收尾改动（c1096bef5）：`src/engine/PixiApp.ts` 的像素对照模块改为钩子内动态 import，池销毁的应用若是 `latestApplication` 就清掉引用；`src/screens/Gameplay.svelte` 的背景预载挂 catch，出错记 console.error，装配照常进行；`tests/349-storyboard-bitmap-pixels.spec.ts` 补两条断言（PNG 带 iCCP；p3.png 的色彩转换反例与旧路径不一致）。
- 实现 94caf0e60；先红的测试与像素对照 197d649c5；探针修正 fab692197；并入集成分支 448ecddb6 的合并 7892e1070；证据 <pruned>、<pruned>、<pruned>、<pruned>、<pruned>、<pruned>、<pruned>、<pruned>、<pruned>。

## 代码文件（相对集成分支 448ecddb6）
- M src/engine/PixiApp.ts（readback 钩子，362 行附近）
- M src/engine/backdrop/imageTexture.ts
- A src/engine/backdrop/textureReadback.ts（仅测试用）
- A src/engine/backdrop/textureUploadQueue.ts
- A src/engine/backdrop/textureUploadQueue.test.mts
- M src/engine/storyboardStage/GameplayScene.ts
- M src/engine/storyboardStage/textureCache.ts
- A src/engine/storyboardStage/textureCache.upload.test.mts
- M src/screens/Gameplay.svelte
- A tests/349-storyboard-bitmap-pixels.spec.ts
- A tests/zz-hitch.spec.ts（探针；37c4cc1e4 起由 OW_HITCH_PROBE 门控）

## 红到绿
- textureUploadQueue.test.mts：197d649c5 先红后绿，8 个用例。textureCache.upload.test.mts：门控与 dispose 取消排队。
- 349-storyboard-bitmap-pixels.spec.ts：红时 productionResource 为 HTMLImageElement（red-349-pixels.json），绿时为 ImageBitmap（green1、green、m52 三份）。

## 验证记录（远端，tag 与通过数）
- c1096bef5（收尾）：`tests/349-storyboard-bitmap-pixels.spec.ts`，tag c-sbtex349-fix1-pix，1 过 0 失败；pixel JSON 里 hasIccp 为真，p3.png 的 controlColorSpaceNone mismatch 为 12288（同一数值见 green-349-pixels.json）。`tests/gameplay-four-modes.spec.ts`，tag c-sbtex349-fix1-gm，4 过 0 失败。
- c1096bef5：`npm run check` 的 CHECK_EXIT=0，在 `.tmp/check-lock` 锁下（日志 `.tmp/c-sbtex349-check5.log`）。
- c1096bef5：本机 `vite build` 通过；`controlColorSpaceNone` 只出现在 `assets/textureReadback-*.js` 里，入口 `assets/index-*.js` 不含它。
- 7892e1070 重跑：c-sbtex349-m52-A 152 过，c-sbtex349-m52-B 203 过，0 失败。受影响面清单 affected-list.txt（38 个文件，354 个用例）。
- 7892e1070 探针：c-sbtex349-merge、merge2、abpost1、abpost2、abmerge3、bfm。基线（448ecddb6 加探针，临时提交 42094725）：c-sbtex349-up2、abbase3、bfb。
- check（前一次）：.tmp/c-sbtex349-check4.log，HEAD <pruned>，CHECK_EXIT=0，在锁下。

## 偏差细项
- 故事板：7892e1070 为 sb-cc 2/14、sb-ct 7/14、sb-ll 1/2、sb-t 0/1；基线 6/6、6/6、2/2、1/1。
- 背景（不断言）：7892e1070 为 b-cc 1/2、b-ct 1/2、b-dd 1/2、b-ll 0/2；基线 1/2、0/2、1/2、0/2。
- 无上传残留：7892e1070 15 个超标臂里 14 个；基线 sb 72 个里 3 个（150、183.4、116.7 ms），b 2 个（66.7 ms）。
- 1449.9 ms 帧（abpost2 的 sb-ct p2，7892e1070）：GPU 主线程 CrGpuMain 墙钟 1449.8 ms，其下 GpuChannel::ExecuteDeferredRequest 1404.8 ms；渲染主线程 RunTask 23.0 ms；LoAF 阻塞 0。
- 1876.2 ms 单次上传（abpre2 的 sb-ct p2，fab692197）：渲染与 GPU 主线程的 RunTask 在窗口内几乎整段忙碌（1875.8、1876.1 ms），计算与同步等待分不开。

## 证据目录
- .scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-sbtex349/
  - probe-and-pixel-results.txt：前 21 行是各批次原始记录；第 22 行起为增补，结论以增补为准。
  - arm-miss-ab.json、arm-stall-split.json、loading-before-after.json、stall-frame-trace.json、upload-budget-by-group-flow.json、affected-52187046a-summary.json、flake-checks.json、affected-list.txt、red-349-pixels.json、green1-349-pixels.json、green-349-pixels.json。
- 可复现的汇总脚本为 .tmp/c-sbtex349-evid3.tmp.mjs 与 .tmp/c-sbtex349-evid4.tmp.mjs（未提交）；其余一次性核对脚本已删，数字已写入增补。
- 收尾的 check 日志为 .tmp/c-sbtex349-check5.log（c1096bef5）；远端收尾运行的产物没有入库，tag 见上。

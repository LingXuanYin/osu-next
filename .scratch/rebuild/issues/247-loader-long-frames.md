# 247：过渡屏期间有 300–617 ms 的长帧（加载圈和 logo 停顿）

**Status:** done

**类别**：bug（性能，原因未明） · **区域**：过渡屏（PlayerLoader）
**来源**：243（c-start，2026-11-19）范围外发现，见 `close-2026-11-14/c-start.md` 与 `c-start/243/`。

## 现象

远端冷启动从选歌页进游玩，过渡屏期间有 300–617 ms 的长帧，243 改前改后同量级。读数记在 `tests/243-gameplay-start-frames.spec.ts` 的 `loaderMaxMs`。这段时间里过渡屏的加载圈、logo 和元数据面板动画会停住。官方 PlayerLoader 在后台线程加载 Player，前台动画不停。

## Agent Brief

**Category:** bug
**Summary:** 逐线程归因过渡屏期间的长帧，用 231 的 GPU 进程读法（`close-2026-11-14/c-logotrace/tools/`）加上 Long Tasks / LoAF。常见来源有：
- 谱面解析、难度计算、音频解码是否在主线程；
- Pixi 应用与纹理图集的初始化；
- 皮肤贴图生成；
- Svelte 大块挂载。

按原因把成本挪进 Worker，或分片到多帧；本仓已有 Worker 先例：`oszOffThread.ts`、`difficulty/workerClient.ts`、`argonAtlasBake.ts`。不改加载语义与放行时机，即官方 PlayerLoader 的 ready 条件。先红：过渡屏期间的最长帧，判据依据远端改前读数，写进报告。
**Acceptance criteria:**
- [ ] 报告给出长帧的逐项归因。
- [ ] 先红用例改前远端红、改后 ×5 绿；16b 系、16d、141、213、243、36c 远端全绿；`npm run check` 退出 0。

## Comments

- 2026-11-19 leader 关票：并入集成分支 `fd896532`。报告 close-2026-11-14/c-loader.md。过渡屏最长帧从 466–533 ms 降到 183–333 ms，点击到起播从 3.1–3.5 s 降到约 1.0 s。先红改前远端 10/10 红，改后 ×5 绿。代价是冷启动片头晚起约 1.7 s，期间黑屏；照官方 Loader 片头等着色器的做法接受，官方的等待加载圈另开 265。复查 N1 剩 1/6，开 266；logo 可视化每帧自算 DFT，开 267；开始那一帧的强制布局，开 268；过渡屏首次光栅程序首编与 HUD 预热掉帧，并入 260。本机 140 B 暖档门槛余量很薄（读到 103 ms，门槛 < 100），记在报告里。

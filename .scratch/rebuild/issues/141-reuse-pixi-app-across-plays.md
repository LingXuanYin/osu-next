# 141：每局新建 Pixi 应用，着色器每局重编（官方启动时预编译一次）

**Status:** needs-triage

**类别建议**：bug（流畅度 parity） · **区域**：游玩 / 渲染基建
**来源**：124（c-ux-perf，2026-11-17）实现方报告，见 `close-2026-11-14/c-ux-perf.md`。

## 现象

- **远端测得**：每个 WebGL 上下文第一个程序编译要 155–220 ms，同一上下文里后面的程序约 16 ms。即使着色器源码相同，也不会跨上下文复用。探针结果在 c-ux-perf 证据目录的 `remote/probe1`。
- **本仓**：每局都新建一个 Pixi 应用（`src/screens/Gameplay.svelte` 里 `createPixiApp` 那一处），所以每进一局都要再付一次这笔编译时间。
- **官方**：启动时预编译一次，见 `osu.Game/Screens/Loader.cs:117-144` 的 `ShaderPrecompiler`。

## 分诊时要定

- 是否跨局复用同一个 Pixi 应用和 WebGL 上下文，在游玩屏卸载时只清空舞台。要一并考虑：上下文丢失后怎么恢复、纹理怎么回收、不同模式之间如何切换渲染器。

# 125：片头 logo_2 时缺官方的全屏加色闪光（GameWideFlash）

**Status:** needs-triage

**类别建议**：enhancement（观感 parity，官方有、本仓没有） · **区域**：片头
**来源**：119（c-ux-intro，2026-11-16）实现方回报的范围外发现

## 现象

- **官方**：片头 logo_2 那一刻全屏白色加色闪光，1000 ms 内以 Out 缓动淡出。见 pinned-b11b274d `osu.Game/Screens/Menu/IntroTriangles.cs` logo_2 段的 `game.Add(new GameWideFlash())`，类定义在同一文件。
- **本仓**：片头结束时没有这一闪。审计 A7 的 JSON 里 `flash` 字段是 null（`.tmp/audit-2026-11-16/A/`）。

A-13 只列了节奏，没有提到这一闪，所以 119 没有做。

## 分诊时要定

- 归片头模块 `src/screens/menu/Intro.svelte`。时序直接照官方类写。
- 先等 117 并入再派，117 也会改 `src/screens/menu/**`。

# 103：失败演出的高低通整局串在音乐通路上，停在非恒等截止

**Status:** needs-triage

**类别建议**：bug · **区域**：游玩音频（失败演出）
**来源**：收尾批次段 c-audio（63，2026-11-16）实现方回报

## 现象

`src/screens/Gameplay.svelte:2631-2637`（5f154c98 上的行号）：失败演出用的低通停在 sampleRate/2−1（44.1 kHz 下 22049），高通停在 1 Hz，整局都接在音乐通路上。c-audio 的离线逐样本探针（远端 Chromium 149）显示静态 22049 不恒等，与输入的最大差为 0.0053。

官方 pinned-b11b274d：`FailAnimationContainer.cs:88-89`（`ReplayFailIndicator.cs:65` 同理）在 22049 / 1 时，按 `AudioFilter.cs:87-103` 处于摘除状态，到 `:125-126` 往下扫时才挂上。

建议做法与 63 一样：不生效时停在恒等截止（低通 sr/2、高通 0），扫频夹到 0.45×sr。

## 同批相关（分诊时一并定）

1. `tests/16b-loader-audio.spec.ts:166-167` 断言挂接时第一次赋的值是 22049 / 1。现在进场曲线在同一段同步代码里马上把它盖住，听不出来；以后挂接和排程一旦拆开，22049 就会停在参数上。
2. 载入屏扫频的挂接与放行、duck 第一次建链，仍然是断开后重接，负载下仍可能漏掉一个渲染量子。63 的 E9 只覆盖 duck 的开关，这一段没有量过。

## 证据

- c-audio 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-audio.md`「范围外发现」1、3、4。
- 恒等探针 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-audio/63/identity-probe-remote-640361cb.txt`。

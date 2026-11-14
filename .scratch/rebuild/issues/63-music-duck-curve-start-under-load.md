# 63：音乐压低 / 滤波的曲线起点取主线程读到的 currentTime，负载下偏晚，开关确认框时出现突跳

**Status:** needs-triage

**类别建议**：bug · **区域**：音频
**来源**：收尾批次段 c-ins1（2026-11-14，55 (d) 取证）

## 现象

`tests/28b-2-music-duck.spec.ts:486`（E9「开关确认框无突跳」）的仪器修好以后（采样按 playbackTime 检查连续性，只在连续样本之间算相邻差），16 个忙等进程下 ×5 仍红 1 次：3.52 倍，0.0397 对上限 0.0339。突跳出现在连续样本之内，指向产品。

## 证据

- `src/audio/musicDuck.ts` 的 `volumeTo` / `cutoffTo` 用主线程读到的 `ctx.currentTime` 作参数曲线的起点。负载下主线程读数晚于音频线程实际位置，曲线从「过去」开始排，起点处跳一下。
- 变异副本里给起点加 50 ms 前置量：负载下比基线 1.07–1.79 倍；不加是 2.30–2.96 倍。读数在 c-ins1 证据 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-ins1/55/`（`e9-*-forensic-8-runs.txt`）。
- `src/audio/trackFilters.ts` 的 `scheduleExit` 用同一做法，没查。
- 官方对照：BASS 的音量 / 滤波过渡在音频线程上推进，没有这种起点滞后。

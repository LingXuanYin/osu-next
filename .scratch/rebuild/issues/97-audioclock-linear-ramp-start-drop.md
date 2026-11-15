# 97：实况失败演出的变速线性斜坡可能同样丢起点值（72 的同类）；failSequencer 注释过时

**Status:** needs-triage

**类别建议**：bug（待取证） · **区域**：音频 / 失败演出
**来源**：收尾批次段 c-play3（2026-11-15，72）实现方回报

## 现象

1. 72 查到：`AudioBufferSourceNode.playbackRate`（k-rate）上同一时刻的 `setValueAtTime + setTargetAtTime`，偶发丢掉起点值，曲线从旧值 1.0 起算（微基准 13/310 次）。72 把回放失败的衰减段改成 `exponentialRampToValueAtTime`，指数斜坡不丢。
   `AudioClock.rampFrequencyTo`（实况失败演出用的线性斜坡）也是 k-rate `playbackRate` 上的「`setValueAtTime` + 斜坡」一对事件；微基准只测了 `setTargetAtTime` 会丢、指数斜坡不丢，线性斜坡没测。21d-2 目前没有超限，但没有证据说它不会丢。分诊时先补线性斜坡的微基准再定。
2. `src/replay/failSequencer.ts:15`、`:62-63` 的注释仍说低通每帧跟随或按墙钟折线；72 之后只在扫频已走完时才落 300 Hz。只是注释。

## 证据

- c-play3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-play3.md` 的 72 一节与「范围外的发现」1、2；微基准在 `c-play3/72/`。

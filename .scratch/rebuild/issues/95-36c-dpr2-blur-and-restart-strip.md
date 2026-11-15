# 95：36c 两处远端红——DPR 2 模糊 σ 偏差越阈值、重开后 key strip 读到全黑

**Status:** needs-triage

**类别建议**：bug（待分清仿真模型 / 阈值 / 读法） · **区域**：游玩画布帧缓冲测试
**来源**：收尾批次段 c-set3（2026-11-15）实现方回报

## 现象

1. `tests/36c-gameplay-framebuffer.spec.ts:239`：DPR 2、σ = 5 时最大偏差 17.7，阈值 12。远端稳定红，c-set3 动手前的基点上就红。要分清是用例里的官方管线仿真模型不对，还是阈值不适合 DPR 2，还是产品模糊真的偏了。仿真依据见该用例头注释（c-set3 未逐行核对）。
2. `tests/36c-gameplay-framebuffer.spec.ts:689-695`（用例 12 附近）：重开后读 key strip 前只等两帧，远端偶发读到 rgb(0,0,0)。c-set3 对照：基点 ×8 绿、它的分支 ×8 绿，判为单发抖动，原因没用诊断钩子证实。若要根治，应改等重开后第一次 `resize()` 完成的信号（文件头注释记的 2b 回归：`layoutCanvasSize` 初值 960×540）。

c-menu2 段（2026-11-16）对照：36c 读到全黑的偶发在基线上同样多（基线 ×6 红 3 次，它的分支 ×6 红 1 次）；36c:117 用例 4 基线 ×10 红 1 次。

### leader 追加（2026-11-16，c-play5 报回）

- 36c 用例 7（DPR 2，`tests/36c-gameplay-framebuffer.spec.ts:244`）在 49f 之前的基线 `25303743` 上同样红，报错相同。16d :433 在这个基线上也红。

## 证据

- c-set3 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-set3.md`「旁支」；证据 `c-set3/remote-pair-base-36c.txt`。

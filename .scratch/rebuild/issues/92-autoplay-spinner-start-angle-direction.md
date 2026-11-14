# 92：autoplay 转盘的起始角、转向、坐标公式与官方不同（只影响回放光标画法）

**Status:** needs-triage

**类别建议**：bug（观感 parity） · **区域**：回放 / autoplay
**来源**：收尾批次段 c-replay（2026-11-15，67）实现方回报

## 现象

67 的票面说 autoplay 转盘「转向、起始角已照官方」，c-replay 核对后认为不成立：

- 本仓 `src/replay/autoplay/osu.ts:127`：起始角恒为 0，转向恒为正，位置公式是 `(sin, cos)`。
- 官方 pinned-b11b274d `osu.Game.Rulesets.Osu/Replays/OsuAutoGenerator.cs:149-228`：按前一帧光标位置取切线方向定起点与转向（±1）；`:366` 位置公式是 `(cos, sin)`；步长走 `GetFrameDelay`（`osu.Game/Rulesets/Replays/AutoGenerator` 一侧，`OsuAutoGeneratorBase.cs:80`）。

67 已把角速度改成官方的 0.05 rad/ms，夹具 12 组的判定、bonus 数、总分、rank 逐位不变；起点和转向不影响判定与分数，只影响 autoplay / 回放里光标在转盘上的画法（从哪里开始转、顺时针还是逆时针）。

## 证据

- c-replay 报告 `.scratch/rebuild/lane-reports-2026-10-01/close-2026-11-14/c-replay.md`「范围外发现」。

# 323：结算页统计图高度对齐官方（直方图 80u、热力图 300u → 250）

**Status:** needs-triage

**类别**：enhancement（观感 parity） · **区域**：结算页统计
**来源**：2026-11-22，c-results303 交付时的范围外发现。

## 现象

- 官方 osu 模式的两张统计图，Timing Distribution 和 Accuracy Heatmap，都是 `Height = 250`（`OsuRuleset.cs:341`、`:346`，pinned-b11b274d）。
- 本仓直方图是 80u，热力图是 300u（`src/screens/Results.svelte:881` 附近，注释写明这是本仓自己的取值）。
- 票 43（`.scratch/rebuild/issues/43-wide-layout-parity.md:88`）当时保留了 300。

## 待定

1. 303 把统计区改成官方的展开面板以后，两张图的高度要不要照官方改成 250。
2. 其他模式（taiko、mania）对应的图要一起核。

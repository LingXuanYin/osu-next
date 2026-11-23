# 323：结算页统计图高度对齐官方（直方图 80u、热力图 300u → 250）

**Status:** done

**类别**：enhancement（观感 parity） · **区域**：结算页统计
**来源**：2026-11-22，c-results303 交付时的范围外发现。

## 现象

- 官方 osu 模式的两张统计图，Timing Distribution 和 Accuracy Heatmap，都是 `Height = 250`（`OsuRuleset.cs:341`、`:346`，pinned-b11b274d）。
- 本仓直方图是 80u，热力图是 300u（`src/screens/Results.svelte:881` 附近，注释写明这是本仓自己的取值）。
- 票 43（`.scratch/rebuild/issues/43-wide-layout-parity.md:88`）当时保留了 300。

## 待定

1. 303 把统计区改成官方的展开面板以后，两张图的高度要不要照官方改成 250。
2. 其他模式（taiko、mania）对应的图要一起核。

## Agent Brief（2026-11-24 leader 分诊）

**Category:** enhancement（观感 parity）
**Summary:** 结算页统计面板里的 Timing Distribution 和 Accuracy Heatmap，高度照官方改成 250 单位。

**官方（pinned-b11b274d）：**
- osu：`OsuRuleset.cs:341-344`（Timing Distribution）、`:346-349`（Accuracy Heatmap），都是 `Height = 250`。
- taiko：`TaikoRuleset.cs:269-272`，Timing Distribution `Height = 250`。
- mania：`ManiaRuleset.cs:414-417`，Timing Distribution `Height = 250`。
- catch：`CatchRuleset.cs:268` 起的统计里没有这两张图，本仓 catch 显示什么先核对，不要因为这张票新增图。

**本仓：** `src/screens/Results.svelte:1145`（直方图 80u）、`:1214`、`:1248`（热力图 300u）。票 43 当时保留 300，理由已被 303 的展开面板取代。

**要做：**
1. 三个模式的直方图和 osu 的热力图，高度都改成官方的 250，单位沿用本页的 `--u`（先核对官方这一层的缩放容器，和 46c 的裁定一致）。
2. 热力图保持正方形和官方的内容比例。官方图内部的布局如果依赖这个高度，一并核对。
3. 窄屏和矮屏下不能溢出或遮挡，统计面板的滚动行为照官方。

本票范围内，Desired behavior 没有逐条写出的细节（时长、缓动、层序、显隐条件、取值），以上面引用的官方类在 pinned-b11b274d 的实现为准；与官方不同的地方只限 brief 明写的已知偏离。

**已知偏离：** 无。

**Acceptance criteria:**
- [ ] osu、taiko、mania 的直方图和 osu 的热力图，在 1280×720、1920×1080 下实测高度等于 250 乘当前单位。
- [ ] 先红：上面的用例在当前代码上红。
- [ ] 窄屏（360×640）不溢出，统计面板可以滚动到底。
- [ ] 截图三轮，并且亲眼看过。
- [ ] 回归：结算页相关 spec（`303`、`46e`、`43` 系列等）。期望值要改的，写「原值 → 新值 + 理由」。

## Comments

- 2026-11-24 leader 关票：并入集成分支 `27d46fa89`。check 绿；远端 81980d11a 上 9 个 spec 63 过 2 跳过，323 3 过。审查通过，单位与官方屏幕层一致。官方直方图的 250 含 13 的轴行，本仓暂无轴行，随 336 补。

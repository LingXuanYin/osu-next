# 289：`43j-songselect-mods-panel.spec.ts:1364`（OPTIONS-DANGER）远端偶发红，`selectDifficulty` 等 `globalSettled` 超时

**Status:** needs-triage

**类别**：bug（测试稳定性，或产品回归，待定） · **区域**：选歌页全局选中 / 43j
**来源**：284（c-ssclick，2026-11-19）回归中发现，见 `close-2026-11-14/c-ssclick.md:36` 与 `c-ssclick/284/43j-*-summary.txt`。

## 现象

- 远端单跑 ×5：基线 `23f149ab` 红 3 次、绿 2 次；284 的分支 `<pruned>` 红 2 次、绿 3 次。两边一样不稳，不是 284 带进来的。
- 每次都红在 `selectDifficulty` 等 `globalSettled` 时超时。
- 287 刚查清 43m-c E8 的同类问题：防抖每帧最多计 `1000/fps`（官方 `SongSelect.cs:444-445`），选歌页的渲染长帧会把 300 ms 防抖拖长到墙钟 500 ms 以上（`close-2026-11-14/c-e8.md`）。这里的超时可能同源，尚未核实。

## 待定

1. 先二分：从哪个提交开始变得不稳。候选是 273（c-fpsmeter），它让防抖改读常驻帧率计。
2. 再看 helper 等 `globalSettled` 的超时，有没有算上「防抖按每帧封顶推进」这一层。

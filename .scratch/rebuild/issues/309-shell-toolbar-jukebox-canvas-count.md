# 309：`shell-toolbar-jukebox.spec.ts:394` 自 285 起稳定红（判据「选歌页没有任何 canvas」过时）

**Status:** done

**类别**：bug（测试判据过时） · **区域**：tests/shell-toolbar-jukebox
**来源**：2026-11-20，回归中发现。

## 现象

- 集成分支 `<pruned>` 上远端跑 10 次，10 次都红：页面上找到 2 个 canvas，判据期望 0 个。
- 最后一次绿是 `1c4c5948`。之后唯一新增 canvas 的改动是 285（`b488a090`）：logo 三角纹和频谱环各改成一个画布。
- 「这 2 个 canvas 正是 logo 的那两个」是推断，还没有逐个核实。

## Agent Brief

**Category:** bug
**Summary:**

1. 先逐个核实这 2 个 canvas 是什么。
2. 如果正是 285 引入的 logo 三角纹和频谱环画布：这是判据过时，把判据收窄到它原本要守的范围（例如只数 `[data-testid="toolbar"]` 内的 canvas）。用例原意不变，产品不动。
3. 如果是别的东西，停下来，在报告里写明。

**Acceptance criteria:**
- [ ] 报告写明这 2 个 canvas 各是什么。
- [ ] `shell-toolbar-jukebox.spec.ts:394` 远端跑 ×5 全绿。
- [ ] 判据收窄后仍能抓住原本要抓的回归：人为在工具栏里加一个 canvas，用例变红。


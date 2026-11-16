# 143：设置抽屉里的下拉菜单翻到触发器上方，左缘 −44 px（46i-dropdown:162 / :721 红）

**Status:** done

**类别**：bug（回归） · **区域**：设置抽屉
**来源**：140（c-perf3，2026-11-17）实现方报告，见 `close-2026-11-14/c-perf3.md`。

## 现象

- `46i-dropdown:162` 和 `:721` 在集成分支上是红的。
  - 在 `02de35d3` 上成对复跑 ×3：起点 5/6 红。
  - 140 的改动在这里 6/6 红，所以不是 140 引入的。
- 失败画面：下拉菜单翻到了触发器上方，左缘落在 −44 px。

## 怀疑

124 把设置推屏改成了 `transform`，带 transform 的祖先会成为 `position: fixed` 后代的包含块，下拉菜单的定位基准随之改变。未证实。

## Agent Brief

**Category:** bug
**Summary:** 二分找到引入提交；如果确是 transform 包含块的问题，把下拉菜单的定位改成不受祖先 transform 影响：挂到 transform 之外的层，或者按包含块换算坐标。翻转规则照官方 `OsuDropdown` / framework `Dropdown` 的菜单定位。
**Acceptance criteria:** `46i-dropdown` 全份在远端 ×5 全绿；`npm run check` 退出 0。

## Comments

- 2026-11-17 leader 关票：并入集成分支 `6c8a1fba`。报告 `close-2026-11-14/c-dropdown.md`。根因是抽屉滑入途中下拉菜单停在原地，由 124 的预挂载引入，不是 transform 包含块。官方菜单作为子 drawable 跟随这一点，实现方没能逐行核对源码，依据的是行为证据。

# 239：170 工具栏滑动、182 主菜单展开回到「每帧两遍布局」（回归）

**Status:** ready-for-agent

**类别**：bug（回归，引入提交未知） · **区域**：工具栏滑动 / 主菜单展开 / 每帧布局
**来源**：2026-11-19 远端全量回归（集成分支 `312aa1bd`，`<gate-dir>/full-81553b12-*.log`，重跑 `full-81553b12-rerun-1.log`）。

## 现象

- `tests/170-toolbar-slide-single-layout.spec.ts:82`（Ctrl+T 收起的 500 ms）：远端重跑 ×3，3/3 红。约 80% 的帧做了 2 遍布局（每帧 2–4 次样式重算）。
- `tests/182-menu-expand-single-layout.spec.ts:75`（点 logo 展开，暖）：×3，2/3 红，平均每帧 1.71 遍布局。

223 并入时（报告 `close-2026-11-14/c-logo.md`），这两份在远端回归里是绿的。所以引入提交在 223 之后到 `312aa1bd` 之间。候选有：
- 227（SongSelect 窗口尺寸 effect）；
- 230（设置抽屉空闲预热，App.svelte）；
- 224（GameplayMenu）；
- 232 / 235（音效预合成）；
- 234（三角纹 SVG）。

## Agent Brief

**Category:** bug
**Summary:** 远端二分，每点 170 ×2 加 182 ×2，找引入提交；用 170 / 182 自带的逐帧 trace 读法，找出第二遍布局是谁读出来的（强制布局的调用栈）。按原因修产品，170 / 182 就是先红，判据不动。
**Acceptance criteria:**
- [ ] 报告给出引入提交、第二遍布局的来源（函数与元素）。
- [ ] 170、182 远端各 ×5 全绿；引入提交所属票的 spec 远端全绿；`npm run check` 退出 0。

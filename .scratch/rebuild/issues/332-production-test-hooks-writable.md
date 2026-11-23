# 332：线上构建带着可写的测试钩子

**Status:** needs-triage

**类别**：bug（发布质量） · **区域**：构建 / 测试钩子
**来源**：2026-11-23，输入时序诊断的旁支发现。

## 现象

- 线上 Pages 主包 `index-C0l5kpna.js`（构建自 `e24398720`）含 97 个不同的 `__ow*` 名字，其中有可写的 `__owRequestSeek`（`src/screens/Gameplay.svelte:2679`）和 `__owSetBackdropVisual`（`src/engine/backdrop/hooks.ts:33`）。
- 玩家可以在控制台调用它们改游戏状态，本地成绩的可信度受影响。

## 待定

1. 列出全部钩子，分成只读和可写。
2. e2e 跑的是生产构建，直接剥掉钩子会让测试失效。要定的是怎么分：单独的测试构建模式，还是只在 Pages 构建里去掉可写钩子。
3. 要不要挡公开发布，由 leader 看完清单后定。

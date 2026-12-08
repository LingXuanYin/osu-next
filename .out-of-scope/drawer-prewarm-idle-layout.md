# 设置抽屉预编副本运行时，静置的主菜单每帧多一遍布局

玩家完全不操作的那一两秒里，设置抽屉的光栅预编副本在后台跑，主菜单每帧多做一遍增量布局。

## 为什么不做

- 额外的强制布局每次 0.5–0.9 ms，在 16.7 ms 的帧预算里感知不到；只在无输入时发生，每个页面会话一次，玩家一有输入副本就让路（314）。
- 修法要给副本加一套专用的停跑状态，复杂度大于收益。
- 官方没有对应的副本，这是浏览器载体为首次打开抽屉不卡顿付的代价。

重开条件：静置主菜单出现掉帧读数。

## Prior requests

- [`.scratch/rebuild/issues/319-drawer-prewarm-idle-double-layout.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/issues/319-drawer-prewarm-idle-double-layout.md)（2026-11-22 分诊拒绝）

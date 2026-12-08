# 降低动效（prefers-reduced-motion）

本项目不提供「降低动效」总开关，也不按系统的 `prefers-reduced-motion` 偏好整体关掉或减弱界面动效。

## 为什么不做

本项目的观感 parity 照官方 osu!lazer 的结构做（spec「Solution」）。官方（`ppy/osu` `b11b274d`）全树没有「降低动效」总开关，只有逐项开关：`MenuParallax`、`HitLighting`、`StarFountains`、`CursorRotation`、`SnakingInSliders` 等。想关掉某一种动效，用对应的逐项开关。

决策地图 Q8 的原推荐里有一条硬约束「必须提供 prefers-reduced-motion 关闭项」。所有者的裁定推翻了这一条：[`.scratch/restart-2026-09/decision-sheet.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/restart-2026-09/decision-sheet.md) Q8 裁定 (3)，「`prefers-reduced-motion` 关闭项不做」，理由是官方全树无「降低动效」总开关。这是所有者逐题作答的裁定，要改需要所有者另行决定。

## Prior requests

- [`.scratch/rebuild/issues/46b-frame-writes-and-motion.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/issues/46b-frame-writes-and-motion.md) 里的减少动效降级那一半（`attachBeatSync` 在减少动效时停写逐帧属性），2026-11-09 分诊时拒绝；46b 其余部分转 needs-info。
- 已经实现的那部分（7 个组件读这项偏好）由 [`.scratch/rebuild/issues/46j-reduced-motion-ruling.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/issues/46j-reduced-motion-ruling.md) 撤掉。

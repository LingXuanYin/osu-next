# 改键冲突对话框同时列出多个冲突

改键时，一个按键同时和多个绑定冲突，本项目的冲突对话框一次只处理一个冲突，不把所有冲突一起列进对话框。

## 为什么不做

官方 osu!lazer（`ppy/osu` `b11b274d`）同样一次只把一个冲突放进弹窗：手动改键时取第一个冲突，恢复一行默认值时留下最后一个。「多个冲突都进对话框」官方没有。

本项目的范围判据是决策地图 Q8（所有者裁定）：官方有的先做到，官方没有的不做，要做需另有明确决定。

## Prior requests

- [`.scratch/rebuild/issues/50c-keybind-multislot-conflict.md`](https://github.com/LingXuanYin/osu-next/blob/archive/pre-cleanup-2026-12/.scratch/rebuild/issues/50c-keybind-multislot-conflict.md)（2026-11-14 分诊拒绝）

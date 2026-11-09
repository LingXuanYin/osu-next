# 19d：catch 接盘堆叠与清盘（盘上果实、掉落、命中炸开）（追加票）

**Status:** done

**阻塞于**：19b（同一渲染器 `src/modes/catch/CatchPlayfieldRenderer.ts` 在 19b 手上）。
**性质**：功能 parity 补漏。**起因**：19b 第 2 轮核实（`.tmp/19b-verify-r2.md` 第 2 节）查实 catch 的掉落物、盘上堆叠、hit lighting、catch 专属连击显示本仓都没有实现；
其中 spec 故事 **89**（F-CATCH-022，接住的物件缩小一半叠在接盘上方、随机抖动错开）与 **90**（F-CATCH-023，连击收尾时整堆消失：命中收尾向外炸开、漏接收尾掉落淡出）
**从未进过任何一张票**（grep 票面零命中，19 号票范围里也没有）。DEBTS D26。

## 官方怎么做（`$OW_REF_ROOT/osu` @ `pinned-b11b274d`，只读，逐行复核后再动手）

- `osu.Game.Rulesets.Catch/UI/Catcher.cs`：caughtObjectContainer / droppedObjectContainer、`CreateProxiedContent()`、接住时 `placeCaughtObject`（缩放、随机抖动、堆叠位置的算法与常数）、
  `Explode` / `Drop` / 清盘时机（`OnNewResult` 里按 LastInCombo 与命中结果分支）、hitExplosion（hit lighting，受设置控制）。
- `CatchPlayfield.cs:66-84`：层序——droppedObjectContainer < 盘上堆叠（proxied）< 落下的物件 < CatcherArea。
- `CatcherArea.cs`、`CatchComboDisplay.cs`（连击显示：官方 catch 在接盘附近显示连击数；本仓连击数是通用 DOM HUD——**是否属于 spec 范围先查 spec 与 39e（皮肤数字）再定**，不要默认实现）。
- 回退 / seek：堆叠与掉落在时间倒退时如何撤销（`RemoveRewoundEntry` 一类），与 spec 故事 269（seek 后状态精确对应）一致。

## 要建什么

1. 逐项列官方规则表（每行出处）：接住时的缩放 / 抖动 / 堆叠高度、清盘条件、炸开与掉落的动画（方向、时长、缓动、淡出）、hit lighting 的出现条件与外观、层序。
2. 实现盘上堆叠与清盘（炸开 / 掉落），层序按官方；hit lighting 按官方出现条件（若本仓设置里没有对应开关，先查 spec 与设置票再定默认值，写清裁定依据）。
3. seek / 倒放下堆叠状态精确对应那一刻（官方语义）。
4. 导入皮肤时盘上果实用皮肤果实贴图（与落下的果实同一套）。

## 验收条件

1. 🔴 端到端（真实入口，自造谱面）：连续接住 N 个后暂停帧里盘上可见 N 个缩小的物件（像素或结构钩子 + 像素双证）；连击收尾命中 ⇒ 向外炸开、漏接 ⇒ 掉落淡出（两个时刻点断言）；层序（盘上果实在落下物件之下、接盘之上的官方位置）拔线红。
2. seek 回退后堆叠数量与那一刻一致。
3. 视觉 ≥3 轮、独立目录、predictions 先于 PNG；对照官方观感（结构）。
4. 回归：全部 catch 相关 spec（`tests/39c-catch-gameplay.spec.ts`、`tests/19b-*.spec.ts`、`gameplay-four-modes`、`gameplay-pause-fail`、`gameplay-real-input`）；`npm run check` 0。

## 红线

- 常量与随机抖动的分布只认源码（随机数种子 / 可复现性按官方）；夹具自造。

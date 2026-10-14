# 43i 报告：选歌页星级跟随所选 mods、本地排行的 Selected Mods 过滤、无红线的 BPM 回落

**状态**：✅ 2026-10-14 关闭（`D72`、`D73`、`D81`、`D119` 核销）。实现 sonnet xhigh，起点 `fc011f1`。
**证据**：[`43i-evidence/`](43i-evidence/)（118 个文件）：`runs/`（变异逐条结果、回归对照、check）、`visual/`（三轮预测与看图记录）、`shots/`（PNG）。

## 改了什么

| 文件 | 改动 |
| --- | --- |
| `src/screens/songSelectStarRating.ts`（新，325 行） | 楔形与轮播行**共用**的星级跟随器：会话内缓存（键 = 难度内容身份 + 模式 + 按缩写排序的 mods）、未命中才等 150 ms、mods 一变取消全部在途并按新 mods 重新请求、被取消与失败的结果都不写回、失败保留旧值且不进缓存；初值是导入时存下的无 mod 星级（近似值） |
| `src/screens/songSelectRawBeatmap.ts`（新） | 按需取原始谱面的加载器：同一难度的在途读取只发一次、结果会话内常驻、解析时让出主线程。**两条保命性质最初没有任何测试**（端到端 12 条没有一条数读取次数），leader 关票时补 `songSelectRawBeatmap.test.mts`（10 条，注入计数版 `KvStore` + `fflate` 现造归档），并对这两条各做一次拔线：去掉在途去重 → 1 红，去掉会话缓存 → 4 红 |
| `src/scores/scoreModFilter.ts`（新） | Selected Mods 的判定：未选 mod 时只留无 mod 成绩，否则 mod 缩写**集合相等**；开关默认关、跨刷新持久 |
| `src/screens/SongSelect.svelte` | 楔形与可见行跟随 mods、去掉「无 mod 星级」标签、加 Selected Mods 开关（复用 43f 的斜切控件语言）、行离开可见范围时取消其请求；视觉轮第 1 轮把开关激活态文字从 `hsl(260 30% 12%)` 调到 `5%`，对比度 4.16 → 4.65 |
| `src/screens/songSelectMods.ts` | **D119**：删掉独立移植的 HR / EZ 公式，改调 `applyModsToDifficulty`，只保留官方**显示层**那一层（变速换算、mania 把 HR/EZ 乘在 perfect 窗口上再反推 OD） |
| `src/screens/songSelectDetails.ts` | **D81**：没有正拍长计时线的谱面显示 60 BPM，不再是「—」 |

## 与官方的两处有意差异（写在模块头注释里）

1. **没有 mod 设置的防抖层**（官方 `BDC :90-97` 的 `ModSettingChangeTracker` + 100 ms）：本仓的 mod 没有可编辑设置，不存在「换了设置但没换 mod」这条路径。
2. **取消 = 从队列里摘掉**：官方的计算队列是 FIFO，被取消的旧 job 仍会跑完再轮到新请求；本模块让「还没开始的请求永不开始」，并用 `droppedQueuedCount` 把它变成可测量的量。

## 验收

| 验收条件 | 结果 |
| --- | --- |
| 规则表逐条带出处 | 模块头注释逐条列 `file:line`（BDC 的 11 处、`SongSelect.cs:76`、`PanelBeatmap.cs:245,267-272`、`FormatUtils.cs:46-53`、`LeaderboardManager.cs:178-193` 等） |
| 单测 | 新增 `songSelectStarRating.test.mts`（13）+ `scoreModFilter.test.mts`（6）+ `songSelectRawBeatmap.test.mts`（10，leader 关票时补），加上改动到的两个文件共 **53 条全部通过**（leader 复跑 `node --test`） |
| 端到端 | `tests/43i-songselect-mod-star-rating.spec.ts` 12 条 ×1 **12/12 过**（1.7 min）；第 3、4 条另跑 `--repeat-each 4` 各 8/8 |
| 拔线 | 16 组变异，全部只在 `mut-copy` 副本里做；**12 条用例每一条都至少被一组变异打红**；`m1`（计算器忽略 HR/EZ，票面点名的必做项）打红 6 条 |
| 视觉循环 | 3 轮，预测先落盘、34 张 PNG 逐张开过、每轮写看图记录 |
| 回归 | 29 个 spec：基线（改动前的副本）195 过 / 0 红，终稿 195 过 / 0 红，**逐文件计数完全一致** |
| `npm run check` | 退出 0（2356/2356） |

## 一处判别力缺口，与定性（leader 追问后确认）

**`m15`（把 `songSelectMods.ts` 换回 HEAD 版本，即撤销 D119）端到端全绿，只有逐位单测抓到（2 红）。**

leader 自己量了这条：旧公式（`Math.min(cs * 1.3, 10)` 一类，纯 double）与新公式（`applyModsToDifficulty` 内部的 float32 语义）
在**两位小数上不可分辨**——CS 1.0–20.0 步长 0.1、HP 1.0–10.0 步长 0.1 全部取样，`toFixed(2)` 无一处不同。
显示层印两位小数，所以端到端在这个精度上**原理上**分辨不了这两份公式；判别力只能在逐位单测里。
⇒ 不算未完成：D119 的验收要求是「显示值等于官方显示值」，这一点由端到端（4 个 ruleset 各一条，用 oracle 现算）+ 逐位单测共同覆盖；
「旧公式被换掉了」这件事本身由单测钉住（它比端到端更严：逐位而不是两位小数）。

## 性能（D3D11 硬件渲染，无头，主线程）

从点下 mod 到全部挂载行与楔形都显示目标值；夹具 30 组、挂载 17 行。

| 情形 | 时间 | 长任务 |
| --- | --- | --- |
| HR / DT / EZ / HR+DT 未命中缓存 | 187 / 214 / 216 / 247 ms | 0 |
| 切回无 mod（命中缓存） | 27 / 29 / 30 ms（HR+DT 那次 91 ms） | 0 |
| 3000 物件的合成谱面，未命中 | 404 / 433 / 530 ms | 0 |

合成谱面是生成的，不是真实社区谱面；计算走既有的 worker 路径，所以「0 长任务」不覆盖主线程回退路径。

## 未验证与遗留

- **真实社区谱面下的性能**与**主线程回退路径**（无 Worker 环境）未测。
- `m15` 的判别力缺口见上（已定性，不是缺陷）。
- 轮播行副标题里的星级在 1024×768 下被省略号截断——**基线同样如此**，不是本票引入的，属 **43o**（面板替换）的范围。已登记 DEBTS **D161**。
- `RawBeatmapLoader.forget()` 全仓零调用点（删除/重导入路径都没接）：键含 `contentHash`，所以不会读到过期结果，只是旧身份那份留在会话 `Map` 里到会话结束——有界、不产生错误行为。已登记 DEBTS **D162**（交 43o：接上或删掉，别留着 2 条单测给人「已经接好了」的错觉）。
- **leader 自己看的图**：`.tmp/43i-shots/20261014-062940/r3-1b-osu-hr-dt-wedge.png`（HR+DT：10.58★、CS 5.2 / AR 11 / OD 10.98 / HP 7）、
  `20261014-062513/r2-A-1280-toggle-on.png`（开关斜切样式）、`r2-A-1920-full.png`（整体版式与行内星级）。三张都与预测一致。

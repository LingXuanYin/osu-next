# 334 报告：taiko 输入扫除也先推投递键（向下舍入的判定栈倒序已封住；向上舍入的残留待裁定）

**分支与提交**：`impl/c-taiko334`，基于集成分支 `9b17b2773`。代码与单测提交 `97c5de74c`；随后合并集成分支的提交 `239aaae9d`（集成分支多出的 `f351ff71d` 只改了 333 票的票面，没有代码改动）；本报告提交是分支的最后一个提交（`git log` 可查）。

**结论**：票面的修法（`sweepPassiveBefore` 推一行投递键）已做，先红后绿。未修前，输入扫除里的构造用例抛出「JudgementStack monotonicity violated」（96 个构造时刻全部抛）；修后全部不抛，328 矩阵 60 次快照与基线逐位相同，`npm run check` 退出 0，taiko 14 个 e2e 在远端 GPU 上 68 条全过。

**未封住的残留，需要你裁定**：键向上舍入（比 T 大 1 ulp）时，同一批的倒序仍会抛。修后输入扫除路径上 94 个构造时刻仍抛；advance 路径未修前就抛同样的 94 个。这超出「一行推键」，见「残留」一节。另，票面「偏小二三十次、偏大 0 次」的数字与我的测量不符，见「核对」。

## 核对（动手前）

- 票面「taiko 的 `sweepPassiveBefore` 不推键」属实：基线 `src/modes/taiko/TaikoRuleset.ts:484–494` 没有这一行；osu 在 `OsuRuleset.ts:1064`、mania 在 `ManiaRuleset.ts:584` 推了。
- 官方：投递键是本仓的记账量（判定栈单调性），官方 pinned-b11b274d 没有对应概念，本票无官方类可核。舍入条件的依据是 `src/modes/catch/CatchPlayfieldRenderer.ts:580` 那段注释（`o.time ≥ trackTimeMs/2` 时减法精确，Sterbenz）。
- 解析：谱面里的小数时刻保留（`1000.3` 读出 `time = 1000.3`，不截断）。
- 浮点：同一公式 `a + (T − a)`，十进制时刻，每百万组：
  - 整数时刻：零次（与票面一致）；
  - T < 2a：零次；
  - T 在 [2a, 4a) 内：偏小 38601 次、偏大 38598 次，两边大致相等。
  - 所以票面「偏大 0 次」不成立；「偏小 20–30 次」我没能照原样复现（分布或数字来源未知）。
- 复现（先红）：`A = 1000.1` 的命中（无任何 advance）加 1001–1010 的 swell，`applyInput(release, T)`，T 取 2024.2 起的 96 个值，全部抛。同样输入走 `advance(T)` 不抛（对照）。

## 方案

- 选定：`sweepPassiveBefore` 在开批前把 `lastDeliveryKeyMs` 推到 `timeMs`，与 `advanceNow` 开头、osu、mania 同一做法（mania 为 331 号票）。
- 没选：
  - 把被动判定的键钳到不超过 T。这要改 `resolveHit`、`finalizeSwell` 等的键计算，超出本票范围（票面第 4 条「不改判定规则」之外的面），`resolveHit` 也在范围外；
  - 批内按键排序入栈。这改变入栈顺序，要重新论证规范时刻语义。

## 改动

- `src/modes/taiko/TaikoRuleset.ts:479–498`（注释与函数体；推键在第 489 行）：`sweepPassiveBefore` 加一行推键；注释改写（原注释写「不推进投递键」，已不对）。注释里写明：这次输入自己的键本来就是 `timeMs`，release 在 `applyInput` 里于 `deliveryKeyMs` 之前返回，所以对 release 这一步是新增的推键。
- `src/modes/taiko/TaikoRuleset.passiveScan.test.mts`：
  - 第 14 行加类型导入（`JudgementStack`）；
  - 第 84 行，328 主用例补「不抛」断言。夹具把抛错记成 `THROW@` 行并提前截断，两边同样截断时等价比较照样通过，所以单独要求不抛；
  - 第 144 行起新增 334 用例：`applyInput(release)` 触发扫除，断言不抛、`judgedCount === 2`、判定栈每条记账键 ≥ T。前置条件 `hitAt + (T − hitAt) < T` 写在用例里。

## 先红后绿

- 红：基线源码 `9b17b2773` 加新用例（`red-run.txt`）。334 失败，错误为 `JudgementStack monotonicity violated: the new entry's judgedAtMs=2024.1999999999998 is earlier than the top's judgedAtMs=2024.2`；328 两条通过（含「不抛」）。
- 绿：修后同文件 3/3 通过（`green-run.txt`）。

## 等价性（dump 与基线）

- 328 矩阵（3 种子 × 4 组 mods × 5 种推进 = 60 次）：修前后每次快照的 sha1 逐条相同（`baseline-matrix.txt`、`post-matrix.txt`、`matrix-compare.txt`）。60 次都没抛（`thrown=0`，与 331 报告的 taiko 计数一致）。
- 回放与 resimulate：`sweepPassiveBefore` 对回放是 no-op（输入不晚于上次推进），由全量单测覆盖。

## 残留：向上舍入的倒序（需要你裁定）

- 现象（`scenario-probe.txt`）：镜像构造。整数起点的 swell 1000–1100 先检测（键为精确 T）；`A = 1000.4` 的命中后检测（键为 T + 1 ulp），规范时刻 1079.9 早于 swell 的 1100。T 取 2024.7 起的 94 个值，release 与 advance 两条路径全部抛。
- 修后：release 路径仍抛 94/94；advance 路径未修前就抛 94/94，未改动。
- 机制：键在检测时算（`src/modes/taiko/TaikoRuleset.ts:804` 等处的 `deliveryKeyMs`），批内按规范时刻入栈（`TaikoRuleset.ts:1018`，排序在 `src/scoring/healthProcessor.ts:75`）。修后键 ≥ T 且沿检测顺序不减，但入栈顺序是规范时刻顺序。两者不一致时，键为 T + 1 ulp 的判定先入栈、键为 T 的后入栈，倒序，`src/modes/judgementStack.ts:72–74` 的 `push` 抛出。
- 条件：只在 T ≥ 2a 时出现，即物件时刻 a 不超过推进时刻 T 的一半。普通逐帧游玩里 a 与 T 的距离约 95 ms，只有开头的物件会碰到（推断）。卡顿或大跨度前跳后的一次推进会碰到（推断；没有在真实卡顿下复现）。
- 备选，由你定：
  1. 被动判定的键钳到不超过判定时刻 T。向上舍入的那 1 ulp 是假的，真实判定时刻就是 T。改动点在被动路径的键计算（`resolveHit`、`resolveTick`、`finalizeSwell` 等），超出本票。osu、mania 的键语义相同，要一起看（没查它们是否有同样的残留）。
  2. 照 `CatchPlayfieldRenderer.ts:580` 那段注释的做法：入栈时按键插入有序，`JudgementStack.push` 的契约随之改变。
  推荐 1，改动面更小；但先确认 osu、mania 的同款批内排序有没有同样的残留。

## 门禁

- `npm run check`（最终提交 `239aaae9d`）退出 0：单测 9713 条，9712 通过，0 失败，跳过 1（存量，没查是哪条）；工具测试 9/9（`check-summary.txt`）。
- e2e，taiko 14 个 spec，68 条用例：
  - 远端 GPU（标签 `c-taiko334-taiko14-1`，NVIDIA RTX 4090 D，同一提交）：68 通过，0 失败（`e2e-remote-summary.txt`）。这是准绳。
  - 本机（工作机，`--gpu --trace off`，软件渲染）：67 通过，1 失败，`tests/39j-taiko-legacy-playfield.spec.ts:214`，24 个像素不同（`e2e-local-summary.txt`）。同提交的远端 GPU 通过；本机未复跑（浏览器锁被别的段占用，排队未轮到）；失败原因未查。
- 没有 UI 改动，不跑 impeccable、不截图。

## 受影响面

- `src/modes/taiko/TaikoRuleset.passiveScan.test.mts`（328、334）。
- 输入扫除推键的面：每次 `applyInput` 且 `timeMs > lastAdvanceTimeMs`（press 与 release；回放为 no-op）。键只在 `a + (T − a)` 向下舍入时才变（实测限于 T ≥ 2a 的十进制时刻），对计分、物件状态、矩阵快照没有可见影响。
- 全部 taiko 判定、回放、resimulate 单测（`npm run check` 覆盖）；taiko e2e 14 个 spec。

## 旁支

1. 残留（上节），需要裁定。
2. osu、mania 的同款批内排序是否有同样的残留：没查。
3. 39j 在本机失败：未查原因；远端 GPU 通过。
4. 票面的统计数字（偏小 20–30 次/百万、偏大 0）与测量对不上：只记录，没有改票。

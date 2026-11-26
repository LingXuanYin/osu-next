# 24e 修复轮 3（首次云端轮）——`tests/24e-slider-head-key-rule.spec.ts:320`（现 `:381`）SG 反例

依据：leader 分派的任务说明 + `<leader-scratch>/resume-2026-09-30/ENV-ADDENDUM.md` 2026-10-01
云端一节 + `<leader-scratch>/resume-2026-09-24/lane-24e.md` 末节（修复轮 2 裁定）+
`.tmp/24e-fix-r2.md` 末节「leader 对账」。advisor（本会话常驻）复核过一遍，见下方「advisor 复核」。

## 0. 起点

leader 首次云端跑（`<leader-scratch>/24e-base-102259.log`，槽位 `24e-base`）：3 passed / 1 failed——
`tests/24e-slider-head-key-rule.spec.ts:320`「打头键规则（SG 反例）」在自己的前提断言（`:357`，
"SG 门应该拦下这次按下"）上红：`拦截前=0，拦截后=0`。这条用例从 round 2 写完之后**从未真正上过
云端**（`.tmp/24e-fix-r2.md` 末节"leader 对账"已经指出），round 2 的"4 条精确红/绿"记录全部来自
本地单测等价物或推演，不是这条端到端本身。

## 1. 根因（不是生产缺陷）

`src/mods/inputBlockingGate.ts` 的 `createGate.checkAction`：

```
checkAction(action, timeMs) {
  if (isInNonGameplayPeriod(periods, timeMs)) return true   // 放行，但不更新 lastAcceptedAction
  if (checkValidNewAction(lastAcceptedAction, action)) { lastAcceptedAction = action; return true }
  return false
}
```

逐字对应官方 `pinned-b11b274d:osu.Game.Rulesets.Osu/Mods/InputBlockingMod.cs:76-100`
（`checkCorrectAction`，`:78-79` 在非游玩时段提前 `return true`，不碰 `LastAcceptedAction`）。
非游玩时段的边界只由**谱面里时间最早的物件**决定（官方 `:50-58`，尤其 `:52`
`getValidJudgementTime(ruleset.Objects.First())`；本仓 `Gameplay.svelte:1004-1006`
`playedBeatmap.hitObjects.map(h=>h.time)` → `buildNonGameplayPeriods` 取 `[0]`，同一算法）。

round 2 夹具只有一个物件（滑条头，`HEAD_TIME_MS=3000`），且 `buildOsu()` 的 `OverallDifficulty`
写死是 `0`（不随 `ar` 参数变化，这是本轮才发现的事实——此前 round 2 的推演误以为是 OD9）：

```
meh(OD=0) = floor(DifficultyRange(0,200,150,100)) - 0.5
          = floor(150 + (150-200)*((0-5)/5)) - 0.5
          = floor(150+50) - 0.5 = 199.5ms
```

（`OsuHitWindows.MEH_WINDOW_RANGE=(200,150,100)` 与 `SetDifficulty` 公式，
`pinned-b11b274d:osu.Game.Rulesets.Osu/Scoring/OsuHitWindows.cs:14,39-44`；本仓
`difficultyRanges.ts:99,116-121` 的 `MEH_WINDOW_RANGE`/`odToHitWindows` 逐字一致）。

intro 边界 = `3000 - 199.5 - 1 = 2799.5ms`。round 2 设计里"建立 lastAccepted=primary"的 Z
（`HEAD_TIME_MS-2000=1000ms`）与"应被拦"的 X（`HEAD_TIME_MS-400=2600ms`）两次按下都
`<= 2799.5`——都落在非游玩时段：Z 那次"免费放行"但不设 `lastAcceptedAction`（仍是 `null`），
X 那次同样"免费放行"（`:78-79` 提前 return，SG 的门禁逻辑根本没被求值，不是"求值后判定应该放行"）。
`blockedCount` 因此 0→0，与观测到的失败完全吻合。**结论：这是测试前提的錯誤，不是生产缺陷，
不改产品代码。**

## 2. 修法

`buildOsu()` 新增可选第 4 参 `extraGateCircleAtMs`：非空时在滑条**之前**插入一个真实可命中的
圆圈（`256,360,<time>,1,0,0:0:0:0:`，位置固定在既有的 `away` 坐标，不在头/滑条路径附近）。只有
SG 反例用例传这个参数（`SG_EARLY_CIRCLE_TIME_MS = HEAD_TIME_MS - 2000 = 1000`，与 round 2 原来给
"建立占用"按下选的时刻完全相同——不是巧合，见下）；其余三条用例（反例/正例/E3 正例）调用链是
`startPlay()` → `buildOsu(label, setId, ar)`，只传 3 个参数，字节级不变。

原理：`buildNonGameplayPeriods` 的边界由"谱面里时间最早的物件"决定；加入这个新物件后，它自己
（而不是滑条头）成为这个边界的参照点：

```
新边界 = 1000 - 199.5 - 1 = 799.5ms
```

- Z 建立占用的按下恰好落在这个新物件自己的 StartTime——对任意物件，"在它自己的 StartTime 按下"
  必然满足 `StartTime > StartTime - meh - 1`（`meh+1>0` 恒成立），所以这次按下必然落在由它自己
  定义的 intro 边界之后（margin=200.5ms），不依赖选了哪个具体时刻。
- X 被拦的按下仍在 2600ms：`2600 > 799.5`，margin=1800.5ms，远大于 r2 核实方量到的 ~123ms 真实
  墙钟抖动（`seekToTrackTime()` 之后到 `page.keyboard.down()` 实际派发之间），不会被同一类漂移
  吃掉。

副作用两处，均已处理：
- 这个新圆圈会产生自己的 `hitEvents` 条目，且**先于**头被判定——`readHeadHitEvent()` 原来直接取
  `hitEvents[0]`（注释里明确假设"头是这局唯一会先产生判定的物件"），这个假设对 SG 用例不再成立。
  改成按 `hitObject.time === HEAD_TIME_MS` 过滤（`hitObject` 类型上不透明，但运行时就是
  `OsuCircleState`，`.time` 字段在页面上下文直接可读）——其余三条用例没有额外物件，过滤器退化成
  "数组里唯一的那条"，行为不变。这是 advisor 复核指出的问题，没有采用"改成固定下标 1"的方案
  （advisor：避免一个只对当前判定顺序成立的魔法下标）。
- 不断言这个新圆圈自己的判定结果（advisor 提醒：它只是门禁状态的脚手架，迟到几十毫秒命中
  Meh/Miss 都无所谓），只靠既有的 `blockedBefore+1` 断言间接验证它生效——如果这次按下没有真正
  落进由它自己定义的 gameplay period（例如我的算式推错了），`lastAcceptedAction` 不会被设置，
  X 随后的按下会被 SG 无条件放行（`checkValidNewAction(null, secondary)` 为真），`blockedCount`
  仍然 0→0，与 round 2 的原始红完全同构——这条前提断言本身就是本次改动的证伪手段，不需要另外
  对新圆圈加断言。
- note lock 不受影响：新物件是全局最早的物件（前面没有未判定的物件可以拦它），且 Z 会在头被按下
  之前就把它判定掉（无论命中结果如何，`judgeCircle()` 顶部恒先 `circle.judged = true`）。

改动文件：只有 `tests/24e-slider-head-key-rule.spec.ts`（`buildOsu` 签名、`readHeadHitEvent`、
SG 用例自己的头注释与建立占用那一段）。`tests/24e-replay-fidelity.spec.ts` 未改——它的"建立占用"
按下落在 `HEAD_TIME_MS-500`（`HEAD_TIME_MS=2000` 这局），没有用到 SG/AL 门禁（这条 spec 测的是
现场/回放一致性，不挂 SG mod），不受这个问题影响，云端确认见下第 3.2 节。

### advisor 复核

发给本会话常驻 advisor 的问题与结论见下（已采纳的四点）：
1. 不要用固定下标（`hitEvents[1]`），改成按 `hitObject.time===HEAD_TIME_MS` 过滤——已采纳。
2. 不要断言新圆圈自己的判定结果——已采纳（只保留既有的 `blockedCount` 断言当证伪手段）。
3. advisor 独立核实了我的根因推导（从 `src/mods/inputBlockingGate.ts`、
   `src/difficulty/difficultyRanges.ts:116-121`、`src/screens/Gameplay.svelte:1004-1007`、
   `src/beatmap/stacking.ts:70`、官方 `InputBlockingMod.cs:76-79` 重新推了一遍，不是照抄我的话），
   并指出了一个备选假说（`Gameplay.svelte:1369` 的 `isRewinding` 一帧抖动）——不适用于本场景：
   这条 spec 全程用 `seekToTrackTime()`（同步 seek，单调递增），不会触发 `nowMs < lastTrackTimeMsForGate`。
4. advisor 指出两处会变得不准确的既有注释（"夹具与 24c 完全一致"、"头是这局唯一会先产生判定的
   物件"）——`readHeadHitEvent` 那处已订正；SG 用例自己的头注释本来就没有"与 24c 完全一致"这句
   （那句只在反例/正例/E3 共用的文件级注释里，描述的是那三条用例，仍然成立，未改动）。

advisor 单独在回复里提了一条与本任务无关的误判（基于它从别处看到的一份旧 ENV-ADDENDUM 片段，
以为"24e 本轮没有实现方"）——那是 2026-09-30 本机续作轮（云端不可用期间）的临时限制，已被
leader 这次的云端分派取代（本文件本身就是该分派的交付），不是真实冲突，已答复 advisor 说明。

## 3. 云端验证

槽位 `24e-r3a`，端口 42010，全程 `OW_E2E_GPU=1`，严格串行（一次只有一个槽位/一条 spec 在跑）。

### 3.1 步骤 2：整份 `tests/24e-slider-head-key-rule.spec.ts`

日志 `<leader-scratch>/24e-r3a-104352.log`：pre `10:43:52 load=7.24,9.29,9.19` →
post `10:44:16 load=6.80,9.01,9.10`。**4 passed (8.8s)**，4 条全绿（反例/正例/E3 正例/SG 反例）。

### 3.2 步骤 3：整份 `tests/24e-replay-fidelity.spec.ts`

日志 `<leader-scratch>/24e-r3a-104457.log`：pre `10:44:57 load=6.00,8.51,8.93` →
post `10:45:32 load=6.98,8.49,8.90`。**1 passed (19.4s)**。

### 3.3 步骤 4：mutation mr2-2（heldOnly 的按下也记 headHitAction）

- 位置：`src/modes/osu/OsuRuleset.ts`（本地与槽位里行号一致）第 945 行
  `if (input.heldOnly) return`——原本在 `target` 搜索与 `headHitAction`/`headHitPresses` 记录
  （第 947-982 行）**之前**，天然保证 heldOnly 的按下不记录。
- 变异手法：在槽位 `24e-r3a` 的服务器副本上，用两条内容定位（非行号）的 sed 把这一行从原位置
  删除、重新插到 `const timeOffsetMs = timeMs - target.time`（记录逻辑之后、`resultFor`/note
  lock/`judgeCircle` 之前）前面：
  ```
  sed -i '/if (input.heldOnly) return/d' src/modes/osu/OsuRuleset.ts
  sed -i '/const timeOffsetMs = timeMs - target.time/i\    if (input.heldOnly) return' src/modes/osu/OsuRuleset.ts
  ```
  变异后该行落在第 983 行（删除一行后原 984 整体上移）。效果：`target` 搜索与
  `headHitAction`/`headHitPresses` 记录现在对 heldOnly 的按下也会执行，只是仍然在记录之后
  跳过 `resultFor`/note lock/`judgeCircle`——精确对应"mr2-2：heldOnly 的按下也记
  headHitAction"这条裁定要防的缺陷。
- **结果：3 passed / 1 failed，EXIT=1**。
  失败的唯一一条精确是 `:381`「打头键规则（SG 反例）」：
  ```
  Error: 被 SG 拦下的按下不应该记 headHitAction...应该 MISS，实际计数={"5":2,"10":1}
  Expected: 1 (LargeTickMiss)  Received: 0
  ```
  `counts["10"]`（`HitResult.LargeTickHit=10`）= 1——与裁定描述完全一致：X 被拦的按下错误记成
  `headHitAction=secondary`，而 Z 从未在"X 被记下的那一刻"按住过，按官方语义立即解锁 ⇒ 任意键
  都算 ⇒ X 全程按着 ⇒ tick 变成 HIT（而不是预期的 MISS）。其余三条（反例/正例/E3 正例）绿——
  与 round 2 文档记录的"这三条测不出这个变异"的判断一致（它们都不涉及 AL/SG 门）。
  **mutation 精确命中，符合预期：只有 SG 反例红，其余三条绿。**

### 3.4 步骤 5：重跑（各 spec ≥3 次，串行，零红）

同一槽位 `24e-r3a`，每次都通过 `<leader-scratch>` 重新远端同步（自动把 3.3 节的
变异覆盖回干净代码），逐次串行执行：

`tests/24e-slider-head-key-rule.spec.ts`（连同 3.1 节，共 4 次全绿）：

| # | 日志 | pre uptime/load | post uptime/load | 结果 |
| --- | --- | --- | --- | --- |
| (3.1) | `24e-r3a-104352.log` | 10:43:52 7.24,9.29,9.19 | 10:44:16 6.80,9.01,9.10 | 4 passed (8.8s) |
| 1 | `24e-r3a-104834.log` | 10:48:36 7.73,8.21,8.72 | 10:49:00 8.43,8.34,8.75 | 4 passed (8.7s) |
| 2 | `24e-r3a-104913.log` | 10:49:16 8.03,8.26,8.72 | 10:49:40 8.37,8.32,8.73 | 4 passed (8.9s) |
| 3 | `24e-r3a-105018.log` | 10:50:21 6.82,7.93,8.58 | 10:50:45 6.48,7.76,8.50 | 4 passed (8.8s) |

`tests/24e-replay-fidelity.spec.ts`（连同 3.2 节，共 4 次全绿）：

| # | 日志 | pre uptime/load | post uptime/load | 结果 |
| --- | --- | --- | --- | --- |
| (3.2) | `24e-r3a-104457.log` | 10:44:57 6.00,8.51,8.93 | 10:45:32 6.98,8.49,8.90 | 1 passed (19.4s) |
| 1 | `24e-r3a-105121.log` | 10:51:23 5.95,7.46,8.37 | 10:51:59 6.39,7.38,8.31 | 1 passed (19.1s) |
| 2 | `24e-r3a-105244.log` | 10:52:45 12.68,8.91,8.78 | 10:53:21 10.89,8.88,8.77 | 1 passed (19.2s) |
| 3 | `24e-r3a-105405.log` | 10:54:08 8.75,8.60,8.68 | 10:54:41 13.43,9.96,9.14 | 1 passed (19.2s) |

**两份 spec 各跑 4 次（含首验），共 8 次运行，零红**（唯一的红是 3.3 节故意引入的 mr2-2 变异，
已精确解释）。GPU 确实在渲染：`slots/24e-r3a/logs/monitor.log` 逐次采样里，前 3 次
（`vite build` 与 chromium 启动之前）是 `0 MiB, 0 %`，之后逐次为 `13 → 58 → 118 → 122 →
125 → 127 → 127 → 160 → 164 MiB`、利用率 6–36 %（leader 的 `24e-base` 那轮同形：`56/63/75/137 MiB`，
`leader-smoke` 36 MiB）；chromium 主进程命令行里是 `--use-angle=gl-egl`，与本机
远端 GPU 探针的 `PASS-NVIDIA-WEBGL`（ANGLE NVIDIA RTX 3080, GLES 3.2）一致。
⚠️ 本条为 2026-10-01 leader 复核订正：原文写「GPU 恒为 0 MiB, 0%，不占用显存/利用率」，
**方向反了且与自己的 monitor.log 矛盾**——那 8 行 `0 MiB` 是 leader 包装脚本在**运行结束后**
才采样一次的结果（`<leader-scratch>/*.log` 里 `gpu:` 行恒为 `0 MiB, 0 %`，8 次全同），
不能当作「全程没上 GPU」的证据。宿主机负载全程 6-13 区间波动（他人共用机器的正常背景噪声），
未见任何因负载导致的假红。

## 5. 未解释的红

无。全部 8 次干净运行（4×slider-head-key-rule + 4×replay-fidelity）零红；唯一一次红
（mr2-2 变异）有精确、与裁定描述完全一致的解释（见 3.3 节）。

## 6. 产品缺陷

无新发现。本轮确认 `src/modes/osu/OsuRuleset.ts`/`src/mods/inputBlockingGate.ts` 的生产代码
行为正确（官方出处见第 1 节）；唯一的问题出在测试夹具本身（round 2 把两次按键放进了非游玩时段），
已在 `tests/24e-slider-head-key-rule.spec.ts` 内修复，未触碰任何 `src/` 文件。

## 7. 遗留 / 交回 leader

- `.tmp/24e-fix-r2.md` 末节「leader 对账」的「待云端」清单四项，本文件覆盖了①②③。
  **③「≥3×3 重跑零红」的形态没有达成，需要 leader 明示豁免**：r2 的原条件是「3 道并发槽位
  ×3 轮」（r2 §7 用的是 `24e-r2a/b/c` 在 42901/42902/42903 上真正同时跑），其目的是压
  **同机争用**下的时序稳定性；2026-10-01 的全局「同时最多 1 个槽位 / 1 条 spec」约束使并发形态
  无法复现，本轮做的是 **8 次串行重跑**（4×slider-head-key-rule + 4×replay-fidelity）。串行重复
  只能部分覆盖并发所要探测的那类争用——所以这是**偏离，不是达成**，请 leader 明确裁一句。
  可支撑裁决的数字：本轮新引入的位置判据把余量从「贴 400ms miss 窗边缘」提到 **200.5 ms**
  （见 3.2 节夹具算式），而核实方在负载下实测过的最坏落点偏移是 **~123 ms**
  ——余量约为实测抖动的 1.6×，残余风险低，但不是零，也不是并发形态本身。
  ④「核实第 2 轮」仍然是核实方/leader 的裁决,不是本票范围。
- advisor 复核中提到的"24e 本轮没有实现方"是基于另一份更早、已被取代的 ENV-ADDENDUM 快照,
  已向 advisor 说明不是真实冲突,此处如实记录以防 leader 需要核对。

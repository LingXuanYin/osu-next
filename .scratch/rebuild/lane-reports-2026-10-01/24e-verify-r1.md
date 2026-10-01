# 24e 第 1 轮独立对抗核实（opus，v-24e-r1*；核实方分 3 段发来，leader 2026-09-27 落盘）

**结论：canClose=false，D25 暂不核销。** 1 个生产缺陷：打头键记录时机与官方不符。两份 24e 新 spec 的反例场景与源码矛盾且负载下时序脆弱。旧回放兼容、现场 = 回放、其它模式零影响、拔线、回归、npm run check 都过。
证据：`.tmp/v-24e-r1-specs/`（v24e-probe、v24e-replay2tick）、`.tmp/v-24e-r1-work/`（日志、head-dumps/old-2tick.json、变异与轮询脚本）。槽位 v-24e-r1a / r1b / r1b-m1..m5 已删，df 6.1G；本机零改动。
基线：HEAD <pruned>（与 8651459 只差 .scratch）；每槽 md5 核对（去 CR）4 个 24e 源文件与工作树一致、其余 src 为 HEAD；全部云端运行在 cursorTrack.ts（09-27 02:35）之后。

## 1. 官方规则逐行（pinned-b11b274d）

- 打头动作何时记录：`DrawableHitCircle.cs:67-71` HitReceptor 的 CanBeHit 是 !AllJudged、Hit 是 UpdateResult(true)；`:268-299` OnPressed 只要 CanBeHit 且 IsHovered 就先 Hit()（:290）再 `HitAction ??= e.Action`（:291）——**与 Hit() 有没有产生判定无关**：CheckForResult（:151-158）在 result==None（超出 400ms miss 窗，OsuHitWindows.cs:19）或 note lock 时直接 return 不判定。HitAction 只在回到 Idle 时由 :216-217 HitArea.Reset() 清空（:310）。
- 父级没有按时间 / 判定状态收窄输入：`DrawableHitObject.cs:74-78` HandleUserInput 默认 true；:144 IsPresent 从 LifetimeStart（头时刻 − preempt）起为真 ⇒ 头存活期内、悬停、超出 miss 窗的按下能到达 OnPressed。
- 每帧（`SliderInputManager.cs`，Update :72-76）：:234-237 HitAction 空时清 timeToAcceptAnyKeyAfter；:240-247 HitAction 非空且 timeToAcceptAnyKeyAfter 空时，若另一键不在上一帧 lastPressedActions 里就置为 Time.Current；:252-261 刷新 lastPressedActions；:281-290 限定期内只认 HitAction，判据 Time.Current <= timeToAcceptAnyKeyAfter（置位那帧仍限定、下一帧才解锁）。
- 晚按头批量追认：`DrawableSliderHead.cs:53-57` 先 base.CheckForResult 再 PostProcessHeadJudgement；`SliderInputManager.cs:80-81` 头未命中直接返回；:94-134 只按位置强判已过去的嵌套物件、不看键；:139 再调 updateTracking——发生在 `HitAction ??=` 之前 ⇒ lastPressedActions 刷成命中那一刻的快照，下一帧据此判断「另一键在命中时刻是否按着」，与本仓 headHitTimeMs 语义对得上；本仓 postProcessHeadJudgement 只看位置（OsuRuleset.ts:1255 起），一致。
- 回退：官方 :218-228 从 TrackingHistory 弹栈；本仓 judgeCircle undo 清 headHitAction、区间 truncateAfter 截断、查询时现算，seek 安全。
- 亚帧近似（可接受）：官方松开后下一帧才解锁、同一帧松开再按观察不到；本仓 earliestReleaseAt 松开那一刻解锁 ⇒「松开一帧」改「松开即接受」的变异与现状等价、测不出，未做。

## 生产缺陷：打头键记录时机

本仓只在 judgeCircle 里设 headHitAction；applyInput 到达之前有两条提前返回（result 为 None；note lock `blocking && timeMs < blocking.time`）⇒ 不判定的悬停按下不记打头键，官方会记。实现方表格「首次生效的按下赢」与注释「逐字对齐 HitAction ??= e.Action」不成立。
实证（v24e-probe E3）：80px 滑条，头 3000、tick 13000，AR5（preempt 1200，头从 1800 存活）。① 2000 悬停头按 Z（偏移约 −1000，不判定，前提断言通过；官方此时 HitAction=Left、X 没按、下一帧解锁）② 光标移出头，2600 按住 X ③ 移回头约 2960 按 Z 打头 Great（−28 到 −48）④ 3500 松开 Z，X 一路按住过 tick。
官方推导 tick HIT；纯 HEAD 2/2 HIT；**24e 构建 5/5 MISS**（Great 1、LargeTickMiss 1，headHitAction=primary）⇒ 24e 在官方不限定的场景里加了限定。note lock 的 Shake 分支同根因（只读码未单独复现）。

## 两份 24e 新 spec 的反例与源码矛盾；负载下时序脆弱

`24e-slider-head-key-rule` 反例在头 3000 前 500ms、`24e-replay-fidelity` 在头 2000 前 500ms，都在悬停头时按 X（AR9，preempt 600，头已存活）。按官方 X 这一下会记 HitAction=Right；下一帧 Z 没按，立即解锁；tick 应 HIT。两份 spec 都断言 MISS，与修复版同向错、互相抵消。（核实方 v24e-replay2tick R1 的绝对值断言沿用了同一模型，只作现场 = 回放比对用。）
时序：X 按在头前 500ms，距 400ms miss 窗只有 100ms 余量；逐字复刻反例时序的探针 3 次里 1 次 X 落在 2622.9（偏移 −377.1）自己把头判成 Miss、headHitAction 变 secondary、tick 变 HIT ⇒ 修复版上会假红。纯 HEAD 首跑时反例的头也是 Miss。m4 首跑 24e 反例绿就是被这条路径掩盖。

## 2. 修复前红

纯 HEAD 空 overlay：24e 反例红在 tick 断言 :143（LargeTickMiss 期望 1 实得 0，前提 head.judged 成立）；24e 回放 spec 红在 :217 绝对值断言；24e 正例绿。但这两条的「期望」本身与官方不符。

## 3. 旧回放（最高风险）：行为不变

纯 HEAD 构建真实时间打一局（X 先按着 → Z 打头 → Z 单独松开 → X 松开后重按），dump IDB：回放帧只有 move / down / up、无 action 与 actionUp（7 帧），现场两个 tick HIT、总分 1,000,000。写进 24e 构建 IDB 重看 4 次，逐档 / 结果序列 / 头偏移 / 总分都等于当初 HEAD 现场。
原因：旧帧 down 不带 action ⇒ headHitAction 恒 null ⇒ 退化到合并判据（judgeCircle 用 `if (circle.sliderRef && action && ...)` 守着，isValidTrackingKeyAt 在 action 空时走 isDownAt）；autoplay 帧也不带 action（replay/autoplay/osu.ts:56-67）。现在不需要版本号（字段有无本身就是判别）。
⚠️ 若打头键时机缺陷留到以后修，24e 期间录下的回放（down 带 action、含不判定的悬停按下）会在修复后被重判、与存下的分数分叉 ⇒ 应在本票内修掉。

## 4. 现场 = 回放

24e 回放 spec overlay 上 5 轮全绿；交错形态 v24e-replay2tick R1（X 从头前按着 → Z 打头 → Z 松开 → tick1 → X 松开再按 → tick2）现场与回放逐项相同 4 次（修复版现场 tick1 MISS、tick2 HIT；down 帧都带 action、actionUp 2 帧）。
确定性微差：同一次 keyup 的合并 up 与 actionUp 各算一次 correctedTrackTimeMs、recorder 按 timeMs 排序，一次录到 up@4507.824 排在 actionUp:secondary@4507.922 前（现场投递顺序相反），X 区间结束时刻差 0.1ms（本轮结果都相同）。建议时间戳只算一次、两处共用。

## 5. 对其它模式：零行为变化

onActionRelease 在 InputCapture.ts:308 是可选调用（undefined 时实参不求值）；唯一调用方 Gameplay.svelte:602，只有 osu 传 handleActionRelease（:685）；非 osu 的 toModelInput 返回 null 在补 action 前 return；重开 / 卸载先 input.detach() 再动 ruleset（:1044、:1447）。实跑 four-modes 4、39c-catch 15、39c-mania 2、24b（含 taiko SG）5 全绿。

## 拔线（服务器副本，整份，同一组 14 条：24e×2、v24e replay2tick、24c×3）

m1（isTrackingAt 改回 cursor.isDownAt）红 3（24e 反例 :143、24e 回放 :217、v24e R1 :207）；m2（Gameplay:685 handleActionRelease 改 undefined）同 m1；
m3（新，永不解锁）红 7（24e 正例 :177、v24e R1、24c blocked SG、24c interleave SG-A / AL-A / SG-B、24c replay R1 SG——都走「另一键头判定时没按着 ⇒ 立即解锁」，红得对），绿 7；
m4（新，记错键）首跑只红 2（反例被时序翻转掩盖），单独重跑 3 红；m5（新，ruleset 层忽略 actionUp）3 红同 m1。

## 6. 那条「24d 既有偶发」

是 `24d-clock-interpolation.spec.ts:139`「osu MU：beatLength=500 时两个真实观测点之间跨越的拍点必须逐一响过」：观测点 A 2259.7ms、B 20258.1ms，应跨 36 拍，节拍器只多响 29 拍。
A/B：纯 HEAD 与 HEAD + 24e 两槽同时跑（负载对称），整份各 --repeat-each=3：两边 42/42，:139 各过 3 次 ⇒ 与 24e 无关成立。
**但实现方说「该文件头注释记录了这条用例的历史偶发红（约 8% 概率）」——文件里没有这句**；头注释说的恰恰相反（24d 就是要在 500ms 下不漏拍）。漏 7 拍的机制没查明，属 24d 领域真实偶发，建议登记，别写成「既有已知偶发」。

## 8. 回归、稳定性、check

overlay 整份 15 份 63/63：24b 5、24bc 3、24c-blocked 2、24c-interleave 5、24c-replay 2、24e-rule 2、24e-replay 1、real-input 8、four-modes 4、slider-spinner-pooling 1、pause-fail 5、local-scores 3、39c-catch 15、39c-mania 2、39b 5。
24e 新 spec 最后改动后 5 轮全绿，但不说明稳定（见时序翻转）；实现方 3×3 在 02:35 改动前还是后核实不了。npm run check exit 0，1949/1949。

## 9. 关票判定与修法方向

canClose=false：票面验收 1（结果与官方一致）不成立；其余（修复前红、接线守护、回归、check）已具备。
修法：① 光标落在未判定的头圆内、且时间 ≥ 头时刻 − preempt 的首次按下就记 headHitAction / headHitTimeMs，与判定结果无关（None、Miss、note lock 都算）；② heldOnly（SG / AL 拦下的）按下不记（官方拦截器挡在 OnPressed 之前）；③ 两份 24e spec：X 改在头外按或头存活期之前按，并断言头是被 Z 判定的（hitEvents[0] 偏移落在命中窗内），另写 E3 形态正向用例；④ 合并 up 与 actionUp 时间戳只算一次共用。

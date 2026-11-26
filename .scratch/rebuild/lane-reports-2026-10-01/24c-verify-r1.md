# 24c 第 1 轮独立对抗核实（opus，v-24c-r1*；核实方分 3 段发来，leader 2026-09-26 落盘）

**结论：未证伪，无生产缺陷，canClose=true，D5 可核销。** 小的注释不实与建议不阻塞。
证据：`.tmp/v-24c-r1-specs/`（v24c-interleave / v24c-replay / v24c-tickonly 三份核实 spec）、`.tmp/v-24c-r1-work/`（全部运行日志、HEAD 录制的回放夹具 head-dumps/、变异脚本、npm-check.log）。
基线：HEAD b73afce（与实现方红检的 0536b31 在 src / tests 上无差）；overlay 三文件 Gameplay.svelte、OsuRuleset.ts、OsuRuleset.test.mts；每槽 tests/ 整体换回 HEAD 版再叠 24c 新 spec 与核实 spec；所有云端运行晚于源文件 mtime。

## 1. 合并 down/up 模型：够用，与官方「PressedActions 里有 Left 或 Right」等价

机制：`InputCapture.ts` 的 activeClickActions 在门之前维护、不看门放不放行；每个新激活的点击动作都发 down，up 只在集合清空时发一次（handleRelease）⇒「任意点击键还按着」与门无关。24c 补的是：全部松开后，被拦的那次按下也会打开区间。
真实键盘 / 指针事件实测（InputCapture → Gameplay 门分支 → OsuRuleset）：SG-A、AL-A（放行键按住期间被拦键按下、再松放行键）仍按下、tick 命中；SG-B、AL-B（被拦键按住期间放行键按下再松开）仍按下、tick 命中；转盘 SG（被拦键按住画两圈旋转 >600°，松开再画一圈 <30°）。修复版 5/5，repeat-each=4 下 28/28。
SG-A / AL-A 纯 HEAD 也绿（证明合并模型语义），修复检测器是 SG-B（纯 HEAD 红 :207）、AL-B（:240）、转盘（:296 旋转量 0）。
官方 `SliderInputManager.cs:239-247`、`:281-290` 有 timeToAcceptAnyKeyAfter 规则（头判定时另一键已按着就只认打头键，直到另一键松开一帧）。上述场景头判定时另一键都没按着，与本仓一致。
**既有简化（非 24c 引入）**：本仓不建模这条规则（`OsuRuleset.ts:40-43` 已注明）——SG 下「长按被拦键、只点放行键打头」本仓能保住滑条跟随，官方不能；比注释里「不影响正常演奏」稍重。HEAD 与修复版相同。

## 2. 回放保真与兼容

官方形态：ReplayRecorder 是 KeyBindingContainer 的直接子级（RulesetInputManager.cs:55），InputInterceptor 进的是 content（:61、:67-69；DrawableRuleset.cs:183-190、:199），输入队列反转后 recorder 排在整个 content 之前（KeyBindingContainer.cs:62-72、CompositeDrawable.cs:395-403 / :1428-1432），recorder OnPressed 返回 false 不拦（ReplayRecorder.cs:63-68）⇒ **官方录拦截前的原始按键，重看时再 apply mods 重新拦截**。
本仓：门的决定作为 heldOnly 烘进帧，重看时门不生效（Gameplay.svelte:963 isWatching 直接返回）。线性播放两者等价；seek 后本仓更稳（官方回退清 LastAcceptedAction，InputBlockingMod.cs:70-71）。设计分歧，不是缺陷。
端到端（v24c-replay，SG / AL 各一条，120px 滑条、tick 在 4000 / 6000，打一局再从排行榜重看）：R1 修复版现场与回放 scoreResultCounts 逐档相等、结果序列相等、头偏移逐位相等、总分 736,658 相等，IDB 回放恰有 1 帧 heldOnly；R1 纯 HEAD 保真也成立但红在绝对值 :207。
R2 跨构建：纯 HEAD 录的回放（5 帧，无 heldOnly）写进修复版 IDB 重看，逐档 / 序列 / 头偏移 / 总分都等于当初 HEAD 现场（162,284）⇒ 旧回放行为不变。静态：OsuRuleset.ts diff 只插 :872-874 一条早退；codec 不检查 action 形状；formatVersion 未 bump、heldOnly 可选；只有 ReplayPlayer 读帧。
（核实方第一版比 tick / 尾 timeOffsetMs 过严——判定帧 rAF 落点带来几 ms 差，HEAD 与修复版都这样，已改为只比结果序列与头偏移。）

## 3. 官方出处：全部对得上

InputBlockingMod.cs:46 / :76 / :102 / :111-113 / :115-117；KeyBindingContainer.cs:322 / :329（分发之前 Add）/ :337-341 / :391-404；SliderInputManager.cs:216 / :255；DrawableSpinner.cs:309（:304-316）；OsuInputManager.cs:22。
路径更正：`osu.Game.Rulesets.Osu/OsuInputManager.cs`（道文件写的 UI/ 下不存在；实现方写的对）。

## 4. 修复前红

纯 HEAD b73afce 空 overlay（overlayFiles=0，槽位 src md5 与 git show HEAD 一致）：24c 新 spec SG / AL 都红在 :195 expect.poll（Expected true / Received false）——行为断言，不是前提或钩子消失。删掉中间 poll 的变体上两条都红在 tick 断言 :200（LargeTickHit 期望 1 实得 0）。

## 5. 拔线（服务器副本，整份，OW_E2E_GPU=1）

未变异基线：24c 2/2、交错 5/5、回放 4/4、回归 85/85。
- m1 OsuRuleset.ts:871 heldOnly 不 recordDown：红 24c SG/AL、SG-B、AL-B、转盘；绿 SG-A、AL-A。
- m2 Gameplay.svelte:630 注释掉 applyInput(heldModelInput)：上面 5 条 + 回放 R1 SG/AL 红；SG-A、AL-A、R2 绿。
- m3（新，门失效方向）Gameplay.svelte:629 不设 heldOnly：只红 24b osu AL :198、osu SG :564（被拦物件判成 Great），其余 13 条绿。
- m4（新，门失效方向）OsuRuleset.ts:874 注释掉 heldOnly 早退：同 m3。
⇒ 两处接线的两个方向都有精确红的端到端守护。

## 6. AP + AL/SG

读码无行为问题：toModelInput 无条件返回新对象；改写 applyInput 的只有 replay/patch.ts:33 / :59；官方 OsuModAutopilot 与 InputBlockingMod 互不列为不兼容；坐标覆盖与 AP 分支同形且必要；门分支不写 __owApAppliedInputKinds（24b AP 回归绿）。

## 7. npm run check 与回归面

本机完整链 exit 0：check-style-blocks ok、svelte-check 1083 文件 0 错 0 警、tsc 通过、test:unit 1931/1931（三条新单测 ✔）。
回归面（HEAD b73afce + 24c overlay，tests/ 换回 HEAD）：85 passed / 0 failed——24b 5、24bc 3、24d 14、32b 16、36b 7、39b 5、four-modes 4、hitsound-loops 3、hitsounds 3、osu-pooling 1、slider-spinner-pooling 1、osu-tracer 2、pause-fail 5、rate-wiring 4、real-input 8、results-delay-focus 1、local-scores 3。
新 spec 稳定性：实现方 12/12 为主证据，核实方抽检 28/28 等无反例。

## 8. 关票判定：canClose=true

小的不实与建议：(1) spec 里「整条滑条只有 25 osu!px 长」实为 80px；(2) 头注释称「关键那次 expect.poll 给了显式 timeout」，实际 :190-195 那次没有（默认 5000ms）；(3) 注释没提打头键规则；(4) 转盘只有单测守护，核实方的 v24c-interleave 转盘用例在 m1 / m2 下精确红、R1 / R2 回放用例也有价值，可交实现方落进 tests/24c-*；(5) 打头键简化是否登 DEBTS 交 leader。
收尾：v-24c-r1a / r1b / r1b-m1..m4 已 cleanup + 点名 rm -rf，根分区剩 6.2G；本机零改动；子 agent 0 次。

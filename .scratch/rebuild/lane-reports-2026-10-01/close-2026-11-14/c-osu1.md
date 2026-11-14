# c-osu1 段报告：47v → 54

分支 `impl/c-osu1`：从 `<pruned>` 起，交付前两次并入集成分支（`5e7b5ec7`、`76942f99`）。证据在同名子目录 `c-osu1/`。

交付后，协调方裁定把两条范围外发现在本分支一并做掉：
- `8cf97b44`（47v）：autoplay 转盘照官方先除以 mod 速率；
- `1ded944d`（51 R3 P1-43）：24c-blocked 闪红断言的测试竞态。

之后再并入集成分支 `0b448066`（合并提交 `d694fb72`）。合并后 check 9104/9104，本机 18 个 spec 105/105 通过。详见文末「交付后追加」。

| 票 | 处置 | 先红用例 |
| --- | --- | --- |
| 47v | 做了（`24219eb7`） | `OsuRuleset.spinnerRate.test.mts`「DT（1.5）下同一条光标轨迹的旋转量是无 mod 的 1.5 倍…」：期望 2700，实际 1800 |
| 54 | 做了（`182eb902`），两条都照 brief | 第 1 条 `mania/barLines.test.mts`「180 BPM … 边界上不多出一条」：多出一条 5333.333333333332；第 3 条 `OsuRuleset.test.mts`「开始前 100 ms 在头上按住左键 …」：S − 100 时跟随态为假 |

两张票都没有动现有的数值夹具。全量单测改前 9043 条，改后 9054 条，并入集成分支后 9102 条，全部通过。mania / taiko 现有的小节线夹具和转盘夹具逐条不变。

## 47v 转盘旋转乘游玩速率

### 核对（brief ↔ 代码 ↔ 官方）

- 本仓改前：`src/modes/osu/OsuRuleset.ts` `advanceSpinner` 的手转路径里，`delta` 是归一化后的原始角度差，直接进 `reportSpinnerDelta`（整圈数 / tick / bonus）和 `currentRotationDeg`（视觉旋转），两处都没有速率因子；`reportSpinnerDelta` 里也没有。与 brief 一致。
- 官方 pinned-b11b274d：`osu.Game.Rulesets.Osu/Skinning/Default/SpinnerRotationTracker.cs:94-111`。`AddRotation` 先 `double rate = gameplayClock?.GetTrueGameplayRate() ?? Clock.Rate; delta = (float)(delta * Math.Abs(rate));`（`:106-107`），之后 `currentRotation += delta` 与 `Result.History.ReportDelta(Time.Current, delta)` 用的是同一个已乘速率的值（`:109-110`）。
- `osu.Game/Screens/Play/GameplayClockExtensions.cs:14-23`：`GetTrueGameplayRate` = 时钟方向符号 × `AdjustmentsFromMods.AggregateFrequency` × `AggregateTempo`，注释写明不含 seek 和用户调整。
- 本仓对应的来源是 `getGameplayRate()`，`HitEvent.gameplayRate` 也读它。`Gameplay.svelte` 的 `primeGameplayRate` / `syncGameplayRate` 只推 `sampleRateMode(rateMode, …)`（mod 速率）；用户回放倍速只进 `clock.setUserRate`，到不了 ruleset。`replay/resimulate.ts` 也只推 mod 速率。
- RPM：官方 `DrawableSpinner.cs:328` `spmCalculator.SetRotation(Result.TotalRotation)` 用的是同一份旋转量，读数跟着速率变。本仓 `computeSpinnerRpm` 读 `totalRotationDeg`，改后自然跟着变。
- SO：官方 `OsuModSpunOut.cs:43-52` 先用 `ElapsedFrameTime / Clock.Rate` 换成墙钟时间，再经 `AddRotation` 乘回速率；按谱面时间算就是 1.01 × SpinsRequired × 360° / Duration。本仓 `spunOutDeltaDeg` 本来就按谱面时间算，不经过新加的乘法。

### 改动

`advanceSpinner` 的手转路径：每个采样的归一化增量先乘 `|getGameplayRate()|`，再进两个累加器。一帧内消费的采样共用这一帧的速率，与官方每帧一次 `Update` 同粒度。本仓 ruleset 不倒着跑（回退靠重新积分），所以方向符号恒为正。

### 先红 / 改后

- `c-osu1/47v-red.txt`：5 条里 4 条红（DT、HT、RPM、回放用户倍速）。SO 那条是护栏，改前就是绿的。
- `c-osu1/47v-green.txt`：5/5 绿。
- 回放用户倍速那条怎么测：用户倍速不进 ruleset，在 ruleset 这个接缝上只表现为外层每帧推进的谱面时间翻倍。用 `ReplayPlayer` 分别以 16 ms 和 32 ms 的外层步长回放同一份帧，DT 下两次都是 2700°。

### 浏览器里看（截图 `c-osu1/shots/*DT-spin*`，读数 `c-osu1/shots/readings.txt`）

DT 局里，光标按谱面时间匀速转（每谱面 ms 1.5°）。改前 RPM 约 250（两次 252 / 244 / 248 / 251）；改后约 370（377 / 370 / 369 / 378），是改前的 1.5 倍。改后多算的旋转量够得着 bonus，盘面上出现 bonus 计数「150」，改前没有。

## 54 小节线容差、滑条开始前的跟随态

### 核对

第 1 条（小节线）：

- 本仓改前：`src/modes/shared/barLines.ts:15` `EPSILON = 1e-3`，`:18` 判相等用 `<`，`:23`「几乎大于」写成 `a − b > −1e-3`，`:57` 用 `Math.round`。与 brief 一致。
- 官方 pinned-b11b274d：`osu.Game/Rulesets/Objects/BarLineGenerator.cs:73` `Precision.AlmostBigger(endTime, t)`，`:75` `Math.Round(t, MidpointRounding.AwayFromZero)`，`:80` `Precision.AlmostEquals(t, roundedTime)`。`t`、`endTime`、`roundedTime` 都是 `double`，走 double 重载。
- osu-framework pinned-framework-2026.629.0：`osu.Framework/Utils/Precision.cs:23` `DOUBLE_EPSILON = 1e-7`；`:59` `AlmostBigger(double, double) => value1 > value2 − ε`；`:86` `AlmostEquals(double, double) => |a − b| ≤ ε`。原移植用的 1e-3 是 `:18` 的 `FLOAT_EPSILON`，那是 float 重载的缺省值。

第 2 条（滑条开始前的跟随态）：

- 本仓改前：`OsuRuleset.ts` `isTrackingAt` 第一行在 `timeMs < slider.startTime` 时直接返回 false；循环音写的是 `active: slider.tracking`。
- 官方 `SliderInputManager.cs:72-76`：`Update` 每帧调 `updateTracking(IsMouseInFollowArea(Tracking))`。`:191` 把跟随进度夹到 [0, 1]，开始前跟随点就是头。`:263-270` 的 `Tracking` 条件只有三项（还没全判完或没过结束、位置有效、键有效），没有开始时刻门。`:283-289`：头没被点时左右键都算有效键。
- 滑条出现的时刻：`DrawableOsuHitObject.cs:124` `InitialLifetimeOffset => HitObject.TimePreempt`，`DrawableHitObject.cs:258` `LifetimeStart = StartTime − InitialLifetimeOffset`。
- 消费方另加的时间门：
  - `DrawableSlider.cs:245`：`Tracking.Value && Time.Current >= HitObject.StartTime` 才放滑动循环音。
  - `Skinning/FollowCircle.cs:39`：跟随圈的 press / release 动画在 `BeginAbsoluteSequence(Math.Max(Time.Current, StartTime))` 里起。本仓渲染器的 `followEventsOf` / `legacyFollowEventsOf` 已经取 `Math.max(tr.timeMs, s.startTime)`。
  - 旧版跟随圈的剩余时长：官方 `LegacyFollowCircle.cs:27` 是 `HitStateUpdateTime − Time.Current`。`BeginAbsoluteSequence` 不改 `Time.Current`，所以这里用的是真实的（可能早于开始的）切换时刻；本仓 `Math.max(0, s.endTime − tr.timeMs)` 与它一致，不用改。
  - FL：官方 `OsuModFlashlight.cs:71` 写 `Time.Current >= StartTime && Tracking`，本仓 `osuFlashlightSliderDim` 已有同样的门。
  - Relax：官方 `OsuModRelax.cs:104` 用 `IsMouseInFollowArea(slider.Tracking.Value)`，本仓 `relaxProbe` 按 `s.tracking` 选半径，两者一致。
- 打头键：官方 `DrawableHitCircle.cs:288-291` 光标悬停时的任何按下都写 `HitAction ??= e.Action`，与本仓 24e 的 `headHitPresses` 一致，开始前的按下同样记。

### 改动

- `barLines.ts`：容差改为 1e-7；「几乎大于」写成 `a > b − ε`，「几乎相等」改用 `≤`；取整改为半值远离零（输出上看不出来，照抄是为了逐字对应）。mania / taiko 的调用方不变，没有接线要改。
- `OsuRuleset.ts`：`isTrackingAt` 的下界改成 `startTime − preemptMs`；滑条循环音改为 `active: slider.tracking && trackTimeMs >= slider.startTime`。tick / 折返 / 尾仍然各在自己的时刻判，`advanceSlider` 在开始前照旧不扫嵌套物件。

### 先红 / 改后

- `c-osu1/54-1-red.txt`：小节线 180 BPM 那条红，输出是 `0, 1333.333…, 2666.666…, 4000, 5333.333333333332, 5333.333, 7333.333`，边界上多出一条；1000.0004 那条红，第 2 条小节线被吸成 1000。名义整数小节长那条是护栏，改前就是绿的。
- `c-osu1/54-1-green.txt`：mania 9/9、taiko `convert.barLines` 2/2、`barLineVisual` 6/6，全绿。
- `c-osu1/54-2-red.txt`：开始前追踪那条红（S − 100 时跟随态为假），对照组绿。`c-osu1/54-2-green.txt`：2/2。
- `c-osu1/54-3-sound-red.txt`：改了跟随态的下界、还没加循环音门时，循环音那条红（S − 100 时 active 为真）。`c-osu1/54-3-sound-green.txt`：3/3。

### 浏览器里看（截图 `c-osu1/shots/*-S+*.png`，读数 `c-osu1/shots/readings.txt`）

17b 跟随圈夹具（S = 1500）：S − 100 在头上按下，S − 50 起光标一直停在球下方 1.5 倍半径处（1× 之外、2.4× 之内），按住不放。

- 改前：`trackingTransitions` 为空，三张图（S + 60 / 200 / 450）都没有跟随圈。开始时刻按 1× 半径判，所以不在追踪。
- 改后：切换记在 1397 / 1410，即 S − 100 那次按下。跟随圈 S + 60 时还在放大，S + 200 和 S + 450 时完整罩住光标，扩展半径一直保持。S + 60 的圈比 S + 200 小，说明按下动画从开始时刻才起，不是从切换时刻起（`FollowCircle.cs:39`）。

### 视觉验证的轮数

两张票改的都是判定逻辑，看得见的后果都由官方逻辑直接决定，没有可调的视觉参数。我做了一轮改前 / 改后对照（每份截图 spec 各跑两次，两次的读数都在 `readings.txt`，PNG 是第二次的），看图结果与预期一致，没有要再改的地方，所以没有凑满三轮。跟随圈动画的逐帧时序由存量 e2e 17b E7 与 39m 跟随圈两条覆盖，本段跑了都通过。

## 本机 e2e

全部 `--gpu`（D3D11，独显）。

- 第一遍（`c-osu1/e2e-run1.txt`）@ `252de7fd`（已并入 `5e7b5ec7`），14 个 spec 共 66 条：63 过、3 红。命令：`node tools/local/e2e.mjs c-osu1 42650 --gpu --trace off --reporter=line,json tests/17b-osu-play-feedback.spec.ts tests/39m-osu-legacy-feedback.spec.ts tests/24e-slider-head-key-rule.spec.ts tests/gameplay-hitsound-loops.spec.ts tests/22h4-flashlight.spec.ts tests/gameplay-real-input.spec.ts tests/24e-replay-fidelity.spec.ts tests/24c-replay-fidelity.spec.ts tests/24c-interleave-held-state.spec.ts tests/24c-blocked-press-held-state.spec.ts tests/gameplay-osu-slider-spinner-pooling.spec.ts tests/22g-automation-mods.spec.ts tests/20b-mania-pooling.spec.ts tests/18b-taiko-hit-effects.spec.ts`
- 三条红的改前 / 改后对照（`c-osu1/ab-before.txt`、`c-osu1/ab-after.txt`）：每条 `--repeat-each 2`。改前用的是同一棵树，只把 `OsuRuleset.ts` 换回 `<pruned>`（`tools/local/mut-copy.mjs` 建副本，槽位 `c-osu1-pre`）。
  - `17b-osu-play-feedback:408` E6（tick miss 圆点没被采样到）：改前、改后各 2/2 通过。第一遍失败时页面快照里准确率 26.78% = 450 / 1680，只有 tick 判 LargeTickMiss、尾判 IgnoreMiss 才凑得出这个数，所以 ruleset 判对了，是采样器没抓到圆点。它也在 51 R3 回归的「两边都红」名单里（`code-review-2026-11-13/R3/regression/final-compare.txt:7`）。与本段无关。
  - `24c-replay-fidelity:164` R1 SG（读 `__owGameplayRuleset` 时游玩屏已经不在了）：改前、改后各 4/4 通过。与本段无关。
  - `24c-blocked-press-held-state:160`（「门拦下按下之后光标应闪红」）：改前 4 次红 1 次（AL），改后 4 次红 3 次（SG、AL、SG），失败信息完全相同。门的拦截计数每次都 +1，红的只是渲染侧的闪红记录。原因是测试本身的竞态，与 ruleset 无关，见下面「范围外发现」第 2 条。
- 第二遍（`c-osu1/e2e-run2.txt`）@ `54409a22`（已并入 `76942f99`，c-watch 改了 `Gameplay.svelte`），同一组 spec：66 条里 64 过、2 红。红的两条是 `24c-blocked-press-held-state:160` 的 SG 与 AL，都是「光标应闪红」；E6 与 24c-replay-fidelity 这一遍都通过。
- 闪红那条的竞态实验（`c-osu1/race-before.txt`、`c-osu1/race-after.txt`）：在改前、改后两个构建上，原 spec 与一份「seek 之后先等一帧再按」的临时副本（`c-osu1/race-frame-wait.tmp.spec.ts.txt`）各跑 ×4。原 spec 改前红 5/8、改后红 3/8；等一帧的副本两边都是 8/8 通过。所以这条红是测试的竞态，不是本段带进来的。原因与修法见「范围外发现」第 2 条。

## npm run check

并入 `76942f99` 之后：退出 0，单测 9102/9102。末尾 20 行见 `c-osu1/check-tail20.txt`。没有改任何 `.svelte` / CSS，impeccable 不适用。

## 受影响的 spec 面（给 leader 的全量回归）

- 47v：osu! 转盘在游玩速率不为 1 时的一切（DT / HT / NC / DC / WU / WD / AS 加转盘）。现在没有 spec 覆盖这一面：`git grep` 了 tests/ 里带速率 mod 的 spec 与带转盘的 spec，交集为空。速率为 1 时乘法是恒等，存量转盘 spec 不受影响（`17f-osu-argon-spinner`、`39f-legacy-spinner`、`22g-automation-mods`、`gameplay-hitsound-loops` 的转盘段、`gameplay-osu-slider-spinner-pooling`、`gameplay-real-input` 的转盘段、`24c-interleave` 的 SG 转盘段）。
- 47v 后续（`8cf97b44`）：autoplay 观看与 AP 下、带速率 mod 的转盘。新加的 `22g-automation-mods:273` 覆盖 AT + HT；AP 的 `24b-challenge-mods` 与逐帧时刻表的 `27-3-watch-controls` 也会走到改过的代码。
- 54 小节线：mania / taiko 的小节线（`20b-mania-pooling`、`20b-mania-scroll-settings`、`20j-mania-argon`、`39k-mania-legacy-stage`、`18b-taiko-hit-effects`、`21e-fail-visuals`、`24d-clock-interpolation`）。这些夹具都是整数拍长、整数红线时刻，输出不变。
- 54 滑条：凡是在滑条开始前就按住、光标落在头附近的 osu! 用例，跟随态的切换时刻（`trackingTransitions`）现在会落在开始之前，开始时刻改按扩展半径判；跟随圈动画、FL 压暗、循环音都有开始时刻门，可见时序不变。重点：`17b-osu-play-feedback` E7、`39m-osu-legacy-feedback` 跟随圈、`24e-slider-head-key-rule`、`gameplay-hitsound-loops`、`22h4-flashlight` E2c dim、`24c-*` / `24e-replay-fidelity`（回放保真）、`gameplay-osu-slider-spinner-pooling`。

## 范围外发现

1. **47v 之后，autoplay 在 HT / DC / WD 下转盘吃不满 bonus。**
   - 本仓：`src/replay/autoplay/osu.ts:28` 的 `SPINNER_ANGULAR_SPEED_DEG_PER_MS = 3` 按谱面时间匀速转。47v 之后计入的旋转量是每谱面 ms 3° × 速率。HT 下 OD 10 的 bonus 8 个只吃到 5 个，OD 5 的 10 个吃到 9 个；DT 不受影响（探针与读数见 `c-osu1/oos-autoplay-ht-bonus.txt`）。
   - 官方：`OsuAutoGenerator.cs:344-373` 的转速是墙钟每 ms 0.05 rad（约 477 RPM），帧角度用 `ApplyModsToTimeDelta`（`OsuAutoGeneratorBase.cs:58-66`，谱面时间差 ÷ 速率）。再经 `AddRotation` 乘回速率后，计入量恒为每谱面 ms 0.05 rad，与速率无关。
   - 修法：autoplay 的角速度按谱面时间除以当刻 mod 速率。`generateOsuAutoplayFrames` 现在只读 ruleset 状态、拿不到速率，需要接线。文件不在本段范围。现有 spec 没有覆盖到（autoplay + HT + 转盘的组合不存在），所以没有红。
2. **`tests/24c-blocked-press-held-state.spec.ts:201-217` 的闪红断言有竞态。**
   - 测试在 `seekToTrackTime(BLOCKED_PRESS_TIME_MS)` 之后立刻 `keyboard.down`。`requestSeek` 是同步的（`Gameplay.svelte:1968-1993`），光标层却在下一帧的 rAF 里才看到时间跳变，然后 `resetAfterSeek` 清掉待处理的闪红（`src/modes/osu/osuCursorLayer.ts:505-507`、`:582-589`）。按键如果早于这一帧到达，这次闪红就丢了。
   - 本机 32 Hz 帧下，改前 / 改后加起来红过 15 次（`c-osu1/ab-*.txt`、`c-osu1/e2e-run*.txt`、`c-osu1/race-*.txt`），与 ruleset 无关。
   - 修法：seek 之后先等一帧（`tests/helpers/gameplayReady.ts:153` 的 `waitForNextRenderFrame`）再按键。已经验证过：只加这一行的副本（`c-osu1/race-frame-wait.tmp.spec.ts.txt`）在改前、改后两个构建上各 8/8 通过。产品侧另有一个小差异：官方 `InputBlockingMod.cs:84` 的 `FlashColour` 不会因为 seek 被清，本仓在 seek 的同一帧里被拦下的按下不闪。
   - 这张 spec 来自 51 R3 / P1-43，不在本段范围。

上面两条，协调方已裁定在本分支一并做掉，见下一节。

## 交付后追加：两条范围外发现（协调方裁定）

### 1. autoplay 转盘照官方先除以 mod 速率（`8cf97b44`，归 47v）

- 改动：
  - `src/replay/autoplay/osu.ts`：转盘每一步的角度增量 = 谱面时间差 ÷ 上一步时刻的 mod 速率 × 角速度。照官方 `OsuAutoGenerator.cs:361-373` 的 `ApplyModsToTimeDelta(previousFrame, nextFrame)`，即 `OsuAutoGeneratorBase.cs:58-66`（谱面时间差逐个除以 `IApplicableToRate.ApplyToRate(startTime)`）。ruleset 计入时再乘回速率，所以计入量恒为每谱面 ms 3°，与速率无关。墙钟转速仍是 500 rpm，不改成官方的 0.05 rad/ms，现有夹具因此一条不变。
  - 生成器新增 `rateAt` 参数，不传就是 1。分发点 `generateAutoplayFrames` 只把它交给 osu!：官方四个模式的自动生成器里只有 osu! 的读速率（`git grep ApplyModsTo -- *AutoGenerator*.cs`）。
  - `Gameplay.svelte`：新增 `modRateAt(rateMode)`，即官方 `ApplyToRate(time)` 的连乘。恒定与 WU / WD 按时刻取；AS 取初值，因为官方 `ModAdaptiveSpeed.cs:160` 的 `ApplyToRate` 就是 `rate × InitialRate`。观看 autoplay（`armRulesetForRun`）与 AP（`setUpAutopilotMod`）两处生成帧时都传入；官方 `OsuModAutopilot.cs:68` 生成帧时也带 `drawableRuleset.Mods`。逐帧时刻表 `buildWatchStepFrameTimes` 原先就地写着同一个三分支表达式，改为共用这一份，行为不变。
  - `tests/helpers/input25e.ts`：`mapOsz25e` 加可选 `od`，缺省 5，现有调用方不变。
- 先红（`c-osu1/followup-47v-autoplay-red.txt`）：
  - 单测 `src/replay/autoplay/osu.test.mts`，夹具是 OD 10、3 秒的转盘。按官方 `Spinner.cs:66-77`，SpinsRequired 为 11，bonus 为 8 个。
    - 「HT / DC / WD 吃满 8 个 bonus」：改前 HT 只吃到 5 个。
    - 「DT 下整圈数与无 mod 相同」：改前 37 ≠ 24。
  - 端到端 `tests/22g-automation-mods.spec.ts:273`「AT + HT 吃满 8 个 bonus」：用只改了生成器、游玩屏还没接线的构建跑，`hit` 为 5/8。
- 改后（`c-osu1/followup-47v-autoplay-green.txt`）：
  - 单测 7/7；调用生成器的 11 个单测文件共 113 条全部通过。
  - 接线后 AT + HT 端到端 ×4 通过。
- `Gameplay.svelte` 只改了 `<script>`。impeccable `detect --json` 改前、改后都是 `[]`（`c-osu1/followup-impeccable-Gameplay.json`）。
- 可见后果：慢速 mod 下 autoplay 的光标转得比以前快，墙钟转速恒为 500 rpm；DT 下转得比 47v 之后慢，与官方一致。这里没有可调的视觉参数，没有另做截图轮。

### 2. 24c-blocked 闪红断言的测试竞态（`1ded944d`，只改测试）

- `tests/24c-blocked-press-held-state.spec.ts`：seek 之后先 `waitForNextRenderFrame`，再按被拦的键。
- 本机 `--repeat-each 4` 下 SG / AL 8/8 通过（同在 `c-osu1/followup-47v-autoplay-green.txt` 第 3 节）。改前同一条红过 15 次，见上一节。
- 产品侧的差异没有改：官方 `InputBlockingMod.cs:84` 的闪红不会因为 seek 被清，本仓在 seek 同一帧被拦下的按下不闪红。协调方已另开 66 号票。

### 并入 `0b448066` 之后

- `npm run check` 退出 0，单测 9104/9104（`c-osu1/followup-check-tail20.txt`）。
- 本机 e2e（`--gpu`，`c-osu1/followup-e2e-run3.txt`）：105/105 通过。范围是 18 个 spec：
  - 前两遍的 14 个；
  - 加上 AP 的 `24b-challenge-mods`；
  - autoplay / 回放按键反馈的 `25e-playback-input-feedback`；
  - 逐帧时刻表的 `27-3-watch-controls`；
  - 回放失败的 `27-2-replay-fail`。
- 前两遍出过红的 `17b` E6、`24c-replay-fidelity` R1、`24c-blocked` SG / AL，这一遍都通过。
- 命令：`node tools/local/e2e.mjs c-osu1 42650 --gpu --trace off --global-timeout 5400000 --reporter=line <18 个 spec>`。

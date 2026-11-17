# c-repro1：93 / 113 / 97 复现取证

分支 `impl/c-repro1`，起点集成分支 `12705094`。证据在 `c-repro1/<票号>/`。

## 93：43m-c E1「主线程最长脚本 < 50 ms」

**处置：already-fixed（124，6542d9e3）；测试仪器补一条（红消息带最长那一帧）。产品与阈值不动。**

- 核对：断言在 `tests/43m-c-global-selection.spec.ts:1072`（`maxScriptMs < 50`），量的是按住 ← 30 步窗口内 Long Animation Frames 里最长的一段脚本。票面红读数 52–145 ms 都在 124（6542d9e3，F-01 解包解析挪进 Worker）之前取得，符合分诊说法。
- 读数（按分诊步骤 1，当前集成分支 `12705094`，`--repeat-each=10`）：
  - 远端 4090 D（Linux，ANGLE NVIDIA）：10/10 绿，`maxScriptMs` = 38、15、19、18、20、23、18、20、21、23，最大 38 < 50。
  - 本机 `--gpu`（RDP 会话 rAF 约 31 Hz，D3D11 RTX 4060）：10/10 绿，`maxScriptMs` = 20、24、18、32、18、25、37、31、27、22，最大 37。
  - 两边按住期间都有若干 ≥ 50 ms 的 Long Animation Frame（整帧 50–213 ms），但调起者全是 `FrameRequestCallback`，script 段 6–70 ms（最大一帧 70 ms 里是整帧不是单段脚本），其余是 render 段（浏览器自己的样式 / 布局 / 绘制，11–86 ms）；与 `commitsRel`（约 340–375 ms 与松开之后）不对齐。这是 E1 注释里早已说明的「整帧随机器快慢变」，不是单段长脚本，所以判据只看单段脚本是对的。
- 判读：按分诊第一条分支（≥ 9/10 绿且最大值 < 50）→ 关为 already-fixed，引用 6542d9e3。红读数不再复现。
- 分诊步骤 3：`maxScriptMs` 的失败信息现在带最长那一帧的 `t`（相对按下）、`d`、script / styleLayout / render、`inv` 与 `commitsRel`。验证：把阈值临时改成 5（临时分支 `tmp/c-repro1-93red`，`4cd9fe35`，不并入）远端跑一遍，红消息原文：
  `最长那一帧：t=1835 d=74 script=30 styleLayout=3 render=46 inv=FrameRequestCallback；提交时刻 commitsRel=[358,3105]`，`Expected: < 5 / Received: 23`（`93/red-threshold5-remote.log`）。
- 提交 `<pruned>`。

## 113：46b 之后三处残留

分诊已把第 1 条（三角纹）、第 3 条（logo 推屏晚一帧）定为 wontfix-reject，本次只取第 2 条的读数。

**处置：第 2 条不改产品，建议关为 wontfix；与分诊给的字面判据（p95 < 0.3 ms）有出入，理由如下，留给 leader 确认。**

- 核对：`src/shell/cursorDisplay.ts:226-237` `resolveHoveredProvider` 在 `providers.size > 0`（只有游玩屏登记，`Gameplay.svelte:2335`）时每帧 `host.elementFromPoint`，说法成立。
- 读数一（逐次调用，远端 4090 D，osu! 谱面游玩 20 s，1172 帧，包装 `Document.prototype.elementFromPoint` 前后取 `performance.now()`，紧接着的第二次同参数调用作「布局已干净」对照）：
  - 单次耗时 p50 1.4 ms、p95 2.0 ms、max 2.3 ms；干净状态下第二次调用 p50 0、p95 0.1 ms；所以 1.4 ms 全是被逼出来的同步样式 / 布局重算。
  - 同帧里有写入在先（HUD 文本等）：每帧都是脏的。`getBoundingClientRect`（`contains` 里读舞台矩形）p95 0.1 ms，可忽略。
  - 按字面判据（a）p95 < 0.3 ms 不满足，每帧占 60 Hz 预算 9%（p95 12.6%）。
- 读数二（成对净代价，远端同一局游玩里交替 5 轮 × 8 s，stub = 直接返回舞台元素，命中结果相同；CDP `Performance.getMetrics` 差值 ÷ 帧数）：
  - 每帧 TaskDuration：real 平均 5.65 ms（含第一段暖机 7.58）、stub 5.42 ms；去掉第一段暖机后 real 5.17、stub 5.42，差值落在噪声内（±0.25 ms），净增 ≤ 0.23 ms/帧（≤ 1.4% 预算）。
  - RecalcStyleDuration：real 0.87、stub 1.01 ms：强制重算只是把本来要在帧尾做的样式重算提前到了读取点，没有多做一遍（HUD 的写入都在 rAF 回调里、读取之前或之后各一批，重算总量不变）。
- 判读：逐次读数很大，但那是「提前付账」不是「额外付账」；净代价在噪声内、< 3% 预算。再考虑做法首选「指针静止且提供者不变时复用上一帧结果」：游玩中暂停层、休息层、结算过渡会在指针不动时盖到舞台上，命中目标因 DOM 变化而变，置脏只能挂 MutationObserver，而游玩的 HUD 每帧都有 DOM 变化，等于每帧都脏，复用不到；节流又会让悬停判定滞后。收益近零、风险实在，所以建议关闭。
- 读数只在远端（Linux + NVIDIA）；本机 rAF 31 Hz 的会话下没取（本机浏览器锁排队 3 个会话，且净代价要的是同条件对比，本机帧率会让每帧预算占比不可比）。若 leader 要本机一档，用 `113/paired-ab.spec.ts.txt`（去掉 `.txt`，放回 `tests/zz-*.spec.ts`）本机跑即可。
- 相关：140 item 4 的成对重测可并入这条读数。

## 97：线性斜坡丢起点值？

**处置：读数 0/400，无证据 → wontfix，不改 `rampFrequencyTo`；只订正注释（分诊要求的「无论如何都做」）。**

- 核对：`src/engine/AudioClock.ts:725-745` 仍是 `cancelScheduledValues(now)` + `setValueAtTime(起点, now)` + `linearRampToValueAtTime(终点, now+duration)`，排在 `source.playbackRate` 上，与分诊所述一致；`failSequencer.ts` 注释确实过时（72 之后低通与音高斜坡同一锚点一次排好，`Gameplay.svelte:2300-2312`）。
- 微基准（`97/linear-ramp-microbench.spec.ts.txt`，照 c-play3/72 的 `ap-race-gap.spec.ts.txt`）：每次新建循环 `AudioBufferSourceNode`，复位 playbackRate 到 1，同一 `now` 上排与 `rampFrequencyTo` 同序的事件，两次插入之间主线程忙等 gap ∈ {0, 1, 3, 10} ms，之后每 3 ms 读 `playbackRate.value`，取起点后 60–300 ms 的样本反推起点值（线性斜坡 V0 = v / (1 − t/2.5)，v0 = 0.5），V0 ≈ 1.0 记丢失。每格线性 100 次、对照（`setValueAtTime` + `setTargetAtTime`，72 查到会丢的写法）60 次。
  - 本机 `--gpu`，16 个忙等进程（拿到浏览器锁之后才起、跑完按 PID 杀；`burn-ctl.mjs` 取自 02g D261）：线性 **0/400**；对照 15/240 丢（`97/local-loaded16-gpu.txt`）。
  - 远端 4090 D 空闲：线性 **0/400**；对照 9/240 丢（`97/remote-idle.txt`）。
  - 对照组仍能读出丢失，所以 0/400 是仪器能抓到时的 0，不是读不出来。分诊判读分支「0/310（含负载）→ wontfix，只做注释订正」。
- 注释订正：`failSequencer.ts` 文件头（原 :15）与 `lowpassFollow` 动作说明（原 :62-63）改为现实：低通与音高斜坡同一个锚点一次排好；序列器仍每帧发 `lowpassFollow`，执行端只在扫频走完时落 300 Hz；暂停发 `lowpassHold`。没有行为改动。
- 提交 `bd80bf14`。

## check

`set -o pipefail; npm run check` 退出 0（见下，末尾 20 行）。

### 113 补：本机 --gpu 一档

本机（RDP 会话 rAF 约 31 Hz，D3D11 RTX 4060）同一份成对微基准，5 轮 x 8 s（113/local-gpu-paired-ab.txt）。读数受别的会话负载漂移影响大（后半段整体从 5-6 ms 掉到 2.3-2.6 ms/帧），只看相邻配对：real 减 stub 的每帧 TaskDuration 为 +0.47、-0.14、+2.3（负载漂移段）、-0.14、+0.29 ms，稳定的几对在 0.3 ms 内。与远端一致：净代价在噪声内。

## check（set -o pipefail; npm run check，退出 0）

```
✔ storyboardOnlyHasVideo：视频与精灵并存为 false (0.6239ms)
✔ storyboardOnlyHasVideo：视频与采样并存为 false (0.628ms)
✔ storyboardOnlyHasVideo：Video 图层里的普通精灵不是 StoryboardVideo，为 false (0.7879ms)
✔ storyboardReplacesBackground：谱面背景文件为 null 或空串时为 false（Storyboard.cs:92-93） (0.8025ms)
✔ storyboardReplacesBackground：故事板 Background 层有同名元素时为 true，大小写不敏感（Storyboard.cs:96-98） (0.9567ms)
✔ storyboardReplacesBackground：同名元素只在 Foreground 层时为 false（只看 Background 层，Storyboard.cs:98） (0.7913ms)
✔ storyboardReplacesBackground：同名视频在 Video 层时为 false（视频不在 Background 层） (0.4428ms)
✔ storyboardReplacesBackground：Background 层里没有同名元素时为 false (1.2742ms)
✔ storyboardMustAlwaysBePresent：空故事板为 false (1.4044ms)
✔ storyboardMustAlwaysBePresent：Overlay 层有元素（哪怕没有命令）为 true (0.8919ms)
✔ storyboardMustAlwaysBePresent：只有 Foreground 精灵为 false；任一层有采样为 true (0.9552ms)
✔ storyboardMustAlwaysBePresent：Video 层的视频不算 (0.4196ms)
ℹ tests 9644
ℹ suites 0
ℹ pass 9644
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 53437.6642
```

# c-ins1 报告：47l、55

分支 `impl/c-ins1`。基点 `9fd43737`，两次并入集成分支 `rebuild/lanes-2026-10-01`：`d4258ebc`（合并提交 `26d71dc4`）、`76942f99`（合并提交 `fd383ffe`），都没有冲突。只改测试与测试辅助，没碰 `src/`。
提交：`47l` 两个（`c28f9107`；最后一轮负载补的 39m 命中圈采样器顺序 `83b6ebed`）；`55` 按 (a)(b)(c)(d) 各一个（`7dab4fe9`、`<pruned>`、`47fc2c5f`、`a06ef1b9`；(d) 另有只改注释的 `70713363`）。文件互不重叠，(d) 可以单独丢掉，见下。证据在同名目录 `c-ins1/47l/`、`c-ins1/55/`。

## 先说坏消息与要你定的事

**1. 55 (d) E9：取证指向产品，不是仪器。我把仪器修好、判据不动，E9 在本机 16 个忙等进程下仍会偶发红，acceptance 里「四条 ×5 全过」这一条 E9 没满足。**

- HEAD 的 E9 在本机其实是盲的。主线程 ScriptProcessor 采样自己的基线最大差就有 0.13–0.16（纯 440 Hz 正弦只有 0.0113），3 倍界限成了 0.45。把「入口断开 120 ms」和「叠 50 ms 的 0.5 直流」两个人工缺陷各装一遍：用 HEAD 的采样器（ScriptProcessor）读，E9 比基线 1.13 倍、2.30 倍，**两个都绿**（`c-ins1/55/e9-old-tap-blind-to-mutants.txt`）。远端读到的 0.057–0.23 多半是在基线没被噪声抬高的机器上露出来的界面采样起音（下一条）；这是推断，远端我够不着。
- 换成音频线程 AudioWorklet 之后读数是真的（块不丢，gaps 0）。露出来的第一层是界面采样：点删除钮、点取消钮时 4–5 个采样同时起（峰值 0.39–0.48），起音在输出上是 0.047–0.066 的相邻差，本机取证与对照 17 次（无负载 7、16 个忙等进程 10）全部超过 0.0339，最大差的那一块与采样起点同一时刻（`c-ins1/55/e9-unmuted-forensic-8-runs.txt`）。这是测试设计问题（E9 量的是整个输出，要看的是音乐链）。做法：E9 开头把音效音量写成最小的非零档 0.01（产品自己的设置，`quietEffectVolumeInStore`）。**不能写 0**：音效音量为 0 时官方 `MusicController.Duck` 整段不做（`MusicController.cs:298-300`），本仓照做（`AudioManager.ts:220`、`musicDuck.ts:116`），确认框就根本不压低音乐了，E9 会变成空转（我第一版就这样写过，钩子 `__owMusicDuckState` 一直没有）。
- 第二层才是要你定的：界面采样隔掉之后，输出里还剩 1.0–3.5 倍基线的最大差，量的是 duck 自己。
  - 无负载 1.0–2.1 倍（8 次）；16 个忙等进程 ×5（F2）：1.50 / 2.16 / 2.38 / 2.66 / **3.52（红，0.0397 对上限 0.0339）**；取证 ×5（Q）：1.49 / 1.95 / 2.33 / 2.15，另有一次 **2.27 的爆发（峰值 1.31、连续三块，最高一块 rms 0.92）**，落在恢复扫频结束到摘低通之间；两次诊断对照 2.8 / 2.7。负载下共 12 次，2 次超过 3 倍。全部发生在连续样本之内（gaps 0）→ 票面规定「突跳出现在连续样本之内 ⇒ 产品问题，停下开票」。
  - 因果实验（`c-ins1/55/e9-lead-causal-experiment.txt`）：duck 的曲线起点取的是主线程读到的 `ctx.currentTime`，音频线程应用它时已经过去，延迟随负载变长。在变异副本里把 `musicDuck.ts` 的 `volumeTo` / `cutoffTo` 里 `const now = ctx.currentTime` 加 50 ms（lead），16 个忙等进程 ×6：比基线 1.18 / 1.79 / 1.09 / 1.18 / 1.07 / 1.34 倍；同一份构建不加（none）×6：2.30 / 2.96 / 2.35 / 2.60 / 2.43 / 2.72 倍。即残余的最大差主要来自这一条。2.27 的爆发我只在取证里见过一次，没有证明它同源。
  - **建议开产品票**：duck 曲线起点加前置量（改 `musicDuck.ts` 的 `volumeTo` / `cutoffTo` 两行；`trackFilters.ts` 的 `scheduleExit` 用同一做法，载入屏扫频是否同样受影响我没查）。这在本票范围外（只读证据），修了之后 E9 才能稳定绿。
- 落地方式：(d) 单独成一个提交。它是第一次真正能看见 duck 输出的探针（两个人工缺陷在新写法下 10.7 倍、26.6 倍，都红），我倾向保留；你要是不想让一条已知会偶发红的用例进集成分支，丢掉那个提交即可，别的三项互不依赖。远端 ×5 它大概率还是红，红的是上面那个产品问题，annotation 里 `top` 一行会直接给出是点开、恢复还是摘低通那一刻。

**2. 55 (c) 的「按下还没被记下」分支本机没有复现。** 16 个忙等进程 ×5，每次 `e1-before-processed-press-*` 都是 `skipped=0`，所以远端那种 dt≈2 ms 读到位移 0 的样本我没能在本机造出来；该分支靠机制论证（每个样本在同一帧里带「这一帧开始时 ruleset 已记下的按下」，没记下的只记账）加两个变异（shake0、late 都红）证明判据仍咬得住。远端 ×5 如果 E1 还红，先看 annotation `e1-before-processed-press-*` 与样本里 `rejectedTimesMs`。

**3. 47l 之外多修了两处同一族的毛病，都在票面文件范围内：** E7 一个一直潜伏的闪红（跟随圈在 `[滑条开始−5, 滑条开始)` 的帧里没画，精灵 alpha 是初值 1，旧断言却要求 alpha≤0.001；只在画出来的帧断言，画出来、还没按下的帧照旧要求 0）；39m「命中圈（皮肤 Version 1.0）」本机无负载全文件跑里红过一次（`dispatchRealtimeInputUntilTimedIn` 的超出量 41–91 ms 对阈值 40，重试用尽），39m 里两处实时按键一并改成页内到点派发，阈值与重试次数不变。最后一轮负载 ×5 里同一条（V1.0）又红了一次，换了一个原因：采样器在按键之后才启动，这一次往返落在命中后的 240 ms 窗口里，窗口内只读到 4 个样本（要求 ≥ 5）。改成采样器先开、按键后（见 47l 一节最后一条）。

**4. 35c ① 本身分不出 `handleHideRow` 的重选分支（旧有的判别力问题，不是这次改出来的）。** 我想用产品变异再证一遍新写法咬得住回落，装了两个变异（`handleHideRow` 里重选改成同集合最后一个可选难度 `hidelast`；隐藏之后不重选 `hidenone`），① 两个都**绿**（变异副本、无负载，`c-ins1/55/35c-product-mutants.txt`）。探针读数：`handleHideRow` 里 `flushPending()` 之后全局选中已经是 `m1.osu`、被隐藏的是 `m2.osu`，`SongSelect.svelte:2325` 的比较不成立，`:2328-2335` 的重选没走——选中是被别的路径先换成 m1 的。①的库里只有这一个集合，我读码的推断是 `runEmptySelectionFallback` 的 ⑤（`SongSelect.svelte:2067-2081`，库里只剩一个可见集合就选它）在 `sortedRows` 重算时先动手，结果恰好也是同集合第一档。所以 ① 守的是端到端的结果（隐藏选中的难度之后选中落在同集合第一个），守不住 `handleHideRow` 这个分支本身。要让它守得住，得给 ① 加第二个集合让 ⑤ 不触发；`35c-selection-fallbacks.spec.ts:286-290` 里作者对 ② 明说过「不要为此加长夹具」，这是你的取舍，我没动。规则本身（`reacquireAfterHide`）有单测 `src/screens/songSelectReacquire.test.mts`，没有变化；`handleHideRow` 把它接上的那几行，① 之外有没有用例守，我没查。

## 总览

| 票 | 处置 | 先红的用例 → 后绿 |
| --- | --- | --- |
| 47l | 做完。两处根因：钩子读晚了（游玩屏结算卸载后 `__owGameplayRuleset` 就没了）；E6 的按键超出量含协议往返。另补一处同族的：39m 命中圈的采样器在按键之后才开 | 停采样与读摘要之间插 1.5 s：旧写法四条全红「没有 __owGameplayRuleset」，新写法四条绿。命中圈：按键之后插 300 ms，旧写法窗口内样本 0 红，新写法绿 |
| 55 (a) | 做完 | 第一次 Escape 推迟 300 ms：旧写法红在 `getByTestId('gameplay')` 找不到，新写法该次作废、第二次通过 |
| 55 (b) | 做完。取证落在「点击落到行内别的元素」，不是产品缺陷 | 列表滑入拖慢到 0.3 / 0.25 倍：旧写法红在选中仍是 MultiFirst，新写法绿。产品变异我没造出红，见上第 4 条 |
| 55 (c) | 做完（见上第 2 条）。已记下之后的样本全部吻合曲线，不是产品问题 | 渲染器摇晃恒为 0、渲染器晚 40 ms 才画：新写法红 |
| 55 (d) | **仪器修好、判据不动；E9 仍会偶发红，原因在产品，见上第 1 条** | 入口断开 120 ms：10.7 倍；叠 50 ms 直流：26.6 倍；HEAD 版对这两个都是绿的 |

## 47l

- 核实：票面的说法成立。`__owGameplayRuleset` 由游玩屏装、卸载时摘（`Gameplay.svelte:2272-2283`），最后一个物件判完后 `RESULTS_DISPLAY_DELAY_MS`（1 s，`gameplayPlayState.ts:97`）游玩屏就结算卸载；`stopSampler` 与 `readRuleset` 是两次协议往返，往返总和超过 `untilMs` 到结算之间的几百毫秒就读不到。
- 修法：`stopSamplerWithBrief` 在停采样的同一个页内任务里先取摘要（自包含的 `rulesetReadingInPage`，`.toString()` 拼进同一个 `evaluate`，与 `trackTime.ts` 同款）；钩子那一刻已不在时报错带 `data-play-state`（或当前屏幕）与最后一个样本的 `trackTimeMs`。`readRuleset` 复用同一份页内读数，其它调用方不变。四条用例（17b E6、E7；39m 滑条 tick / 尾、跟随圈（旧版））改用它，断言不动。
- E6 另有独立的红：`dispatchRealtimeInputUntilTimedIn` 的超出量含 `waitUntilTrackTime`、`keyboard.press`、读时刻三次协议往返。新增 `pressKeyInPageAt`（页内 2 ms 计时器等到点，在读到时刻的同一个任务里派发 keydown / keyup、同一个任务里读超出量，超限倒回重按），`playJudgeRun`（E6、E8 共用）与 39m 两处改用它；E6 停采样之后游玩屏随时卸载，舞台尺寸改用开局量好的 box；倒回重按时被撤销那次的样本用 `dropUndoneSamples` 丢掉。
- 红：`red-proof-delay.patch.txt` 在旧代码的 `stopSampler` 与 `readRuleset` 之间插 `waitForTimeout(1500)`，四条全红「没有 __owGameplayRuleset」（`c-ins1/47l/red-run-summary.txt`）。绿：新代码在 `stopSamplerWithBrief` 之后同样插 1.5 s，四条绿（`green-proof-and-mutants.txt`）。
- 负载（02k 段 B：16 个忙等进程，只在持锁期间跑，按 PID 杀）：旧写法 ×5：E7 0/5、39m tick / 尾 1/5、39m 跟随圈 0/5，红因全是「游玩屏已不在（当前屏幕：results）」；E6 0/5（旧派发 35 次尝试的超出量全在 128–271 ms，阈值 40，6 次重试用尽）。新写法 ×5（F2）：E6 5/5、E7 5/5、39m tick / 尾 5/5、跟随圈 5/5，改了按键的 39m 命中圈 V1.0 / V2.0 各 5/5、判定（新式）5/5（`47l/new-code-under-load-x5.txt`、`47l/old-code-under-load.txt`）。
- 回归（无负载，合并之后）：17b 8/8、39m 11/11 全文件过；17f 6/6、39f 10/10（同样 import `osu17b-fixtures`）也过（`47l/regression-no-load.txt`）。
- **最后一轮（V3，最后一次并入之后、16 个忙等进程 ×5）：40 条里 39 过，红的是 39m「命中圈（皮肤 Version 1.0）」1 次**（`47l/load-x5-final-tree.txt`）：`读到过 240 ms 窗口内的样本` 要 ≥ 5，读到 4。这一条的采样器原来在按键之后才 `startSampler`，这次往返落在命中后的 240 ms 窗口里，负载下往返变长、窗口里能读的帧就少。这是推断，证明用的是人为延迟：HEAD 版在按键之后插 300 ms，窗口内样本 0，V1.0 / V2.0 都红；采样器先开、按键后的新写法同样插 300 ms 绿（`47l/hit-circle-sampler-order-proof.txt`）。倒回重按时被撤销那次的样本用 `dropUndoneSamples` 丢掉；判据、阈值、重试次数不变，`dt < 0` 的样本本来就跳过。改后 16 个忙等进程 ×10：V2.0 10/10、V1.0 10/10（`47l/hit-circle-load-x10-after-fix.txt`）；39m 全文件无负载 11/11（`47l/regression-39m-after-fix.txt`）。V3 其余 E1、E6、E7、39m 命中圈 V2.0、判定（新式）、tick / 尾、跟随圈（旧版）都是 5/5。提交 `83b6ebed`。

## 55

**(a) 19b hyper 皮肤颜色**：票面说法成立（`pauseNow` 在 Escape 之前判前提，Escape 经协议往返会落在 fruit2 判定之后被当成退出，后续找不到 `gameplay`）。Escape 改成到点的同一个页内任务里读检查点并派发（`reachTrackTimeAndPause`），暂停落点在暂停之后判，晚到判 `pause-landed-late`、走既有整段重来（`establishFramePreconditionRun`）；夹具在 fruit2 之后同一 x（505）的 5000 处加一个物件，晚到的 Escape 不再被当成退出；fruit1 → fruit2 的 hyperDashTarget 不变（`computeHyperDashTargets` 只看相邻两项）。落点与颜色断言不放宽。红 / 绿：`19b-proof-old-new.txt`（合并之前跑的，19b spec 与夹具在合并里没有变）。负载 ×5（F2）：`catch hyperdash` 默认红那条 5/5、导入皮肤那条 5/5；19b 全文件 8/8。

**(b) 35c ①**：负载下取证（页内记录点击落到哪个元素）：5 次里 3 次点击落在了行内另一个元素上、没有选中该行（红），2 次落在 `DIV.ss-row-title`（过）；行都是 MultiSecond 对的，导入后列表还在滑入，整行盒几何中心落在那个元素上。被点的元素错了、选中没有被改回，不是产品缺陷（`55/35c-forensic-clicks.jsonl`）。改为 `selectAtRest` / `clickAtRest`（songSelect43v）。拖慢滑入的证明：CDP `Animation.setPlaybackRate` 0.3 与 0.25，旧写法红、新写法绿（`35c-slow-slide-proof.txt`；0.5 时旧写法也不红，0.2 时新写法等不到静止，所以取了这两档）。负载 ×5（F2）5/5，35c 全文件 5/5。我另外想用产品变异（`handleHideRow` 回落改成取最后一个、隐藏后不重选）再证一遍「新写法咬得住回落」，没成，见上第 4 条。

**(c) 17b E1**：见上第 2 条。修法：`startSampler` 可选 `recordRejected`；三下按键改页内到点派发（`maxOvershootMs` 100），倒回重按时丢被撤销那次的样本；容差 0.03 px 不变。负载 ×5（F2）5/5；E1 全文件在 17b 全文件 8/8 里。

**(d) 28b-2 E9**：见上第 1 条。`installOutputTap` 改 AudioWorklet（块一块不少，消息可能晚到，读块前 `waitTapPast`；`gapBefore` / `gaps` 只记账）；E9 开头把音效音量写成 0.01；3 倍基线、全零段 +8 的判据不变；annotation 多记 `top`。**注意：全零段那一条在 E9 里实际不灵**：音效音量 0.01 时输出里还有界面采样的非零样本，入口断开 120 ms 的空档里不是全零（实测最长全零段 1），红在「最大差」上。HEAD 里也一样（界面采样盖着）。我没有动判据，只在 E9 末尾的拔线注释里写了实测。

## 测试与检查

- `npm run check`（最后一次并入 `76942f99`、全部提交就位，含 `83b6ebed`）：退出码 0，9091/9091。末 20 行在 `c-ins1/55/check-last-20.txt`。
- 本机 e2e 命令都是 `node tools/local/e2e.mjs <槽位> <端口> --gpu ...`（经 `.tmp/c-ins1-tmp/loadrun.mjs` 包一层，只为在持锁期间起 16 个忙等进程、结束时按 PID 杀）。
  - 无负载全文件回归（X，第一次并入之后）：73 条里 71 过，2 条是预期的红（35c 旧写法在拖慢滑入下的证明副本）。
  - 无负载全文件回归（V1，最后一次并入之后，17b、19b、28b-2、35c、39m 五个全文件）：42/42，E9 比基线 1.37 倍。V1 之后只改了 39m 命中圈一条，39m 全文件 V5 重跑 11/11。
  - 负载 ×5（F2，第一次并入之后）：60 条里 59 过，红的 1 条是 E9（3.52 倍）。
  - 负载 ×5（V3，最后一次并入之后，E1、E6、E7、39m 七条）：40 条里 39 过，红的 1 条是 39m 命中圈 V1.0（采样器顺序，已修，见 47l 一节最后一条）；改后命中圈 ×10 全过（V4，20/20）。

## 远端复跑清单（各 ×5，你来跑）

- `tests/17b-osu-play-feedback.spec.ts`：E1 :72、E6 :425、E7 :604
- `tests/39m-osu-legacy-feedback.spec.ts`：命中圈 :235（V2.0 与 V1.0 两条）、判定（新式）:417、滑条 tick / 尾 :467、跟随圈（旧版）:526
- `tests/19b-catch-dash-afterimage.spec.ts`：hyperdash :818、导入皮肤后 :822
- `tests/35c-selection-fallbacks.spec.ts`：① :221
- `tests/28b-2-music-duck.spec.ts`：E9 :486（预期仍会偶发红，原因见第 1 条；E10 :538 在本机 5 次全文件里红过 1 次，见下）

## 范围外的发现

- `tests/helpers/gameplayReady.ts:440` `dispatchRealtimeInputUntilTimedIn` 的超出量含协议往返（先 `waitUntilTrackTime` 再 `keyboard.press` 再读时刻）。还在用它的：`tests/17d-osu-stacked-press.spec.ts:169`、`:181`，`tests/24b-challenge-mods.spec.ts:277`。负载下这三处大概率同样红，可以换成 `pressKeyInPageAt`（`osu17b-fixtures.ts`）或把页内派发搬进 `gameplayReady.ts`。官方依据不适用（纯测试仪器）。
- `tests/28b-2-music-duck.spec.ts:538` E10 在本机无负载的 5 次全文件里红过 1 次（「窗口里读到至少两条读数」，读到 1 条，`jobR`）；其余几次过。采样条数是计时敏感的，没有查。
- `tests/35c-selection-fallbacks.spec.ts:221` ① 只有一个集合，分不出 `SongSelect.svelte:2325-2335` 的隐藏重选分支与 ⑤（`:2067-2081`）的单集合重选，见上第 4 条。官方依据：重选规则 `SongSelect.cs:618-633`，⑤ 是 `BeatmapCarousel.cs:519-565`。
- 产品（建议开票，见第 1 条）：`src/audio/musicDuck.ts` `volumeTo` / `cutoffTo` 的曲线起点取主线程读到的 `ctx.currentTime`，负载下输出里出现 0.02–0.04 的阶跃（偶发更大，见取证里 2.27 的一次）。

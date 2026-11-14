# 收尾批次 c-ins5：65 号票 (c) → (f) → (d) → (e)

分支 `impl/c-ins5`，只改测试与测试 helper，`src/` 一行没动（`git diff rebuild/lanes-2026-10-01 HEAD -- src` 为空）。证据在同名子目录 `c-ins5/{c,d,e,f,final}/`；(a)(b) 不在本段。
没有改 `.svelte` / CSS，impeccable 不适用；没有用户可见的变化，不需要截图轮。

| 条 | 处置 | 提交 | 先红 |
| --- | --- | --- | --- |
| (c) | 做了 | `2ad3becc`；重试倒回挪进页内 `e6c658d1`；同任务取判定快照 `2d4aa055` | 旧 helper + 动作之后加 30 ms Node 侧等待：17d 重试用尽红（超出 41.6 ms）；最终 helper 同样加 Node 侧等待绿；在页内派发之前加 30 ms 页内等待红 |
| (f) | 做了，但原因与票面推断不同 | `9326dc70`（已处理门）、`dcf4bf13`（起点夹到 StartTime）、`91ef71fd`（注释） | 「晚一帧」变异、「两态 alpha」变异在终态上各红 2/2；「旧期望」在按下早于 s1.t 的运行里红（远端 2/3），新期望绿 |
| (d) | 做了（仪器分支） | `80587e10`（取证）、`<pruned>`（窗口 1000 / 980 ms）、`8b17135a`（心跳）、`2d4aa055`（防御） | 变异 d1（窗口开在 duck 的低通上）远端 2/2 红；旧窗口本机无负载 19/20、负载 ×10 全红 |
| (e) | 做了（红在测试自身的 Tab 循环） | `80587e10`（探针）、`<pruned>`（120 s 预算）、`<pruned>`（注释） | 本机 16 进程负载 ×10：旧写法 0/10（全部 30 s 超时），新写法 10/10 |

合并：`0b900ffb`（并入 `2a950e1c`）、`9072ec0f`（并入 `74757b15`），最后一次并入见文末。

---

## (c) 页内到点派发

### 核对

票面说法对：旧 `dispatchRealtimeInputUntilTimedIn` 的超出量里含两次协议往返和最多一个帧距（本机 `--gpu` 约 31 ms）。旧 helper 加 30 ms Node 侧等待后 17d 的第二下用尽 8 次重试（`c/proof-c1-result.txt`：目标 1070，超出 41.6 ms，阈值 20）。

票面没写、做出来才暴露的两处，同一个根（Node 侧往返里时钟照常走）：
- 17d 的重试倒回（15 ms）原来是 Node 侧单独一次 `seekToTrackTime`；负载下往返一次就超过 15 ms，每次重试都晚到。倒回挪进下一次尝试的页内任务开头（`__owRequestSeek`，再等 4 ms 落定）。
- 17d 的判定断言原来在 Node 侧用 `expect.poll` 读 `circleStates`：往返期间时钟走过 B 的 miss 窗，或者游玩屏已卸载，读到的是后来的状态（负载 ×10 里 5 次红在「B 不应被第一下判定」）。`dispatchInPageAt` 加可选 `snapshotCircles`，在派发之后的**同一个页内任务**里读 `circleStates`（`Gameplay.svelte` 的输入回调同步进 `ruleset.applyInput()`，所以这一刻读到的就是这一下的判定）。断言本身不变。

### 改动

- `tests/helpers/osu17b-fixtures.ts`：`dispatchInPageAt(page, info, { targetMs, maxOvershootMs, maxRetries?, seekBackMs?, action, snapshotCircles? })`，`action` 是键盘 `{key, code}` 或指针 `{clientX, clientY, button}`；每次尝试写 `realtime-input-ok` / `realtime-input-invalid`，重试用尽抛错。`pressKeyInPageAt` 保留，是它的键盘包装。
- 17d 两下按键用 `pressKeyInPageAt`（第二下倒回量 15 ms、阈值、重试次数都不变），判定读数来自 `snapshotCircles`；24b AP 两次点击用 `dispatchInPageAt` 的指针动作（阈值 184.5、重试 4 次不变）。
- 删掉 `tests/helpers/gameplayReady.ts` 里的 `dispatchRealtimeInputUntilTimedIn` 与 `RealtimeActionRecord`；`git grep -n dispatchRealtimeInputUntilTimedIn -- tests src` 为空，注释里提到它的地方（`osu17b-fixtures.ts`、`39m`）改指新函数。

### 先红 / 改后

- 旧 helper + 动作之后 30 ms Node 侧等待：17d 红（`c/proof-c1-result.txt`）。最终 helper + 同样的等待：绿（`c/final-helper-proofs-remote.txt`，`75dd1030`）。最终 helper + 页内派发之前 30 ms 页内等待：红（`44008034`）。`proof-c2/c3` 是中间版本的同一组。
- 本机 `--gpu`，16 个忙等进程（02k 段 B 配方，只在持锁期间跑）×10：`80587e10`（c 的第一版 helper，重试倒回还在 Node 侧、判定读数还在 Node 侧）17d 0/10（5 次重试用尽、5 次「B 不应被第一下判定」）；`<pruned>` 起 17d 10/10、24b AP 10/10（`final/local-load16-x10-and-e10-x20-at-642b1312.txt`、`d/old-code-local-load16-x10.txt`、`c/17d-load16-x10-before-snapshot-fix.txt`）。没有测过「改之前的原版 helper 在负载下」的 17d，原版的红靠上面的 30 ms Node 侧等待构造证明。
- 远端 ×5：`e6c658d1` 17d、24b AP 各 5/5；终态 `9072ec0f` 的 5 条用例 ×5 共 25/25（`final/remote-x5.txt`）。
- 回归（用到 `osu17b-fixtures.ts` 的 spec，远端，`9072ec0f` 整份各一遍）：17b、17d、17f、24b、39f、39m、48w、46a、28b-2 共 78/78（`final/remote-regression-files.txt`）。17e、22l、39d、39g、gameplay-osu-pooling 只引了 helper 里没改的导出（tsc 通过）。

---

## (f) 17b E7 按下后头几帧的曲线

### 核对：票面的原因只对了一部分

票面推断「事件在这一帧渲染之后才被处理 → 画面还没有这次按下（alpha 0）」。核对数据后：红的差值对不上这个机理。
- 「还没处理到」的帧 alpha 是 0，与曲线差 ≥ 0.15；实际红的差是 0.038（远端 `dt=10`）、0.039（本机负载 `dt=17`，press1 = 1497.08，s1.t = 1500）、0.110（`dt=21`，press1 = 1491.64）。这三个差值恰是「press1 早于 s1.t 的 2.6 / 2.9 / 8.4 ms × 此处曲线斜率（OutQuint，约 0.0133 / ms）」。
- 官方 `FollowCircle.cs:39`：`BeginAbsoluteSequence(Math.Max(Time.Current, StartTime))`——动画起点夹到开始时刻。本仓 `OsuPlayfieldRenderer.ts:2459` 的 `followEventsOf` 同取 `Math.max(tr.timeMs, s.startTime)`，渲染是对的；E7 的期望却用了未夹的 press1。
- press1 是 ruleset 处理这次按下那一帧的时刻（`OsuRuleset.ts:1643-1665` 的 `isTrackingAt` → `setTracking(…, trackTimeMs)`），帧落在 s1.t 之前几毫秒是随机的（相位），所以红是偶发的。

这与 leader 在票面里的裁定一致（追踪切换取输入 / 帧时刻是有意的，不开票）：产品没错，是测试期望少了官方那个夹。

### 改动

- 票面要的门照做（`9326dc70`）：`startSampler` 加 `recordTransitions`，每个样本带「这一帧开始时各滑条已有的追踪切换」（`SampleWithTransitions`、`sampleHasTransition`）；E7 按下段、脱手段只拿已记下的样本比曲线，没记下的计数写进 annotation `e7-unprocessed`。容差（0.03 / 0.04 / 0.04 / 0.05）、各段样本数下限不变。实测这一门在 ×10 负载与远端里没有拦下过任何样本（`e7-unprocessed` 全是空列表），保留是因为它是官方机理上正确的前置。
- 真正修红的是 `dcf4bf13`：期望曲线的起点 `pressFx = Math.max(press1, s1.t)`，用在按下之前段、按下段、稳态段；按下段另加 `t >= s1.t`（`t < s1.t` 跟随圈不画，原代码在 `t ∈ [s1.t-1, s1.t)` 本就有这个小洞）。

### 先红

- 终态（`9072ec0f`）上两个票面要求的拔线：「晚一帧」变异（`followEventsOf` 只用上一帧已看到的切换）远端 2/2 红；「两态 alpha」变异（内置分支 alpha 写成 `s.tracking ? 0.9 : 0.4`）远端 2/2 红（`f/final-tree-mutants-remote.txt`，补丁 `f/proof-f4-*`、`f/proof-f5-*`）。
- 旧期望 + 按下比 s1.t 早（`f/e7-clamp-evidence.txt`）：远端 3 次里 press1 = 1497.65 与 1494.82 的两次红（`dt=12` 差 0.0338、`dt=11` 差 0.0774），press1 = 1509.46 的一次绿。
- 新期望在同样的运行里绿；「渲染器不夹起点」变异（`followEventsOf` 取 `tr.timeMs`）远端 ×10：press1 早于 s1.t 的 3 次（1496.36、1495.58、1496.79）按下段红（`dt=4 / 3 / 8`），晚于 s1.t 的 6 次全绿；另有 1 次红在 S2 的前提（见「范围外」）。**这个变异不是必现红**：帧落在 s1.t 前几毫秒是随机相位，红的阈值约 2.3 ms；提前按下（`pressAtMs = s1.t - 6 / - 40`）造不出必现——追踪切换的时刻是帧时刻，不是派发时刻。

### 改后

- 本机 16 进程负载 ×10：`80587e10`（只有已处理门，没有起点夹）8/10，红的两次是 `dt=17`、`dt=21`；`<pruned>` 10/10（该提交的 E7 期望仍是未夹的写法，这一轮 10 次的 press1 最早 1498.07，只早 1.9 ms，在 0.03 的容差之内，所以没红）（`f/e7-and-24b-ap-load16-x10-before-fixes.txt`、`final/local-load16-x10-and-e10-x20-at-642b1312.txt`）。起点夹到 StartTime 之后的终态（`9072ec0f`）负载 ×10：10/10，10 次的 `e7-unprocessed` 都是空列表（`final/local-load16-e7-x10-final.txt`）。
- 远端：`9072ec0f` E7 ×5 全过（`final/remote-x5.txt`）；17b 整份通过（`final/remote-regression-files.txt`）。

---

## (d) 28b-2 E10 读数不足

### 取证（`d/`）

旧窗口（冻结 200 ms，取样 180 ms，要求 ≥ 2 条）：
- 本机无负载 ×20：19/20；红的那次窗口里只有 1 条读数，窗口后 rAF 在 +24 ms 之后一条也没有，期间没有任何 longtask / long-animation-frame（`d/e10-old-window-local-noload-x20.txt` 第 23 行）。无负载全文件 ×10：E10 8/10，红的两次也是 1 条读数（`d/old-window-local-noload-file-x10.txt`）。
- 绿的运行里窗口内相邻样本最大间隔 52–98 ms，窗口内读数只有 2–5 条，边缘已经很薄；窗口前后都有 50–150 ms 的 longtask。
- 本机 16 进程负载 ×10：E10 0/10，全是「读到至少两条读数」（`d/old-code-local-load16-x10.txt`）。

票面两个分支里这是**仪器分支**：读数少的几次和窗口开头的长任务 / 大帧距对得上，窗口长度只有最坏帧距的两倍。`E10-forensic` / `E10-frames` annotation 记了窗口内外每条 rAF 的相对时刻、最大间隔、longtask、long-animation-frame 和 10 ms 心跳；窗口开启后 1 s 内 rAF 最大间隔 140–325 ms、心跳最大间隔 190–310 ms，longtask 到 120 ms。

### 改动与先红

- E10 自己设的冻结时长 200 → 1000 ms，取样窗口 = 冻结时长减 20 ms 安全量 = 980 ms（`E10_FREEZE_MS` / `E10_SAMPLE_SAFETY_MS` / `E10_SAMPLE_WINDOW_MS`）。五条断言（两条序号、至少两条读数、窗口内读数都等于建出值、窗口后时钟前进）不改不放宽；`installBiquadProbe` 对 16b 的默认行为不变；只改 E10。
- 变异 d1（冻结窗口开在第一个 `createBiquadFilter`，即 duck 的低通）远端 2/2 红，红在「窗口跟着的低通排在 duck 的低通之后」（`d/mutant-d1-duck-lowpass-window.txt`）；页面无错误断言保持。
- 新探针 `tests/helpers/longTaskProbe.ts`（longtask、long-animation-frame、心跳、可见性），E10 与 46a 共用。

### 改后

- 本机无负载 E10 ×20：20/20（`<pruned>`）；16 进程负载 ×10：10/10；远端 ×20：20/20（`<pruned>`，`d/e10-fix-remote-x20.txt`），终态 ×5：5/5。窗口内读数 4–12 条。
- 全文件 ×10，远端（`<pruned>`）：E10 10/10（同一次里红的是 E3 2、E4 1、E6 1、E9 1，见「范围外」，E9 归 63 号票，没动）；本机无负载全文件 ×5（`9072ec0f`）：E10 5/5，同一次里红的是 E2 1、E3 2、E9 1（`final/local-noload-28b2-file-x5.txt`）。`8b17135a` 那一版的远端全文件 ×10 里 E10 只过 1/10，就是下面那个 `TypeError`（`final/remote-28b2-file-x10-at-6272d35f-and-642b1312.txt`）。
- 有一处没弄明白：`8b17135a` 在远端 9/10 次抛 `TypeError ... reading 'map'`（心跳读数的形状与预期不符），`2d4aa055` 改成按 `Array.isArray` 防御并把原始键写进 `E10-frames.stallsRaw`；之后全过，但没追到根因。它只在 annotation 里，不影响断言。

---

## (e) 46a 焦点环（:395）

### 取证与定性（`e/`）

- 无负载本机 ×20：20/20 绿；远端 ×20：20/20 绿。Tab 走位耗时（28 + 22 + 6 步）本机无负载约 2.5–7.5 s + 0.4–7.9 s + 1–2 s（每次 Tab 约 215 ms），远端约 2.2 + 1.8 + 0.5 s（每次约 80 ms）。
- 本机 16 进程负载 ×10：旧写法 0/10，全部撞默认 30 s 超时（整条用 33–36 s）。每次的 longtask / loaf 取证（`e/46a-local-load16-x10-before-timeout-fix.txt`）：启动时有一次 1–2 s 的长任务，之后每次 Tab 伴随 100–150 ms 的 long-animation-frame，没有任何一次卡住 > 2 s。就是 56 次 Tab × 约 0.5 s，加上启动，超过 30 s。
- c-set1 的原始红（「主线程卡住，evaluate 挂 20 多秒」）没有复现：本机无负载 ×20、远端 ×20 零红，负载下只有预算问题。**定性：「红了，且卡在测试自身的 Tab 循环」**；产品脚本里没有卡住的长任务，不开产品票。

### 改动

`test.setTimeout(120_000)`，注释里写了实测（默认 30 s：负载下 10/10 超时；改后整条 56.6–71.2 s、第一段走位 22.9–28.7 s、10/10 绿）；`tabTo` 返回 `{steps, ms}`，用例用 `noteTab` 把每段走位耗时写进 annotation。断言一条没动。

### 改后

本机 16 进程负载 ×10：10/10（`<pruned>`）；远端 ×5：5/5（`9072ec0f`）。

---

## 终态

- `npm run check`：退出 0，9246/9246（`final/check-last-20.txt`，最后一次并入集成分支 `e92f3848`——只有票面文档——之后的终态 `0721f06d` 上复跑；`9072ec0f` 上那一次同为 9246/9246）。
- 本机 `--gpu`：16 进程负载 ×10（`<pruned>`）：17d、24b AP、E7、E10、46a:395 各 10/10，共 50/50（`80587e10` 是 18/50）；E7 终态（`9072ec0f`）负载 ×10：10/10。无负载 E10 ×20：20/20；28b-2 全文件 ×5：E10 5/5。本批相关 spec 整份各一遍（`9072ec0f`，`final/local-noload-once-be9a6325.txt`）：52 条里 51 过，红的是 `46a-a11y.spec.ts:986`（成绩卡焦点环，30 s 默认超时撞在 `tabTo` 的第一次 `evaluate`），见「范围外」。
- 远端：本批 5 条用例 ×5，`0b900ffb` 25/25、`9072ec0f` 25/25；整份回归（9 份 spec）78/78。

## 范围外（没开票，留给 leader）

1. 28b-2 的 E2 / E3 / E4 / E6 偶发红：本机无负载全文件 ×10（`80587e10`）E2 2/10、E3 6/10、E9 1/10，×5（`9072ec0f`）E2 1/5、E3 2/5、E9 1/5；远端全文件 ×10（`<pruned>`）E3 2/10、E4 1/10、E6 1/10、E9 1/10。`tests/28b-2-music-duck.spec.ts:206`「够用来估计起点的读数（音量 0.05 到 0.9）」「读到了曲线中段的读数」，`:232`「读到了渐回」。E2 / E3 是 rAF 采样 800 ms OutQuint 增益曲线、读数太稀，与 E10 同类，修法也同类（先量最坏帧距，再放大窗口）；E4 / E6 的红因我没看。远端整份回归（`9072ec0f`）这一遍全过。E9 是 63 号票。官方依据没有查（本段没动产品）。
2. E7 的 S2 前提「尾也被追踪命中」远端并发时偶发掉追踪：`tests/17b-osu-play-feedback.spec.ts` S2 段（`nestedHits` 前提），远端 ×10 里 1 次（`c-ins5-f3c-noclamp-lead6-x10` run#9：S2 在 5067 ms 掉了追踪）。`driveSlider`（`tests/helpers/osu17b-fixtures.ts`）每 4 ms 读渲染快照里的球位置去跟；推断是页面停顿时光标落后球超过跟随区（没有实验证实）。
3. E7 的样本数下限（`phases.before + phases.rise >= 3`）在远端 3 个任务并发时有 1 次只拿到 2 个（该次 rise=2、hold=6，整段有 rAF 空窗）；票面说下限不变，没动，记一笔。
4. 46a:986 与 :395 同用 `tabTo`，本机无负载整批里一次 30 s 超时（当时本机上有没有别的负载没有记录；没有单独复跑，本机浏览器锁前排着 8 个会话，我撤了排队）；远端整份回归 46a 全过。是否给 `tabTo` 或这条用例一个预算，留给 leader。
5. 记录，不是红：46a 取证里选歌页每次 Tab 在负载下伴随 100–150 ms 的 long-animation-frame（脚本 20–35 ms 加渲染），Tab 到「返回」要 28 次、到排序方向 22 次。

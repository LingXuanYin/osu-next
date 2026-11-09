# 28e：打断正在走的 Web Audio 曲线，不再用 cancelAndHoldAtTime（追加票）

**Status:** done

**阻塞于**：无。**性质**：缺陷修复（浏览器兼容；可听）。**起因**：2026-10-24 全量门禁 C 段 `tests/16b-loader-footer-stars.spec.ts:84` 的 pageerror，leader 诊断（DEBTS **D278**；[门禁与诊断](../lane-reports-2026-10-01/gate-2026-10-24/)）。

## 现象

- 过渡屏退场（Esc、返回钮）时，`src/audio/trackFilters.ts` 的 `scheduleExit` 先 `cancelAndHoldAtTime(t)`，再在 t 接一条 300 ms 的曲线。
- 在 Chromium 149.0.7827.55 里，这第二步偶尔抛 `NotSupportedError: setValueCurveAtTime(..., t, 0.3) overlaps setValueCurveAtTime(..., t, 截短后的时长)`。异常没人接，成了 pageerror。
- 抛错之后的后果（读代码，推断）：`exitLoaderSweep` 来不及设收尾计时器，两个滤镜一直挂在音乐通路上，停在截断时的截止频率，直到下一次进过渡屏或放行。低通停住时，选歌页的音乐一直发闷。

## 机制（leader 已核，证据在门禁目录的 `diag/`）

- **Chromium 149 的做法**：
  - `cancelAndHoldAtTime` 打断正在走的曲线时，把截短的曲线当作新事件重新插入（`audio_param_handler.cc:1185-1217`）。
  - 音频线程下一次渲染，`ClampNewEventsToCurrentTime`（`:1567-1584`）把起点在过去的新事件挪到当前时刻，曲线也不例外。
  - 上游 main 分支已经改成跳过曲线。
- **直接证据**：`curve-shift2` 把截断点放到 120 ms 之后。30 ms 后截止频率从 18196 回升到 21016，按规格应当继续往 1000 走。也就是说，截短的曲线被挪到当前时刻，从头重放。三次结果相同。
- **门禁里那次**：截断点就是当前时刻。渲染若恰好插在主线程的两次调用之间，被挪过的那段盖住了 t，接着排的曲线就撞上了。
  - 窗口不到一个渲染量子，所以很少见。照原用例的流程跑 20 次，0 次复现；主线程空转强制交错，3 次也没撞上。
- **`cancelScheduledValues` 不受影响**：它把跨过截断点的曲线整条删掉，不产生截短的曲线。门禁目录里 `curve-race` 的对照，三次都不抛。

## 本仓的调用点（leader grep，2026-10-24）

| 文件 | 打断的做法 | 本票 |
| --- | --- | --- |
| `src/audio/trackFilters.ts` `scheduleExit` | `cancelAndHoldAtTime` + 曲线 | 改 |
| `src/audio/musicDuck.ts` `scheduleTransition` | `cancelAndHoldAtTime` + 曲线或 `setValueAtTime` | 改（还没接线，28b-2 接） |
| `src/engine/AudioClock.ts` `rampVolumeToCurve` | `cancelScheduledValues` + 曲线 | 改用共用函数，行为不变 |
| `src/audio/SamplePlayer.ts` `setHitSoundDimGainCurve`、`setMetronomeGainCurve` | `cancelScheduledValues` + 曲线 | 改用共用函数，行为不变 |
| `src/screens/gameplayFailSequence.ts` 低通 | `cancelScheduledValues` + 曲线 | 不改（归 27-2，还没并入），见「不做」 |

## 要做

1. **一个共用函数**，放在 `src/audio/` 下的新文件里，名字由你定。它做一件事：从此刻起，用一条新曲线替换参数上已经排着的一切。
   - **做法**：先算好曲线数组，再连着调 `cancelScheduledValues(now)` 和 `setValueCurveAtTime(curve, now, 时长)`。时长不大于 0 时，改用 `setValueAtTime(末值, now)`。
   - **调用方的责任**：`now` 必须是这个 AudioContext 的 `currentTime`；曲线首点是此刻的值，由调用方自己的模型算出（`trackFilters` 的 `hzAt`、`musicDuck` 的 `valueAt` 都已经这样算）。
   - **文件头注释写明三件事**：
     - 为什么不用 `cancelAndHoldAtTime`，附上面的机制和门禁目录的路径；
     - `cancelScheduledValues` 与下一次调用之间若插进一次渲染，这一个量子用的是参数上一个事件的值，参数上没有别的事件时是它的内在值；
     - 调用方的责任。
2. **改用共用函数**：上表里标「改」和「改用共用函数」的五处。`trackFilters`、`musicDuck` 的头注释里「截断并保持」的说法一起改掉。
3. **守卫单测**：`src/` 下除了这个共用函数的注释，不得出现 `cancelAndHoldAtTime`。
   - 做法照 `src/design/fontFaceSrc.test.mts` 读源文件。
   - 要能对空判据报错：扫到的文件数不为 0。
4. **`src/screens/loader/loaderSweep.ts` 的 `exitLoaderSweep`**：排程抛错时，收尾计时器照样设上，滤镜照样按时摘掉。
   - 用 `try/finally`，异常照常往外抛，不吞。
   - 单测用一个会抛的假滤镜链来证明。
5. **现有单测**：断言调用了 `cancelAndHoldAtTime` 的，改成断言新的调用序列（`trackFilters.test.mts`、`musicDuck.test.mts`，以及 grep 出来的其余文件）。

## 验收

- **单测**（直接）：
  - 共用函数：调用顺序、参数，时长为 0 的分支；
  - 五个调用点各自的调用序列；
  - 守卫单测；
  - `exitLoaderSweep` 抛错时，计时器仍在，到时摘链。
- **浏览器里的直接证据**（第二阶段，等 leader 放行浏览器通道）：写一个 spec，在真实的 `AudioContext` 里对一个正在走的曲线：
  - **用共用函数打断**：之后 30、100、200 ms 读 `param.value`，从首点单调走向末值，不回升，不抛错。
  - **对照**：同一夹具改成截断点在将来的 `cancelAndHoldAtTime`，读到回升。这一条证明夹具测得出 Chromium 的这个行为。将来浏览器升级、对照不再回升时，用例要报告出来（写成标注），不要静默通过。
- **拔线**：在 `mut-copy` 的副本里改，工作树源码不为变异而改。
  - 共用函数改回 `cancelAndHoldAtTime` → 守卫单测红。浏览器 spec 测不出这一根：截断点就在当前时刻时，被挪的那段长度为零，只有罕见的交错才会撞上（第一阶段审查订正，原来写的「浏览器 spec 的单调断言红」不成立）；
  - 共用函数去掉 `cancelScheduledValues`，直接在此刻排曲线 → 新曲线撞上正在走的进场曲线，每次都抛，浏览器 spec 的「页面错误为空」红；
  - `exitLoaderSweep` 去掉 `finally` → 计时器单测红。
- **端到端回归**：
  - `tests/16b-*.spec.ts` 全部；
  - 用到 MU、打击音压低、节拍器增益的 spec，grep `rampVolumeToCurve|HitSoundDimGain|MetronomeGain|__owHitSoundDimGainTarget` 列全；
  - 28b 已有的 spec。
  - 清单写进报告。
- **检查链**退出码 0。

## 不做

- **`gameplayFailSequence.ts`**：它在 27-2 的工作树里有未提交的改动。它本来就是 `cancelScheduledValues` 加曲线，不受这个问题影响。27-2 并入之后，由 leader 审查时决定改不改用共用函数。
- **不把曲线换成多段线性斜坡**。那样能连「一个量子的上一事件值」也去掉，但要改所有用曲线的地方，包括进场。上一事件值只在渲染恰好插进两次调用之间时出现，一次最多一个量子（约 3 ms），本票不为它改写全部曲线。

## 第一阶段审查（2026-10-24，leader）

交付：[报告](../lane-reports-2026-10-01/28e-evidence/seg1-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。代码在工作树 `.claude/worktrees/28e` 里，还没提交。

**结论：接受。第二阶段等浏览器通道。**

**读 diff**（leader 抽读：`paramCurve.ts`、`loaderSweep.ts`、浏览器 spec 的主用例）：
- **共用函数**：`replaceParamCurve(param, now, durationSec, curve)`，先 `cancelScheduledValues(now)`，再排曲线；时长不大于 0 时只做一次赋值。头注释写了机制、证据路径、残留的一个量子与调用方的责任。
- **`exitLoaderSweep`**：排程放进 `try`，收尾计时器放进 `finally`，异常照常往外抛。
- **浏览器 spec 的主用例**：
  - 走产品的 Esc 路径；
  - 用 16b 已有的探针（`tests/helpers/loader16b.ts` 的 `__owReadSweep`）读高通，没有给产品加测试钩子；
  - 断言 Esc 之后单调不增、页面错误为空。

**读数**（实现方，直接）：
- 七个单测文件逐个跑都全过；检查链退出 0，单测 4021/4021。
- 单测层三根拔线都红。

**对报告里五个问题的裁定**：
1. **`src/screens/loader/loaderSweep.test.mts` 补进可改清单**：票面验收要它，brief 漏写了。
2. **会抛的假滤镜链，接受实现方的做法**：用真的 `trackFilters` 链，底下挂会抛的假节点，不为测试给产品代码加注入口。
3. **拔线第三根的局限，接受**：`AudioClock`、`SamplePlayer` 原来就是 `cancelScheduledValues` 加曲线，与共用函数逐调用相同，调用序列单测分不出内联还是共用。真正要守住的「不用 `cancelAndHoldAtTime`」由守卫单测管。
   - **要补一处**：拔线 1、3 变红，原因是假参数没有 `cancelAndHoldAtTime` 这个方法，抛的是 `TypeError`，不是序列断言本身。假参数补上这个方法并记录调用，让红的是序列断言。
4. **引用的路径**：leader 已把 `lane/28e` 快进到 `<pruned>`，门禁目录、票面与 D278 在本分支里都有了。
5. **浏览器主用例测不出拔线 1**：截断点就是当前时刻时，被挪的那段长度为零（`curve-race` 三次不撞），主用例在拔线 1 下多半照样绿。
   - 端到端拔线改用「共用函数去掉 `cancelScheduledValues`」：新曲线每次都撞上进场曲线，主用例的「页面错误为空」红。
   - 拔线 1 在端到端也跑一次，照实记下结果，作为「测不出」的读数。
   - 验收里那一行已订正。

**回归清单补一个**：开 MU 的 spec 有四个（leader grep `mod-chip-mu|'MU'`）：`24b-challenge-mods`、`24bc-muted-hitsound-orphan-up`、`24d-clock-interpolation`、`24f-metronome-start-gap`。实现方的清单漏了 `24f`。

### 第一阶段补修（2026-10-24，leader 审）

交付：[报告](../lane-reports-2026-10-01/28e-evidence/seg1b-report.md)。**接受。**
- 假参数补上了打断 API（只记进调用序列，不抛）。拔线 1、3 红的都是序列断言，失败明细里没有 `TypeError`：拔线 1 红 10 条，拔线 3 红 4 条。
- m4 副本建好了（共用函数去掉 `cancelScheduledValues`），单测层红 9 条。浏览器里的读数等第二阶段。
- 检查链退出 0，单测 4021/4021。
- **实现方顺带查出的工具问题**：`tools/local/mut-copy.mjs` 不拷仓库根的 `design/`，副本里跑全量单测时，`src/design/fontFaceSrc.test.mts` 报 `ENOENT`，4 条假红。46d 的守卫单测读 `design/_tokens.css` 之后才有这个问题。第二阶段由本票顺手修：拷贝清单加上 `design`，文件头说明同步。

## 第二阶段放行（2026-10-27，leader）

浏览器通道交给本票。27-2 第二阶段 c 先做单测层，等本票跑完再开浏览器。

1. **先修两个本机工具，再开浏览器**（都在 `tools/local/`，没有别的道在改）：
   - `mut-copy.mjs`：拷贝清单加上 `design`，文件头同步（第一阶段补修已定）。
     - **核对**：新建一份副本，`src/design/fontFaceSrc.test.mts` 在副本里跑通。
   - `gpu-adapter.mjs`（D279）：探测没读到独显时不写缓存，下次重新探测；本次用的是哪个适配器，要在运行输出里看得到。
     - **核对**：先删掉自己工作树里的 `.tmp/local-gpu-adapter.json`（有就删），跑一次，缓存里的 LUID 不是空的，运行输出里有适配器。
     - 失败分支能不能在不开浏览器的情况下验证，由实现方提出做法；做不到就照实写「只读代码核对」。
2. **浏览器 spec**：验收「浏览器里的直接证据」两条。用共用函数打断之后单调走向末值；对照组改用 `cancelAndHoldAtTime`，读到回升。
3. **端到端拔线**：
   - m4（共用函数去掉 `cancelScheduledValues`）→ 主用例「页面错误为空」红；
   - m1（共用函数改回 `cancelAndHoldAtTime`）跑一次，照实记下读数（第一阶段审查第 5 条：多半测不出）。
4. **回归**：验收「端到端回归」的清单，加上第一阶段审查补的 `24f-metronome-start-gap`。清单与通过数写进报告。
5. **跑法**：端口 42295，`--gpu`；前台调用加 `--global-timeout`，取值低于那次 Bash 的超时。每次跑完读 `.tmp/local-gpu-adapter.json`，LUID 不是空的才算在独显上跑过。
6. 检查链退出码 0。

## 第二阶段审查与关票（2026-10-27，leader）

交付：[报告](../lane-reports-2026-10-01/28e-evidence/seg2-report.md)，实现方 haiku max 的返回文本，leader 原样落盘。证据入库在 [seg2/](../lane-reports-2026-10-01/28e-evidence/seg2/)；`.gitignore` 忽略 `.log`，入库时改名成 `.log.txt`。代码 `dedf5c0`，并进集成分支 `<pruned>`。

**结论：接受，关票。** D278、D279 核销。

**leader 复核**：
- **读 diff**：
  - `gpu-adapter.mjs`：空缓存不算命中；只缓存读到独显的结果；每次运行写出用的 LUID 与来源。
  - `mut-copy.mjs`：拷贝清单加上 `design`。
  - 浏览器 spec 两处：采样器提前到装配之前开；annotation 写出实际取样的偏移。
- **回归清单**：照票面规则重新 grep，16b 四个、MU 与增益四个、28b 三个，共 11 个，与报告一致。
- **集成态检查链**（并进 `<pruned>` 之后）：退出 0，单测 4021/4021。读数在 [seg2/leader/](../lane-reports-2026-10-01/28e-evidence/seg2/leader/)。
- 并入后的源码与 `lane/28e` 逐字节相同（`git diff lane/28e <pruned>` 在 `.scratch` 之外为空）。浏览器读数沿用实现方在 `lane/28e` 上的运行，leader 没有另跑。

**读数**（实现方，直接；每次运行都在独显 `LUID=0,86649` 上）：
- **浏览器 spec 3/3**：
  - Esc 之后 30、100、200 ms 的高通单调下降，与 300 ms 线性退场的预测相差在 4 Hz 以内；
  - 对照组（截断点在将来的 `cancelAndHoldAtTime`）30 ms 后从 16504.2 回升到 21109.8 Hz。
- **拔线**：
  - 端到端 m4 红在「页面错误为空」，overlaps 异常原文在报告里；
  - m1 照预判测不出（3/3 绿），由守卫单测负责；
  - 单测层第 1–4 根各红 10、1、4、9 条，全是 AssertionError。
- **回归**：11 个 spec，81 过、0 红、1 跳过。跳过的是 `16b-loader-flow.spec.ts:300` 的 `test.fixme`，HEAD 里就有。
  - 门禁里红的 `16b-loader-footer-stars:84` 这次绿。这个竞态很少见，一次绿不算修好的证据；修好的依据是守卫单测加上页面读数。下一次全量门禁照常跑它。
- **检查链**：退出 0，单测 4021/4021。

**「不做」第一条的裁定：`gameplayFailSequence.ts` 不改用共用函数。**
- 它对 AudioParam 的调用全是 `cancelScheduledValues` 打头，没有 D278 的问题。
- 守卫单测扫的是整个 `src/`：以后任何地方再用打断 API，都会红。
- 只有实况低通那一处与 `replaceParamCurve` 是同一份契约；其余几处是瞬时赋值，或者回放用的分段线性斜坡。只换一处，并不能让这个模块只剩一种写法。

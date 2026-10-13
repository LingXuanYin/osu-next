# 19g 关票报告（2026-10-13）：D86 是测试的颜色预测漏了一项加法发光；D68 本机未复现

> 票面：[`issues/19g-catch-incomplete-frames.md`](../issues/19g-catch-incomplete-frames.md)（DEBTS **D68**、**D86**）。
> 诊断：opus 子 agent（16:48–17:47，起点 `<pruned>`；渲染路径与旧钉点 `1d3fb41` 逐字节相同，`git diff --stat` 为空）。D86 的测试修复：sonnet 子 agent（起点 `<pruned>`）。审查、复核、报告：leader。证据在 [`19g-evidence/`](19g-evidence/)，诊断的逐步记录见 [`journal.txt`](19g-evidence/journal.txt)。

## 结论

### D86：截图是忠实的，偏高的 R 来自同一帧里的打击发光

- **采集链没问题**：20/20 次截图与同一帧的页内读回逐像素相等（[`summary.txt`](19g-evidence/summary.txt) 的 `=== D86 ===` 段，`d86-idle` / `d86-idle2`）。
- **偏高全部来自加法层**：接盘自己的填充色与预测取整后相等（20/20）；把加法层藏掉之后的读回等于填充色（20/20）。
- **来源**：样本 2 的页里，C（x=296）落在 A 已经占住的盘上位置，`computePositionInStack`（`src/modes/catch/CatchPlayfieldRenderer.ts:390-403`）用 `Math.random()` 把它抖开；C 的打击发光画在抖开后的同一个 X 上，而且是加法混合。发光离接盘中心（也就是采样点）越近，R 加得越多：

  | 偏移（`localOffsetX`） | 23.69 | 25.95 | 26.34 | 28.39 | 30.37 | 32.47 起 |
  | --- | --- | --- | --- | --- | --- | --- |
  | R 的加量 | +9 | +6 | +5 | +3 | +1 | 0 |

  样本 n = 20。加量到 +5 就会顶穿 `< 预测 + 3` 的容差。
- **因果**：把那两次随机抽取钉成 0.15（偏移 24.04），未改动的测试在插桩副本里红 8/8，实现方复现 2/2，leader 复现 2/2（[`leader-rng-0.15.txt`](19g-evidence/leader-rng-0.15.txt)）。钉成 0.85（偏移 55.96）则全绿。
- **产品是对的**：官方 `osu.Game.Rulesets.Catch/UI/Catcher.cs`（`pinned-b11b274d`）在 `:218` 算盘上位置，用的是 `:395-396` 两行无种子的 `RNG` 抖动，`:224` 把同一个 `positionInStack.X` 交给 `addLighting`。
- **旧推断不成立**：DEBTS D86 原文推断「偏高 = 截到了更早的一帧」，诊断表明偏高来自同一帧里多出来的发光。原文说它「只在长串连跑里出现」，那是样本少造成的：诊断用的同构副本单独连跑 20 次（`d86-idle`）就红了 3 次，抖动每次随机，和长串连跑无关。

### D68：本机未复现，未定性

- **先校准**：按票面第 4 条修正三态前提，`glow` 未知不再算完整。然后在副本里造出两种不完整帧，三条采集路径都能判对（[`cal2-tally.txt`](19g-evidence/cal2-tally.txt)）：

  | 路径 | 完整 | 缺普通混合 | 缺加法 | 备注 |
  | --- | --- | --- | --- | --- |
  | `page.screenshot` | 16/16 | 32/32 | 32/32 | |
  | 同任务读回 | 56/56 | 100/100 | 91/91 | |
  | CDP 屏录 | 6/6 | 15/15 | 15/15 | 1 帧不可读 |
- **再测发生率**：所有批次都是 0 事件（[`summary.txt`](19g-evidence/summary.txt) 的 `=== INC ===` 段，各批日志在同目录）：

  | 批次 | 条件 | 截图 | 同任务读回 | 屏录帧 |
  | --- | --- | --- | --- | --- |
  | B1 | 空闲 | 1008 | — | — |
  | B2 | 空闲 + 读回 | 416（第 5 轮中途中断，见「残留」） | ≥ 976 | — |
  | B2r | 同 B2，重跑 | 504 | 1430 | — |
  | B3 | 空闲 + 屏录 | 336 | — | 160（另 5 帧不可读） |
  | B4 | `cpu:4` | 504 | — | — |
  | B5 | `cpu:6,jank:400/200/0.5` | 336 | — | — |
  | B6 | `cpu:4` + 读回 + 屏录 | 252 | 876 | 122（另 4 帧不可读） |
  | B7 | 长串连跑（19b、19d、19e、INC、39c） | 504 | 1448 | — |
  | 合计 | | 3860 | ≥ 4730 | 282（另 9 帧不可读） |
- **(a) / (b) / (c) 都无从区分**：没有事件，就没有能证伪任何一种成因的读数。本机能排除的只有一件事：截图链不会把旧帧当成新帧交出来。`page.screenshot()` 截到的总是调用发出之后才渲染的帧：截到的帧号比调用前大 2–5（空闲时只有 2 或 3），比调用返回时小 0–2。截图与同帧读回对照了 1676 次，判定全部一致。
- **原环境已不可用**（云端 Linux、RTX 5090、ANGLE GL-EGL）。按票面要求，不把它归因于云端驱动。
- **处置**：D68 结案，结论是「本机未复现，未定性」。仪器的源码与 diff 存在 [`19g-evidence/instrument/`](19g-evidence/instrument/)（加了 `.txt` 后缀）。**重开的触发器**：任何像素测量再读到整批缺失（接盘条或盘上果实整片不见，或者发光整片不见），先把失败现场拷走，再用这套仪器按「cal2 校准 → 分批次测」的顺序重测。

## 改了什么

只改了 `tests/39c-catch-gameplay.spec.ts` 里的 `:2425` 用例，以及紧跟其后的辅助段（+78/−2）。`src/` 零改动。

- **样本 2 钉种子**：页面导航之前，用 `page.addInitScript` 把 `Math.random` 换成种子固定的 mulberry32（种子 12345）。
  - 不用常数：常数会让产品里所有「抖到不碰撞为止」的循环退化。
  - 这个种子下，C 的发光偏移是 50.58。实现方探针 3/3、leader ×5 逐次读到的值都相同。
  - seek 之前页面上没有别的 `Math.random` 调用；seek 期间恰好调用 4 次，即 C 的两轮抖动。
  - 产品侧的规则「不引入 seeded RNG」（`CatchPlayfieldRenderer.ts:386-387`）不受影响，种子只存在于测试页里。
- **前提断言**：像素断言之前，先从 `__owCatchPlate().hitLighting[].localOffsetX` 读出所有存活的发光，要求至少有一条，并且离采样点最近的那条满足 `|localOffsetX| ≥ 36`。
  - 阈值的推导写在常量注释里：剂量-响应的零点是 32.47；faint 层 sprite 半宽 58.48 px，折合 34.2 单位（1 单位 = 1.710 px，由钩子的 `render.centreX` 之差与偏移之差实测得出）；36 比这两个数都至少高 1.8 单位。
  - 失败消息点名 D86 / 19g，说明发光已经移到采样点上，并列出最可能的原因：夹具位置变了，或者产品里随机抽取的次数或次序变了。
- **样本 1 不钉**：样本 1 的页里只有 A 的发光。A 落在空盘上，不碰撞、不抽随机数，偏移恒为 40（3/3），而 40 > 36。用一段注释写明了理由。
- 夹具、容差、既有断言都没动。

## 验证

| 检查 | 结果 | 直接 / 间接 |
| --- | --- | --- |
| 稳定性（实现方）×20 | 20/20（[`fix/x20.txt`](19g-evidence/fix/x20.txt)） | 直接。line reporter 不打注解，这 20 次的偏移值由前提断言通过间接证明 |
| 稳定性（leader）×5，用 JSON reporter 读注解 | 5/5，每次偏移都是 50.5777（[`leader-fix-x5-annotations.txt`](19g-evidence/leader-fix-x5-annotations.txt)） | 直接 |
| 前提断言的判别力（实现方）：产品副本里把两次抽取钉成 0.15 | 2/2 红在前提断言 `:2599`，偏移 24.04，消息带 D86；没有走到像素断言（[`fix/m1-guard.txt`](19g-evidence/fix/m1-guard.txt)） | 直接 |
| 同上，leader 独立复做 | 1/1 红在 `:2599`，偏移 24.04（[`leader-fix-guard-0.15.txt`](19g-evidence/leader-fix-guard-0.15.txt)） | 直接 |
| 用例本来的守护还在（实现方）：M4，把渐变拔成瞬切 | 整体瞬切：2/2 红在样本 1（R=255，上限 231.4 / 239.0），走不到样本 2。只把 hyperdash 开启一侧改成瞬切：2/2 红在样本 2 的 R 断言 `:2608`（R=0，下限 196.9 / 193.3），说明样本 2 越过新加的前提断言之后，守护照样生效（[`fix/m2-m4-on-only.txt`](19g-evidence/fix/m2-m4-on-only.txt)、[`fix/m2-m4-full-instant.txt`](19g-evidence/fix/m2-m4-full-instant.txt)） | 直接 |
| 回归（实现方） | 整份 39c 15/15，19e 6/6（[`fix/reg-39c.txt`](19g-evidence/fix/reg-39c.txt)、[`fix/reg-19e.txt`](19g-evidence/fix/reg-19e.txt)） | 直接 |
| 回归（leader）：19b、19d、19e、39c-catch-gameplay、39c-mania-skin、39c-skin-manage | 46/47。唯一的红是 19b:488，与本票无关，见下节（[`leader-fix-regression.txt`](19g-evidence/leader-fix-regression.txt)） | 直接 |
| `npm run check` | 实现方、leader 各跑一次：退出 0，单测 2116/2116，链里含 `tsc -p tsconfig.tests.json`（[`leader-fix-check-summary.txt`](19g-evidence/leader-fix-check-summary.txt)） | 直接 |

leader 看过的图：`d86-rng0.15/png/crop-d86-0-RED.png`、`d86-idle2/png/crop-d86-12-RED.png`、`d86-rng0.85/png/crop-d86-0-ok.png`。两张红图里，发光的亮核和竖条压在接盘条上、中心偏右，外圈的淡晕一直延伸到接盘条中段。绿图里发光移到了裁切的右边缘，接盘条中段是均匀的浅青色。竖条到接盘条中心的距离，红图约 120、绿图约 280（裁切像素，目测），比例与偏移之比 24.04 : 55.96 相符。这是交叉核对，不是测量。

## 回归里查出的一条（与本票无关）：D102 → 02g

`tests/19b-catch-dash-afterimage.spec.ts:488` 在 leader 的回归里红了 1 次：等 `gameplay` 进入 `paused` 等了 5 s 没等到，页面已经在结算页（SS，3/3）（[`leader-fix-regression-19b-488-error-context.md`](19g-evidence/leader-fix-regression-19b-488-error-context.md)）。随后单跑 ×10，全绿（[`leader-19b-488-x10.txt`](19g-evidence/leader-19b-488-x10.txt)）。

- **代码层已核**：`src/screens/gameplayPlayState.ts` 在 `resultsPending` 状态下（全部物件已判定，等 1000 ms 后进结算）收到按键暂停，会直接进入 `finished`，镜像官方 `PerformExit` → `progressToResults(false)`。所以 Escape 只要落在 fruit2（3180 ms）判定之后，页面就直接跳到结算。
- **余量不到一帧**：用例的暂停目标是 `min(t0 + 140, 3150)`，离 3180 只有 30 ms，注释里的余量论证来自云端的 60 Hz。本机帧间隔约 31.3 ms，比这 30 ms 还长。不过「Escape 落在 3180 之后」**没有直接读数**，只是推断。
- **归属**：这正是 02g 要普查的对象（隐含 16.7 ms 帧间隔的固定余量），登记为 D102，承接方 02g，并在 02g 票面补记为已知命中。

## 残留

- **B2 的中断**：B2 批次在第 5 轮中途抛出 `TypeError: v is not a function`，测试中断。失败现场被同一槽位的下一批清掉了，栈没有留下。同条件重跑的 B2r（504/504）和 B7 都没有再出现。它出在插桩副本里，`v` 看起来是压缩后的名字，判断不了来自产品还是仪器。没有承接方能拿它做任何事，所以不登记 DEBTS。以后在任何运行里再见到 `v is not a function`，先把失败现场拷走。
- **软件渲染没跑**：实现方没有在软件渲染下（不加 `--gpu`）跑修好的用例。前提断言读的是钩子里的逻辑量，与渲染后端无关；像素断言部分与修复前相同。
- **种子的前提**：种子依赖两件事：seek 之前没有别的 `Math.random` 调用，seek 期间恰好调用 4 次。以后谁在游玩路径上新增了 `Math.random` 调用，前提断言会带着 D86 消息确定性地红，届时重新选种子。

## 账目

- D86 ✅ 核销。
- D68 🟢 结案（本机未复现，未定性）。
- D102 新登记，承接方 02g。
- 19f、36c 的阻塞解除。当初阻塞它们的理由是「19g 决定像素测量是否可靠」，现在本机截图链已测得忠实（见上）。这两张票写像素断言时，仍按 19g 票面第 4 条「仪器不变式」办：像素断言只许写正期望。

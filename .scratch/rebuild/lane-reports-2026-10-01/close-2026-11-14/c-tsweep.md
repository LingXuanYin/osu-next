# c-tsweep：200（事件时间戳与 rAF 帧时刻比大小的 spec 排查）

分支 `impl/c-tsweep`，只改 `tests/` 与 `tests/helpers/`，产品代码没动。证据在同名子目录 `c-tsweep/`（远端日志与 check 末 20 行）。

## 核对

195 的结论成立：rAF 回调参数 `ts` 是帧起点；输入可落在「帧开始之后、同一帧的 rAF 回调之前」，那一帧 `ts` 早于事件时刻、采到的却已是事件之后的状态。
危险的写法只有一种：**事件时刻（`timeStamp` 或事件里取的 `performance.now()`）与 rAF `ts` 比大小 / 拿事件当动画原点**。
回调里取 `performance.now()` 当采样时刻、与事件里的 `performance.now()` 比，是同一时钟下的真实执行先后，不受影响。

`git grep` 全部 `timeStamp`、事件回调里的 `performance.now()`、`events` / `marks` 的使用点，逐处判定：

| 命中处 | 写法 | 处置 |
| --- | --- | --- |
| `helpers/motion118.ts`（被 118 / 131 / 132 / 151 共用） | 事件记 `performance.now()`，用例按 `s.t >= 事件.t` 划帧、拿事件当拟合原点 | **改**：事件记 `frameIndex`（事件到达时已采帧数）并在 `stopSampler` 把 `t` 换算到帧时钟 `min(事件时刻, 事件之后第一帧 ts)`；原始时刻在 `rawT`。四个 spec 不用改一行就都吃到 |
| `123-settings-drawer.spec.ts`（A / B / H / I） | `marks` 的 `performance.now()` 与帧 `t`（rAF ts）比大小 | **改**：`Mark.i` + `framesAfter()` 按下标切；拟合原点用 `markOnFrameClock` |
| `137-filter-debounce.spec.ts`（5 条用例的 `delayOf`） | 变化时刻取 rAF `ts`，动作时刻取 `e.timeStamp` | **改**：两端都取 `performance.now()`（防抖定时器可在帧开始之后触发，旧写法会少算一帧，「不早于 250 ms」下界冤枉地红） |
| `43j-songselect-mods-panel.spec.ts:376` 采样器（TIMING） | `t0 = click.timeStamp`，帧 `t >= 0` 筛 | **改**：`i0` 记点击到达时已采帧数，按下标切。该文件注释里写着首个变窄帧最大 143 ms 贴着 150 的阈值，丢一帧就是真暴露 |
| `43j:1465` 逻辑球淡出 | 同样 `t >= 0` 筛 | 不改：只判中间值存在、单调、「淡到 0 用时 100–450 ms」，丢掉首帧不改变任何结论 |
| `120`（195 已改） | markIndex | 已是样板，不动 |
| `120:802` B-08 | keydown `timeStamp` 对 MutationObserver 回调里的 `performance.now()` | 同一时基、回调在事件之后，不受影响（c-b05 已核） |
| `05d`、`05f`、`121`、`129`、`17e`、`42`、`43u`、`124`、`139`、`154`、`155`、`177` | 事件与采样都取回调里的 `performance.now()`，或在同一 rAF 回调内先采样后派发 | 不受影响 |
| `132` 的 `pageNow` | Node 侧在动作前取页内时间，比真实事件早 | 只会把动作前的帧也算进来，拟合起点下限 −30 ms 有余量，不是丢帧方向，不改 |
| `43g`（scroll 的 `timeStamp` 对 scroll 的 `timeStamp`）、`43m-c`（`performance.now()` 对 `performance.now()`）、`19b`（`keys` 只作诊断） | 同源或诊断 | 不受影响 |
| `toolbarShowProbe`、`22h4`、`24f`、`50h`、`61`、`43n`、`122-hud*`、`39f` 等 | 不涉事件时刻 | 不涉及 |

## 先红 / 改后

造相位：`OW_EVENT_PHASE_LAG_MS`（缺省 0，`helpers/framePhase.ts`；`startSampler` 另有 `eventPhaseLagMs` 选项）把事件时刻记成「实际到达 + N ms」，等效于事件落在帧开始之后 N ms 才到。远端环境变量传不到，所以先红与改后用两个**只改了相位缺省值为 30 ms** 的临时分支，不并入：

- 红（`2318105b`）：新判据退回旧写法（motion118 不换算、123 退回 `f.t >= mark.t`、137 退回 rAF `ts` 且记早 30 ms、43j 事件时刻 +30）。远端 `c-tsweep-red-1`：**7 failed**，红在 `118 A-03 Ctrl+T`（曲线误差 0.066 > 0.05）、`137` 的 5 条（延时 < 245）、`200` 自检。`123` 与 `43j` 没红（见下）。
- 绿（`a97e2241`）：新判据 + 同一个 30 ms 相位。远端 `c-tsweep-green-1`：118 / 123 / 131 / 132 / 151 / 200 全绿；2 个红与改动无关（见下）。

`123`、`43j` 的旧写法在 30 ms 相位下没红：它们的断言对丢掉头一帧不敏感（`123` 只看「只会往右走」与曲线拟合，拟合搜索窗已覆盖偏移；`43j` 的 143/150 余量没被一帧吃掉）。这两处是按分析与 195 同类风险改的，**没有可复现的红证据**；红的写法由 `118`、`137`、`200` 承担。

`tests/200-event-frame-phase.spec.ts`：在静态页上造相位，断言 `frameIndex` 切出的第一帧是新状态、换算后事件时刻不晚于它、旧写法（`s.t >= rawT`）在该相位确实丢帧；另一条正常相位用例。红版里 `200` 自检红（换算被拔掉）。

## 回归

最终提交 `6e922859`（已并入集成分支 `f975e017`），远端 ×10：

- `c-tsweep-fin-a`：118 整份 ×10，120 passed
- `c-tsweep-fin-b`：200 + 123 + 43j TIMING（两个视口）×10，170 passed
- `c-tsweep-fin-c`：131 + 132 + 151 ×10，220 passed / 30 skipped（全是 132 的「视觉取证 截图」三条，既有 skip）
- `c-tsweep-fin-d`：137 整份 ×10，60 passed

`npm run check` 退出 0（9794 / 9794，合并最新集成分支之后，`check-tail.txt`）。本机没跑浏览器：本机锁排队很长，且票面要求的先红 / 回归都走远端。impeccable：无 `.svelte` / CSS 改动，未跑。

## 过程里碰到的非本票红

- `137` 的「连改几项合成一次」两条用例（burst / burst-two）有一类偶发红：Playwright 两次动作之间的往返超过 250 ms 防抖，列表在第二次动作之前就变了（我的一次 ×10 里红 2/20；基线 ×10 60/60；最终版 ×10 60/60）。与我的改动无关（页内行为没变），但这是 `137` 自己的时序假设，见旁支。
- `43j OPTIONS-DANGER` 在绿版里红一次：`globalSettled` 15 s 超时发生在我的代码之前，基线 ×5 5/5，最终回归（43j TIMING，不含该条）未复现。

## 旁支

- `tests/137-filter-debounce.spec.ts:148,165`：两条「连改几项」用例要求两次动作间隔 < 250 ms，但动作之间隔着 `waitForTimeout(100)` 加 Playwright 往返；远端有负载时往返可超 250 ms，偶发红（我这边一次 ×10 红 2/20）。可改成在页内一个任务里连续派发两次动作。

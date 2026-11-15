# c-ins8：收尾批次段（票 74）

分支 `impl/c-ins8`。只改测试：`tests/43q-songselect-background.spec.ts`（「反例」用例的拖动一段，加一组页面侧记录函数）。产品源码零改动（`git diff --stat c72fce69 HEAD -- src` 为空）。
证据在 `c-ins8/74/`。

## 74：43q「反例·拖动」

### 核对（brief 的说法对着当前代码与官方）

- 产品判据 `src/screens/SongSelect.svelte:1343`（`REVEAL_DRAG_PX = 10`）、`:1377-1380`（`setTimeout(REVEAL_DELAY_MS)` 到点读 `revealDragged`）、`:1383-1386`（按当前点到按下点的直线距离判，不累加路径），`src/screens/songSelectBackground.ts:81-89`（`fire({dragging})`）。与票面一致，没有变化。
- 官方：framework `MouseButtonEventManager.cs:58`（`ClickDragDistance = 10`）、`:89-93`；`SongSelect.cs:970-974`（拖动取消）。判据与实现一致，brief 要求的「idle 断言不放宽」按原样保留。
- 原用例（`c72fce69` 的 `:260-266`）：按下 → `waitForTimeout(40)` → `mouse.move(+30,+30, steps 3)` → 等 450 ms 断言 idle。brief 说的现状（按下后等 40 ms、每次 `mouse.*` 要等渲染进程回执）与代码相符。

### 改法

- 去掉按下与移动之间的 `waitForTimeout(40)`，按下后立即 `mouse.move(+30,+30, {steps: 3})`（第一步就是 (+10,+10)，位移 14.1 px，>10）。
- 页面里记录：window 捕获阶段的 `pointerdown` / `pointermove`，加 `data-bg-reveal` 的 MutationObserver，事件按发生先后进同一个数组。`judgeDrag` 按数组下标判「第一个越过 10 px 的 move」是否排在「计时器把状态推出 pending」之前（不比 `performance.now()`，那个有粒度）。依据：计时器回调里状态同步改，属性在该任务的微任务里写出，观察者回调紧随其后；我的捕获监听在同一个 pointermove 的分发里先于产品的冒泡监听，所以记录里 move 在前就等于产品的监听已经先于计时器跑过。
- 晚于计时器的这次手势作废：松手，等 `data-bg-reveal` 回 idle、模糊回 20、内容不透明度回 1，再重做；最多 3 次；次数与每次的余量（计时器回调时刻 − 越界移动送达时刻）、移动 / 回调距按下的时间写进 annotation `drag-attempts`。
- 区分「仪器问题」和「产品问题」：按下后没进 pending、或计时器 3 s 内没回调，是产品的问题，当次直接红；3 次都晚到，红在「仪器」那一条，消息里带三次记录，不当作产品通过；赶上了的手势，状态不是 idle 就红（idle 断言不放宽）。
- 另加了一条前置断言：拖动的按下点在 `.ss-body` 上（原用例没有这一条，按下点落在别处会让整段判不出东西）。

### 先红（本机，`--gpu`，`red-slow-injection.*`）

用「按下后多等 300 ms 才移动」模拟本机 Node / CDP 注入变慢（c-meas 实测最大 209 ms）：

| 用例 | 结果 |
| --- | --- |
| 原用例 + 注入慢（`74-old-slow.tmp.spec.ts`） | 红：`data-bg-reveal` 一直 revealed（旧仪器把仪器问题当成产品问题报红，复现了票面现象） |
| 新用例 + 仅第 1 次手势注入慢 | 绿，`attempts=2`：第 1 次余量 −120.3 ms（作废），第 2 次余量 +202.7 ms（有效，idle） |
| 新用例 + 每次手势都注入慢 | 红，红在「3 次手势里越界移动都晚于 200 ms 计时器（仪器问题）」，不是通过 |

### 变异（brief 验收第 1 条，`mutation-*.log.txt`，本机 `--gpu`，新用例 `--grep 反例`）

| 人为缺陷 | 结果 |
| --- | --- |
| `songSelectBackground.ts` 的 `fire` 不看 `dragging`（`if (dragging && false)`） | 红，`idleAfter('拖动')`：期望 idle，实际 revealed |
| `SongSelect.svelte` 的 `REVEAL_DRAG_PX` 改成 100000（拖动永远判不出） | 红，同一处 |

两处变异都在新用例的「有效手势」之后才红，说明 delivered 判据没有把它们吞掉。每次跑完 `git checkout -- src` 还原，`git status --short -- src` 为空已核。

### 改后回归

| 环境 | 命令 / 提交 | 结果 |
| --- | --- | --- |
| 本机 `--gpu` 无负载 | `node tools/local/e2e.mjs c-ins8 42902 --gpu --trace off tests/43q-songselect-background.spec.ts`，dist 构建于 `44031352` | 11/11 过 |
| 本机 `--gpu`，02k 段 B 负载（16 个忙等进程，只在持锁期间）×10 | `--repeat-each=10 --grep 反例`，构建于合并后的 `72047090` | 10/10 过，重做次数分布 `{1: 10}`；余量 min 130.8 / p50 183.7 / max 226.9 ms（c-meas 旧仪器同负载下余量最小 49 ms）；忙等进程 16 个按 PID 杀掉，`stillAlive=none`（`local-load16-x10.burn.txt`） |
| 远端 RTX 4090 D，×10 | `<remote-runner> 44031352 …:305 --repeat-each=10`，标签 `c-ins8-74-x10-1` | 10/10 过，重做次数分布 `{1: 10}`；余量 min 140.5 / p50 186 / max 211 ms |
| 远端整份 43q spec | 标签 `c-ins8-74-full-1` | 11/11 过 |

| 远端，并入集成分支 `69070b08`（c-ss4 的 73 对比度 helper、`tests/helpers/glyphContrast.ts`）之后的 `6d3ad9a7`，×10 | 标签 `c-ins8-74-x10-2` | 10/10 过，重做次数分布 `{1: 10}`；余量 min 117.1 / p50 188 / max 205.8 ms（`remote2-x10.*`） |
| 同上，整份 43q spec | 标签 `c-ins8-74-full-2` | 11/11 过（`remote2-full-43q.log.txt`） |

第二次并入（`69070b08`）只带进 `tests/helpers/glyphContrast.ts` 与 `src/screens/songSelectRowContrast.test.mts` 的 8 行，没有碰 43q spec 与产品源码；并入后 `npm run check` 重跑，退出 0。本机浏览器没有在 `6d3ad9a7` 上重跑（本机锁排队 10+ 分钟，且合并没有碰被测的任何文件），本机读数以 `72047090` 为准。

两边读数一致：本批次的手势在无负载与负载下都是一次就赶上计时器，重做路径只在人为注入慢时出现（先红那一节）。

### 检查链

`npm run check` 退出 0（9408/9408 单测）；在 `6d3ad9a7`（末次并入集成分支 `69070b08` 之后）上重跑过。末尾 20 行见 `c-ins8/74/check-tail.txt`。`svelte-check` 有 1 条既存警告（见下「旁支」），与本段无关。

### impeccable / 截图

没有改 `.svelte` / CSS / 版式 / 动效 / 文案，不跑 impeccable `detect`、不走截图三轮。

### 受影响的 spec 面

只有 `tests/43q-songselect-background.spec.ts` 本身。没有改任何 helper（`tests/helpers/*`），也没有改 src，其他 spec 不受影响。

## 旁支

- `npm run check` 的 `svelte-check` 有 1 条警告：`src/screens/SongSelect.svelte:7091:5`「Property is ignored due to the display. With 'display: block', vertical-align should not be used.」。集成分支上本来就有（我没动过这个文件）；无功能影响，但 check 链的输出里常驻一条警告会盖住新警告。官方没有对应物（纯 CSS 整洁问题）。

## 证据清单（`c-ins8/74/`）

- `red-slow-injection.log.txt` / `.attempts.txt`：先红三条用例的日志与 annotation 汇总。
- `mutation-fire-ignores-dragging.log.txt`、`mutation-drag-px-huge.log.txt`：两处变异的红。
- `local-full-43q.*`、`local-load16-x10.*`（含 `.burn.txt`）：本机无负载整份、负载 ×10。
- `remote-x10.*`、`remote-full-43q.log.txt`：远端。
- `check-tail.txt`：check 末尾 20 行。
- `mk.mjs.txt` 派生先红用的 `*.tmp.spec.ts`（派生自原版 `c72fce69` 与现版的 43q spec，只改注入慢那一行）；`mutate.mjs.txt` 变异；`burn-run.mjs.txt` 忙等包装（日志里出现「拿到浏览器锁」才开忙等，退出即按 PID 杀）；`ann.mjs.txt` 读 annotation；`<remote-runner>.txt` 本机拿锁重试；脚本都是一次性的，留档用。

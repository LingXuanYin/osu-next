# c-l16b：158（16b-loader-audio:389 在集成分支上 2/6 红）

分支 `impl/c-l16b`，改动只有 `tests/16b-loader-audio.spec.ts` 里 389 那一条用例；没有改产品代码。证据在同名子目录 `c-l16b/`。

## 判读

原因在测试，不是产品。两处读法错：

1. **读在卸载之前（红的直接原因，读到 NaN）**。`App.svelte:1825` 的选歌页挂在 `screen.name === 'select' || selectLeaving` 块里，进过渡屏之后一直挂着，`song-select` 在 Esc 之前就可见。用例在 `toBeVisible(song-select)` 之后立刻读观察器记下的卸载时刻，主线程若恰好还没跑到卸载，`__owUnmountSec` 是 undefined，`lateMs = NaN`，`NaN < 300` 为假，重来；三次都 NaN 或晚才红。
   旧基线读数（`c-loader-16b-base-1-1.json`，远端 ×6）：第 1 次几乎都是 NaN，第 2 次 392-531 ms，第 3 次 NaN 或 110-221 ms。
2. **「卸载距 Esc < 300 ms」这个前提本身不成立**。调试版（给卸载那段加 20 ms 间隔的时间线，`c-l16b/dbg-timeline-1.json`，远端 ×4）读到：Esc 之后约 220 ms 起主线程被占约 400 ms（`select` 从 true 变 false 再变 true，是回选歌页时选歌页重挂），加载页在这段之后才离开 DOM；卸载距 Esc 依次 459/412/218、580/401/221、531/392/110、520/560/200 ms，越到后面越短（冷热）。这段时间里加载页的帧与收尾间隔同样被堵着，每帧 tick 并没有机会摘滤镜；所以音频时间读数与「tick 能不能摘」无关，用它当前提会让用例退化成赌主线程空不空。

没有二分到提交：两处读法错都是用例自带的，151 / 88 / 124 / 140 只是让回选歌页那一帧更重，改变了红的频率，不是原因。产品这边的退场滤镜收尾（`loaderSweep.ts` 的 `exitLoaderSweep`）读下来没问题，拔线版确实红，见下。

## 改法（只改测试）

- 前提改成它真正要的东西：**加载页离开 DOM 的那一刻两个滤镜还挂在链上**（观察器在该微任务里同步读 `__owLoaderFilterAttached()`）。此后没有每帧 tick，能摘的只剩收尾间隔。卸载那一刻已摘掉就重来（最多三次，annotation `detached-before-unmount`）。
- 等观察器记到卸载（`expect.poll`）再读，不再用 `song-select` 可见当卸载信号。
- 用例标题与头注释同步改（旧标题「在音频退场走完之前卸载」不再是判据）。`unmount-late` annotation 去掉，`unmount-timing` 保留，每次写卸载距 Esc 与卸载时滤镜状态。

## 验证（远端，RTX 4090 D）

| 项 | 提交 | 结果 |
| --- | --- | --- |
| 先红：旧用例 ×6 | `12705094` | 2 红 4 绿（`c-loader-16b-base-1`） |
| 修后 ×20（`--grep 手动时钟`） | `658be993` | 20/20 绿，每次第 1 次相位就满足前提，没有 `detached-before-unmount` 重试（`c-l16b/c-l16b-fix20-1.txt`） |
| 16b 全份 | `658be993` | 8/8 绿（`c-l16b/c-l16b-full-1.txt`） |
| 拔线 `d389a-interval-never-finishes`（收尾间隔里的 `detachSettled` 与墙钟兜底都拿掉） ×4 | `fe63cbf0`（临时分支，已删） | 4/4 红，红在「加载页卸载之后，收尾间隔把两个滤镜摘掉」（`c-l16b/c-l16b-mut-1.txt`） |

`npm run check` 退出 0，9681/9681（`c-l16b/check-tail.txt`）。本段没有 `.svelte` / CSS 改动，没跑 impeccable。本机没跑浏览器（锁被占，远端结果按工单可作验收依据）。

## 受影响面

只有 `tests/16b-loader-audio.spec.ts` 里这一条用例；没有别的 spec 引用它的标题或 `unmount-late`（`git grep` 核过）。

## 旁支

- 回选歌页（Esc 退出过渡屏）有一段 200-580 ms 的主线程占用，远端读数；冷启动的第一次最长。时间线显示 `song-select` 在这段里重挂。这是用户可感知的卡顿，可能归 129（选歌页生命周期，c-stack）；证据 `c-l16b/dbg-timeline-1.json`。官方的选歌页是栈里保留的屏，回去时不重挂（这一条是读结构的推断，没有对着官方源码逐行核）。

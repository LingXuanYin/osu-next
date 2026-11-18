# c-dormant：245 过渡屏点返回后选歌页偶发一直藏着（`is-dormant` 不摘）

分支 `impl/c-dormant`，基于集成分支 `612fcfd2`。证据在同名子目录 `c-dormant/`（`*-summary.txt` 是远端汇总，`*-chunk.txt` 是 Playwright 逐条输出，去掉了构建行）。

## 结论

- **引入提交：177 并入的 `a93ed7ad`（c-reshow）。** 它把恢复拆成两帧（第一帧 `wake()` 撤 `dormant`，第二帧撤 `receding` 起淡入），并让挂起淡出的 `finished` 回调去立 `dormant`。
  之前 129 的 `a87bfb24` 恢复只有一帧，`finished` 回调立的 `concealed` 与恢复帧里的撤除在同一帧、且恢复帧会 `cancel()` 掉被盖的动画，没有这个窗口。
- **原因：** 回来得早（过渡屏点返回，选歌页挂起的 300 ms 淡出还在途中）时，淡出若恰好在 `wake()` 与第二帧之间走完，`finished.then` 会在 `wake()` 之后才把 `dormant` 立起来。第二帧撤 `receding`、起淡入，
  但没有人再撤 `dormant`：根节点带着 `is-dormant`（`visibility: hidden`、`pointer-events: none`、冻住的宽高）一直藏着。远端失败现场的节点：`data-suspended="false"`、类里有 `is-dormant`、没有 `is-exiting`。
  16b:84 的节奏恰好让「点开始 → 点返回」落在淡出末尾的一帧窗口里，所以是概率红。
- **修法（产品）：** `src/screens/SongSelect.svelte` 的 `finished.then` 里加一道守卫：`if (!suspended && !covered) return`（恢复已经开始就不再立 `dormant`，由露面那一帧从淡出终点起淡入）。结算页路径（`covered` 为真时恢复在等）不受影响，仍会走 `dormant`。

## 核对 brief

- 现象与票面一致：远端 `612fcfd2` 上 16b:84 ×10（1280×720 与 1024×768 两个视口各 10）5/20 红，全部是 `song-select` 10 s 内 hidden、节点带 `is-dormant`。票面里「227 的窗口尺寸 effect」「223 之后」的推测不成立：227 的 effect 只动 `dormantSize`，不碰 `dormant`；`71759507`（223 并入）同样有 1/12 红，之前的 3/3 绿只是样本小。

## 二分（16b:84，远端）

| 提交 | 说明 | 读数 |
| --- | --- | --- |
| `a87bfb24` | 129 c-stack 并入，177 之前 | 30 条 0 红 |
| `a93ed7ad` | 177 c-reshow 并入 | 30 条 4 红，4 条都是 `is-dormant` 现场 |
| `71759507` | 223 并入 | 12 条 1 红 |
| `612fcfd2` | 集成分支 tip | 20 条 5 红 |

另外排的 `5556b089` / `92b56847` / `75ce098d` / `6925d634` 四个点在引入点定位之后撤掉（未跑）：`a87bfb24` → `a93ed7ad` 的 0/30 → 4/30，加上源码对照，已经定位。

## 先红

`tests/245-songselect-resume-race.spec.ts`（新）：不靠真实时钟碰运气。选歌页挂起后把根节点上那条淡出动画 `pause()` 住，点返回；页内的 MutationObserver 在 `data-suspended` 落下后的下一个 rAF（与恢复第一帧同一帧、排在它之后）把这条动画 `finish()`，让 `finished` 回调落进两帧之间。
之后断言选歌页可见、没有 `is-dormant`、不透明度回到 1。

- 改前（`5d699f3a`，远端 `c-dormant-red-1`）：红，`song-select` 10 s 内 hidden。确定性复现。
- 改后（`<pruned>`，远端 `c-dormant-fix-set`）：绿。

## 改后回归（远端）

- 16b:84 ×20（两个视口共 40 条）：40 passed（`c-dormant-fix-x20`）。改前同一用例 ×10 是 5/20 红。
- 245 + 129 + 177 + 204 + 47u + 16b 四份（footer-stars / flow / audio / s4-shared-parts）：57 passed、1 skipped（204:179 是 `test.fixme`，原本就不跑）（`c-dormant-fix-set`）。
- 其余用到 `is-dormant` / `data-suspended` 的 spec：120、43d、43m、43v、48a：100 passed（`c-dormant-fix-set2`，提交 `<pruned>`）。
- 并入集成分支最新（`949f8cf5`，那次并入没有 `src/` 改动）后再跑 245 + 16b-footer-stars 整份：12 passed（`c-dormant-final-1`）。

## 其他

- `npm run check` 并入后退出 0（末尾 20 行：`check-tail20.txt`）。
- impeccable `detect --json src/screens/SongSelect.svelte`：`[]`，零发现（改动只在脚本里，没动样式与版式）。
- 没有改动用户可见的样式或动效，只是让该露面的时候露面，所以没有走截图三轮；换成上面的像素无关的断言（可见 + 不带 `is-dormant` + 不透明度回 1）。

## 范围外

无。

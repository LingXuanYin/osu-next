# c-mlayout314：314（182:75「指针移开」暖档每帧 1.6 遍布局）

分支 `impl/c-mlayout314`，基于集成分支 `<pruned>`。证据在同名子目录 `c-mlayout314/`。

## 结论

- **引入提交：278（`9a7ee5ed4`，c-drawerwarm，「抽屉光栅预编稳定跑起来」）。** 远端 182:75 ×3 按提交二分（`bisect.txt`）：260（`1d46d472`）及之前各点恒 1.00，3/3 绿；278 起 3/3 红（1.11–1.27）。first-parent 上两者之间只隔一个关票提交（`85b010e0`，不改 src）。
  - 之后 274、280、282 等提交红的程度在变（1.06–1.88），原因不变，变的是副本与测量窗口重叠了多少。
- **原因：设置抽屉的光栅预编副本（253 的 `prewarmDrawerRaster`）正好在 182 的测量窗口里跑。主菜单按钮行本身没有回归。**
  - 278 之前，副本的入口检查几乎每次早退（278 报告：远端 ×5 每次如此），所以副本实际上不跑。278 修好之后，它在主菜单挂上 2 s 后（`DRAWER_RASTER_QUIET_MS`）开跑。182 在主菜单出现约 1.5 s 后点 logo，650 ms 的窗口与副本前半段重叠。
  - 副本期间，抽屉（`data-leaving`，布局对象从 223 涨到 1947）在布局树里。它逐帧拨滚动位置，带出三处在同一帧里提前算整份文档布局的读取。下表的 `file:line` 由同一提交本机带 sourcemap 构建（产物哈希与远端相同，`index-DoNRkX7-.js`）对回源码，脚本见 `srcmap.mjs.txt`；行号是改前 `<pruned>` 的：

    | 位置 | 做了什么 |
    | --- | --- |
    | `drawerAnimator.ts:248` | rAF 里 `body.scrollTop = section.offsetTop`。读 `offsetTop` 排在主菜单各 rAF 的写入之后，强制布局 |
    | `SettingsScreen.svelte:747` | 滚动带出的分区跟踪（`onBodyScroll` → `updateCurrentSection`）在 rAF 里写 `scrollPaddingTop`、读分区矩形，强制布局 |
    | `SharedLogo.svelte:273` | 主菜单读取段（`frameReads`）读 logo 层的矩形。设置导航指示条的过渡在 rAF 之前已把布局弄脏，这里先算一遍 |

    此外还有入口的一次：`drawerAnimator.ts:230`，在计时器任务里读 `scrollTop`，样式重算 604 个元素、用时 14 ms。
  - 改前 trace（`trace-before-*.txt`，`extra.mjs.txt` 汇总）：两次分别是 12/27、14/25 帧多算布局，多出来的每一遍都是上面这几处。
- **修法（产品，`src/settings/drawerAnimator.ts`）：副本给玩家的输入让路。**
  - 最近一次 `pointerdown` / `pointermove` / `keydown` / `wheel` 之后 1 s（`DRAWER_RASTER_INPUT_QUIET_MS`）内，副本不起步，也不往下走一步：入口在空闲回调之后等输入静下来；起步后的每一帧等待都换成 `quietFrame()`。
  - 停着的副本保持原样（透明度 0.001、不接指针），玩家打开设置时照旧由 `cancelDrawerGhost` 撤掉。
  - 顺带改一处：各分区的 `offsetTop` 在入口一次读完（入口读 `scrollTop` 时布局已经算好），不再每拨一次滚动就在 rAF 里强制布局一次。
  - 1 s 的依据：点 logo 之后，按钮行展开要 150 + 500 ms；工具栏滑入从展开后 200 ms 起，持续 500 ms。
  - 官方没有副本这回事（程序随素材在启动时就编好），副本是 253 自己加的空闲期工作。让它避开玩家的交互，主菜单的产品行为与官方时序都不变。
- **182 的判据不动**（1.03）。这次不是判据过时：多出来的布局来自一项后台工作，玩家在主菜单出现后两三秒内点 logo，也会碰上同样的帧。

## 核对 brief 的说法

| 说法 | 核对 |
| --- | --- |
| 「`<pruned>` 上远端 4 次全红，平均每帧 1.63–1.76」 | 成立。本段在 `2d353a4a`、`<pruned>`、`970f0e2a` 上各 ×3 全红，1.61–1.74 |
| 「191 并入时是绿的」 | 成立。`569c0c6f`（239 并入）×3 恒 1.00 |
| 「之后改过主菜单的 285、299、313 等」 | 不是这几个。285（`2d353a4a`）之前的 `85106f60` 已经是 1.8；引入点是 278（设置抽屉），不在 `src/screens/menu/` |
| 「工单范围：主菜单按钮行与 logo 模块」 | 原因在 `src/settings/drawerAnimator.ts`，修复落在那里，不碰 `src/screens/menu/`。该文件不属于 315、316 两段 |

二分方法：286 之前的提交里没有 `tools/local/chromium-gpu-args.mjs`，远端的 GPU 探测因此起不来（退出码 4，`c-mlayout314-bis-053ead54.remote.txt`）。对这些提交，只在原提交上补这一个文件，另建探针提交（`mkbis.sh.txt`），src 与 tests 都不动。

## 先红

`tests/182-menu-expand-single-layout.spec.ts:75` 本身就是先红：改前在 HEAD 一侧，远端 leader ×4、本段 ×9（三个提交各 ×3）全红。没有另写用例。修复的接缝就是票面验收的这一条。

## 改后（远端 RTX 4090 D，提交 `143efe307`）

- 182 整份 ×5：15/15 绿（`after-182x5.txt`）。各档每次的平均每帧布局数：

  | 档 | 改后 | 改前（`RR-500edc68`） |
  | --- | --- | --- |
  | 暖（判） | 1.00 ×5 | 1.63–1.76 |
  | 指针停在 logo 上（只记录） | 1.03 ×5 | 1.67–1.80 |
  | 冷（只记录） | 1.00 ×5 | 1.63–1.72 |

- 改后 trace（`trace-after-*.txt`，探针 ×2）：多算布局的帧 0/41、0/33，窗口里没有副本的调用。

## 受影响面（远端回归，提交 `143efe307`）

挑选依据：用到副本、抽屉预热、抽屉开合的 spec（`git grep` 查 `raster-warm`、`prewarmDrawerRaster`、`settings-overlay`），加上每帧布局的 170、主菜单的 117、与副本相关的 43m TR20。

| 块 | spec | 结果 | 日志 |
| --- | --- | --- | --- |
| 1 | 253、260、278、280、283、230、239、170 | 30 passed | `affected-1.txt` |
| 2 | 123、131、190、206、117、43m-songselect-keyboard-traversal | 81 passed | `affected-2.txt` |

全仓回归由 leader 跑。

## 并入集成分支最新之后

已并入集成分支 `21f51673f`（合并提交 `5ac21266a`）。新增的只有 315 改的测试与报告，没有冲突，src 没有重叠。在合并提交上：

- 182 整份 ×3（远端）：9/9 绿。暖 1.00 ×3、停在 logo 上 1.03 ×3、冷 1.00 ×3（`final-merge-182x3.txt`）。
- `npm run check` 退出 0：单测 9599 条，pass 9598、fail 0；tools 9/9。末 20 行见 `check-tail.txt`。

## 检查与 impeccable

- `npm run check`：修复提交上与合并提交上都退出 0。
- 没有改 `.svelte` / CSS，也没有用户看得见的改动（副本透明度 0.001、不接指针），impeccable 与截图三轮不适用。

## 旁支（范围外，交 leader）

- 副本在没有输入时照常走，滚动带出的两处读取依旧在：`SettingsScreen.svelte:747`（`updateCurrentSection` 在 rAF 里写 `scrollPaddingTop` 再读分区矩形），以及设置导航指示条的过渡在 rAF 之前弄脏布局，使主菜单读取段（`SharedLogo.svelte:273`）先算一遍。所以副本跑的那一两秒里，静置的主菜单仍有每帧两遍布局。玩家没有操作，本票不处理。若要彻底干净，可以让副本拨滚动期间分区跟踪不跑（例如看 `data-raster-ghost` 标记），或者导航指示条在抽屉收起时不走过渡。证据：`trace-before-*.txt` 中 `[1947] forced de…445514 | [1947] forced Fn…556371` 那几类帧。
- 远端门禁跑不了 286（`892d2c25`）之前的提交：远端 GPU 探针从被测仓库 import `tools/local/chromium-gpu-args.mjs`，而 286 之前的提交里没有这个文件，于是退出码 4、提示「不是 NVIDIA」，容易被读成远端出了问题。二分时要补这个文件，做法见 `mkbis.sh.txt`。

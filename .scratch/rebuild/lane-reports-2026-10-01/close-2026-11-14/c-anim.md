# c-anim：208 报告

分支 `impl/c-anim`。证据在同名子目录 `c-anim/`（`impeccable.txt`、`check-tail.txt`、`readings/`）。

## 208：直接 element.animate 的轨与 screen-dim 创建即起步

### 核对

清单以当前代码为准（`git grep "\.animate("`），逐处：

| 处 | 状态 |
| --- | --- |
| `PanelLayers.svelte` 脉动 / 键盘选中层（进 / 出，`::after`）/ 激活闪光 | 在清单内，已改 |
| `SongSelect.svelte` 页脚闪光、页脚信息 FLIP 位移、选项按钮悬停高光（进 / 出，`::before`） | 已改（行号漂移到 1198 / 4090 / 4116 / 4131） |
| `SongSelect.svelte:3548`、`Results.svelte:233`、`GameplayMenu.svelte:153` | 139 / 186 的专门写法，按票面不动 |
| `drawerAnimator.ts` 位移 + 透明度 | 已改 |
| `ResumeGate.svelte` 出现 4→1、放行 →2 | 已改 |
| `MainMenuButton.svelte` 点击闪光（`::after`） | 已改 |
| `osuAnimatedButton.ts`（结算页底栏）、`WatchIconButton.svelte` | 已改 |
| `ArgonComboCounter`、`MenuTipDisplay`、`StarFountain`、`RevertToDefaultButton`、`loaderSideTracks`、`FirstRunSetup`、`Marquee` | 不在清单；有的是无限循环 / 逐点采样 / 数字滚动，没动 |
| `App.svelte` screen-dim | Svelte `transition:fade` 做不到（见下），换成经 `tweenTo` 的组件 |

pending 帧数核对（改前，远端 ×2，`readings/red-summary.txt`）：每一类都是创建后第 3 帧（结算页白层 4 帧），与票面一致。`ScreenDim` 的原因在 Svelte 源码里：`transitions.js` 的 `animate()` 先建一条时长为 `delay`（0）的占位动画，等它的 `onfinish`（下一帧之后）才建真正的动画，后者本身又是 pending。

### 改

- `src/design/animateNow.ts`：`startNow(animation)` / `animateNow(el, keyframes, options)`，创建即 `startTime = performance.now()`。`overlayMotion.animateProp` 也改用它（行为不变，去掉重复）。
- 上表各调用点改用 `animateNow`，时长、缓动、关键帧不变。
- `src/shell/ScreenDim.svelte`（新）：显示时挂上（起点不透明度 0），`tweenTo(opacity, 1 / 0, 500, outQuint)`；淡出走完且没重新显示才卸载；淡出中重新显示从此刻的值接着走。`App.svelte` 删去 `transition:fade` 块、`.screen-dim` 样式与 `fade` / `quintOut` 的 import，换成 `<ScreenDim shown={jukeboxOpen || settingsOpen || blockingDialogOpen} />`。官方 `OsuGame.cs:275-276` 500 ms OutQuint 不变。
- 一次回归（121 恢复门光标，远端读到第一帧缩放 1）：起点定在「此刻」，而下一帧的帧时间是 vsync 时刻，可以比此刻早，那一帧 `currentTime` 为负、处在起点之前；没有向前填充的动画不套关键帧，露出基础样式。`startNow` 因此把 `fill` 补成向前也填充（`none` / 缺省 → `backwards`，`forwards` → `both`）。`animateProp` 原本就是 `fill: both`，所以 202 没遇到。

### 先红后绿

- 用例：`tests/202-compositor-tracks-start.spec.ts` 扩展（记录器抽到 `tests/helpers/animationStart.ts`，加了 `transform`、`backgroundColor` 与 `pseudoElement` 的记录）。202 原用例加一组 `screen-dim`；新增 5 条 208 用例：选歌页（键盘选中层、激活闪光、页脚闪光、选项按钮高光、设置抽屉位移 / 透明度、screen-dim）、主菜单（按钮闪光、screen-dim、抽屉）、恢复门（出现 / 放行）、结算页底栏按钮（背景色 + 淡出，键盘激活）、回放图标按钮。每组要求至少一条创建；起步前被同属性新轨打断的不算。
- 先红 `39428e1d`（只有用例）远端 ×2：12 条全红，每组都是创建后第 3 帧（结算页 4 帧）才 `currentTime > 0`（`readings/red-summary.txt`、`c-anim-red1`）。
- 改后 `4f00ca9e` 远端 ×3：18 passed，每组最大帧数 1–2（`readings/green-summary.txt`，`c-anim-green1`）。
- 填充修正后 `91370e7e`：202 全部（含新增 6 条）在 reg2 里绿。

### 回归（远端）

- reg1（`4f00ca9e`，118 / 119 / 120 / 121 / 129 / 131 / 132 / 139 / 169 / 170 / 177 / 182 ×2 / 186 / 05b-overlay-gating / 32c / 43n / 128 / 146）：72 passed 3 skipped 1 failed——`121:441` 恢复门光标第一帧缩放 1，即上面的填充问题。
- 填充修正后 `91370e7e`：reg2（reg1 的 19 个 spec + 202）73 passed 3 skipped 0 failed（3 skipped 与 reg1 相同）；`121:441` ×6 全绿。

### 视觉

压暗层 + 设置抽屉（DPR 1 与 DPR 2 各一轮，动画暂停后拨到指定时刻拍，亲眼看了 PNG）：压暗层不透明度 40 / 120 / 300 ms 读到 0.3405 / 0.7460 / 0.9897，与 `1 − (1 − t/500)^5`（0.3409 / 0.7460 / 0.9898）一致；稳态 1；淡出 120 ms 时 0.2540；淡出走完节点卸载（`screen-dim` 计数 0）。版式、压暗层级（在内容之上、工具栏与抽屉之下）、抽屉位置与改前一致。起步提前 1–2 帧的手感只有 所有者 的眼睛能定。其余各处只是起步时刻变了，曲线与终态没变，没单独截图。

### impeccable

`ScreenDim.svelte`、`App.svelte`、`PanelLayers.svelte`、`ResumeGate.svelte`、`MainMenuButton.svelte`、`WatchIconButton.svelte`、`SongSelect.svelte`：全部 `[]`（`impeccable.txt`）。

### 131 主菜单展开暖档起点晚 33–59 ms：来源已查，不是缺陷

探针（临时用例，未并入；远端 12 次，`readings/probe-131.txt`）记 click 捕获时刻、工具栏 translate 轨创建时刻（帧时间）与之后每帧：创建那一帧的帧时间比 click + 200 ms 晚 12–38 ms（12 次里 10 次在这个范围，中位约 32），另两次 77 / 118 ms 是长帧；创建之后第一个 `currentTime > 0` 的帧再晚约一帧。链条：`setTimeout(200)`（`App.svelte:572`，晚到点数 ms）→ 下一帧 rAF 回调里落状态（191 的做法）→ 同一帧里建轨并起步。也就是「定时器 + 最多一帧的相位」，官方 `Scheduler.AddDelayed(200)` 同样在第一帧 `Update` 里到点，量化方式一样（量到的是 click 的墙钟，不是帧时钟，所以会多出输入相位）。没有 pending、没有多余的等待，不修。131 的 90 ms 搜索半宽照旧保留。

## 范围外发现

- `tests/helpers/animationStart.ts` 的记录器对「起点早于首帧时间」的一帧闪烁没有判据（只看 `currentTime > 0`）；这次是 121 抓到的。若要在 202 里直接守住，可在记录器里加每帧读被动画属性的值，断言第一帧不是基础值——没做，范围外。
- `src/screens/menu/MenuTipDisplay.svelte:78`、`ArgonComboCounter.svelte:57-60`、`RevertToDefaultButton.svelte:80` 是同样的直接 `element.animate`（`transform` / `color` / 逐点），没在 208 清单里，大概率同样 pending 约 3 帧；要推广直接换 `animateNow` 即可（注意 `MenuTipDisplay` 的 envelope 有 `fill: forwards` 与自己的取值读法，需要先看）。

# c-tbstart：199 报告

分支 `impl/c-tbstart`。证据在同名子目录 `c-tbstart/`。

## 199：工具栏首次显示的合成器起步约晚 3 帧

### 核对（票面说法与实测的出入）

- 票面「约 3 帧」成立：远端暖档，工具栏位移动画创建后第 3 帧 `currentTime` 才 > 0（约 50 ms，`red1-annotations.txt`：6 次里 5 次 3 帧、1 次 2 帧）。
- 票面「使首次显示与后续显示一样在调度后的下一帧起步」的前提**不成立**：`diag2-variants-every-show.txt` 逐次读了点 logo（第一次）与 Ctrl+T 收起 / 再出现的每一次，**每一次出现都是 3 帧 / 50 ms**，与是不是第一次无关。
- 原因不是「首次合成层创建」：把层常驻（`will-change: translate, opacity`、`visibility: visible !important` 去掉隐藏态、两者并用、隐藏态里放一个可见的 1 px 子元素）都读了，暖档仍是 3 帧（`diag1-variants-first-show.txt`、`diag2-variants-every-show.txt`）。
- 真正的原因：走合成器的 WAAPI 动画（`translate` / `opacity`）创建后是 pending，要等合成器接手、第一次提交之后才由合成器定起点。逐帧读到的序列是「创建帧 pending、下一帧仍 pending（`currentTime` 0）、再下一帧 17 ms」。偶尔读到 2 帧的几次是动画走了主线程那条路。

### 修

`overlayMotion.animateProp` / `tweenTo` 加可选参数 `startNow`：创建后立即 `animation.startTime = performance.now()`，不等合成器回报；`Toolbar.svelte` 出现的两条轨（位移、透明度）传它。其余轨（悬停层、闪光、音量条、时钟指针、收起）缺省不变。时长与缓动不变。
官方的变换在调度那一帧的 `Update` 里就从 0 起步（`Toolbar.cs:287-298`、`ButtonSystem.cs:498`），不存在这段等待。收起没改（票面只要求出现；收起同样是 3 帧，要不要照改请 leader 定）。

### 先红后绿

- 先红：`tests/131-toolbar-offset-follow.spec.ts:213`（新用例，暖档断言创建后 2 帧内 `currentTime > 0`）在 1db6d607 上远端 ×6：5 红 1 绿（暖档 3 帧 / 50 ms）。
- 改后（04bd85cb）远端 ×6：6/6 绿，暖档每次 1 帧（16.7 / 16.7 / 33.3 / 16.7 / 16.6 / 16.7 ms，`green1-annotations.txt`）。冷档读数只记录（1 帧，起点 50–83 ms，被首次着色器编译的长帧拉长）。
- 量法：页内包 `Element.prototype.animate`，工具栏位移动画创建时记 `document.timeline.currentTime`（帧内共用），此后逐 rAF 读 `currentTime` 与 `pending`。

### 回归

- 远端 reg1（04bd85cb）：131、118-shell-overlays、163、169、170、182-menu-expand-single-layout、182-toolbar-clock-idle-when-hidden、183、shell-toolbar-jukebox，62 passed（`reg1-summary.txt`）。131 里舞台跟随工具栏的曲线误差、起点差断言未动，仍绿。
- `npm run check` 退出 0（`check-tail.txt`，9794/9794）。

### 视觉

`shots/`：DPR 2 元件级截图，动画暂停后拨到 16 / 40 / 100 / 200 / 400 ms 各一张，另有收起态与停稳态。工具栏从视口顶边滑入，版式、文字、位置与改前一致，停稳态与收起态正确。真实时间连拍太慢（每张约 200 ms），抓不到中途，所以用暂停拨时间。「首帧出现时已走了两帧的量」只能靠逐帧读数判断（131 暖档曲线误差 ≤ 0.05 通过），观感上只有 所有者 的眼睛能定。

### impeccable

`Toolbar.svelte`：`[]`，零发现（`impeccable.json`）。

## 范围外发现

- 收起的两条轨同样 3 帧才起步（`Toolbar.svelte` 的 `h && poseShown` 分支），官方 `PopOut` 同样在 `Update` 起步；没改。
- 其余所有 WAAPI 合成器轨（悬停层、闪光等）都有同样的 2 帧 pending；`startNow` 可以按需推广，但会改变每条轨的起点读数（118 / 120 一类采样 spec 的起点预算），本票没推。

# c-tests3：183（测试瞬态窗口排查）

分支 `impl/c-tests3`，基于集成分支（并入 4e6506c4 之后的最新）。只改 `tests/`，`src/` 未动。证据在 `c-tests3/`。

## 一、核对

- `leaveGameplay`（jukeboxFlow.ts）：票面说法成立（返回时工具栏滑入没走完）。逐个核 43y、43s、28b-2、38g：它们回选歌页后全部走 Playwright locator（`click` / `toBeVisible` / `getByTestId`），没有 `boundingBox` / `getBoundingClientRect` / 按坐标的鼠标操作（38g:91 的 `mouse.move(640,500)` 只在 `OW_38G_SHOT_DIR` 截图分支里，不是断言路径），`locator.click()` 自带「位置稳定」等待。**所以这四个 spec 现在没有 (a) 窗口**；只有 49m 的 `dragUpper` 有，178 已修。仍按票面把 `toolbarSlideDone` 提到共用 helper 并让 `leaveGameplay` 返回前等它（以后谁按位置读几何不必各自去等）。
- `120 firstBirch`（首帧不透明度 < 0.9）：**票面「是 (b)」的说法与当前代码不符，没改**。11-16 的先红日志是 129 之前（选歌页整页重挂）的代码。现在采样器在动作之前就已启动，click 处理同步建好新行，Svelte 的首个（空）动画把行钉在 opacity 0，第一个采样帧读到的总是起点值；真动画起点要等主线程回来后的下一次提交才定，长帧推迟的只是起点，不会让首帧读数变高。实验：旧判据 + `OW_FRAME_STALL_MS=300`，click 之后第 1 帧占住主线程 ×3、`OW_FRAME_STALL_AFTER=0`（click 冒泡阶段，DOM 已更新）×2，旧判据全绿（`120-b02-firstBirch-stall-not-red.txt`）。同理 B-03 首帧位置、B-05 排行榜首帧 < 0.9、B-09 占位首帧 < 0.9 在 stall 下全绿（`OW_FRAME_STALL_AFTER=3` 旧新各一轮 14/14）。

## 二、机制与改动

造窗口的开关：`tests/helpers/frameStall.ts`，`OW_FRAME_STALL_MS=<ms>`（可配 `OW_FRAME_STALL_AFTER=<帧数>`），没设什么都不做；`armFrameStall` 在触发事件之后第 N 帧（或某时间之后、或持续一段）占住主线程。旧判据在开关下红、新判据绿，是本票的「人为停顿造法」。

| 点 | 机制 | 先红 | 新判据 |
| --- | --- | --- | --- |
| `leaveGameplay` 等工具栏 | 滑入起步被长帧推迟，按坐标读几何落在滑动中的舞台上（178） | 新契约 `tests/183-leave-gameplay-toolbar-settled.spec.ts`：退出时把工具栏滑入暂停 1.5 s 再放行；去掉等待 ×2 红（`183-red.txt`，舞台 scale / translate 非 none） | 加回等待 ×3 绿（`183-green.txt`） |
| 120 B-05 详情淡出 | 「淡出中途有帧」同 B-02：OutQuint 300 ms 内 0.98 → 0.02 只占起播后约 1–165 ms，起播后接长帧就采不到 | `OW_FRAME_STALL_MS=250` 旧判据红：`详情内容在淡出中途的帧` Received 0（`120-old-stall250-red.txt`） | 读离场动画声明逐关键帧比官方 1−OutQuint、左移 100 单位 × OutQuint；stall 下绿，远端 ×10 绿 |
| 121 C-03「2」出现那一帧缩放 < 0.9 | 要求越过 867 ms 阈值之后的第一帧落在换档后 74 ms 内 | 在 867 ms 之前最后一帧占住 250 ms：红 `Expected < 0.9`（`121-old-stall250-red.txt`） | 每档出现那一帧的缩放与官方 0.25+0.75·OutQuint((el−阈值)/200) 在门自己的钟上逐点比（容差 0.03）；stall 下绿 |
| 119 三项「到点出现」+ 图标行首档 + 三档齐全 + 三角帧数 + 末帧离 3000 | `el < 阈值+frameMs`：越过阈值那一帧本身是长帧就红；首档 `innerScale==1` 在该帧已越过 1650 时不成立；三档齐全要求每档都有帧；`triFrames.length>5` | 阈值之前最后一帧占住 250 ms：红 Received 1656.1（`119-old-stall250-red.txt`）、`Expected 1 Received 2`、`Expected >5 Received 5`；远端全集 ×1 还红过一次 `最后一帧离 3000` 读到 2899.9 | 判「前一帧仍在阈值之前」；首档两条仅当该帧 < 1650；档位 = 模型在这些帧上取到的档位、顺序 200→30→10，三档齐全仅当首帧在首档且最大帧间隔 < 200；三角帧数下限随最大帧间隔折算；末帧容差取本次采样最大帧间隔 |
| 118 A-03 PopIn 透明度（`118:48`） | `FadeIn(125)` 只有 125 ms，主菜单展开那段（远端 100–300 ms 一帧）整段落在两帧之间，采到的全是 0，逐帧拟合最大误差 0.97–0.996（远端 base ×5 红 1：0.996；new ×5 红 1：0.287；本机造法 `OW_FRAME_STALL_MS=60`、点击后 120–500 ms 每帧占住，×4 红 1：0.97，`118-old-sustain60-red.txt`） | 同左 | 读 Toolbar 的 PopIn 动画声明（`motion118.recordAnimations`：包 `Element.prototype.animate`，记 duration / delay / 关键帧 / `animation.ready` 之后的 `startTime`）：125 ms、延迟 0、0→1、`linear()` 缓动取样点与 OutQuint 偏差 < 0.01、起步在点击后 ≥ 180 ms 且晚到不超过位移拟合允许值、与位移同一次切换起步。逐帧拟合结果仍写进读数。持续慢帧下 ×6 绿 5（红 1 是同一用例里 Y 的 500 ms 拟合 0.081 > 0.05，见第五节） |

拔线（产品动效改坏仍红，本机构建，`mutants.txt`、`mutant-121.txt`，随后 `git checkout` 还原）：Toolbar 透明度 125→500 ms：红 `PopIn 透明度时长 Expected 125`；`tabContentOut` 300→200：红 `退场总时长 300 ms`；`resumeCountdown` 的 textScale 系数 0.75→0.5：红 ×3，`「3」出现那一帧数字缩放 0.48，官方 0.59`。

## 三、169:94（D 冷）：定位，未改

本机 `--repeat-each=10` 红 3/10（`169-local-x10-red3of10.txt`：33.5 / 8.7 / 18.3 ms，限 < 8），不是只有远端才有。showForced 大头是 `getComputedStyle.getPropertyValue`，落在点击后约 235–270 ms，即 `Toolbar.svelte` PopIn 那次 `$effect` 里：先 `el.style.visibility = 'visible'`（可继承属性，整棵工具栏子树要重算），紧接着 `tweenTo` → `overlayMotion.ts:87` 的 `animateProp` 同步 `getComputedStyle(el).getPropertyValue(prop)`，付掉这次重算以及同一次 flush 里主菜单阶段切换留下的脏样式（「谁先读谁付」，170 spec 头注释同一结论）。同一用例通过的几次是 2–5 ms，红的几次是 9–33 ms：这笔开销随 CPU 与当时脏样式量大幅浮动，不是帧落点问题；测试一侧没有不放宽阈值又不改语义的修法（要把读数只归因到工具栏，需要产品改动：`animateProp` 起步不同步读计算样式，或把 `visibility` 写入与起轨拆开）。属产品侧（`src/shell/overlayMotion.ts:87`、`src/shell/Toolbar.svelte:134-137`），推断来自调用栈与代码，未做产品改动验证；交 leader 定。

## 三（续）、121:325 C-03「3 前一帧门内时间 200 不小于 200」：采样边界的写法问题，已改

机制：`ResumeGate.svelte:267` 的 `data-elapsed={Math.round(elapsedMs)}`，读数四舍五入；档位由真实 elapsedMs 决定（`resumeCountdown.ts:78-82`，t < 200 时还是空档）。前一帧真实时间落在 [阈值 − 0.5, 阈值) 时读数就是 ceil(阈值)，档位还没换，而判据写的是 `前一帧 < ceil(阈值)`。时序没出错，是 `<` 该写 `≤`。蒙特卡洛（帧相位均匀，三个阈值 200 / 866.7 / 1533.3，`c-tests3/121-c03-rounding-montecarlo.txt`）：旧写法每次运行红 4.0%（16.7 ms 帧）/ 2.1%（31.4 ms 帧），新写法 0；与「186 远端红 1 次、×6 没复现」相容（×6 全绿的概率约 78%）。没有在浏览器里造出这个相位（帧相位不可控），证据是读数取整的代码与上面的计算；改法按机制：上界 `≤ ceil(阈值)`，真正晚换档（前一帧读数 > ceil）照样红。同一个取整还在 `门最后一帧还没走满`（`lastGate.elapsed < 2200`）：本机变异体首轮读到 `Received 2200`，就是这一条，同改 `≤ 2200`（上一节「范围外」里说「未复现」的那条，现在有了机制，已改）。

## 三（续二）、121:327 C-03 `门起步后 2174.0 ms 放行`（`>= 2199`）：远端 ×20 红 1，起点估晚一帧，已改

自然复现（提交 e16e89cd，远端 `c-tests3-121-x20`，19/20，红的是 r13）。机制：采样回调比门的回调先登记，每帧先跑，读到的 `data-elapsed` 是上一帧门写的值（`ResumeGate.svelte:169-175` 的 `elapsedMs`，起点 `start = performance.now()` 在 `onMount`）。旧写法 `startWall = 首个 elapsed>0 的采样帧的 t − 它的 elapsed`，用的是本帧的 t，把起点估晚了一个帧间隔。常态下首帧间隔 8 ms 看不出来（`startWall` 24 ms），r13 的首帧前是 60.4 ms 长帧，`startWall` 76.8 ms（其余 19 次 22–27 ms），放行读成 2174 < 2199。放行本身没提前：同一次运行里门的钟走满 2200 才放行。改为 `startWall = 前一帧的 t − 这一帧读到的 elapsed`（读数滞后一帧时恰等于起点）。用 20 次记录的采样 JSON 离线重算（`c-tests3/121-c03-startwall-offline.txt`、`an121.mjs.txt`）：新估计 15.6–18.8 ms，r13 也是 16.4（旧 76.8），20 次 `tPlay` 均 ≥ 2221；上界 `< 2200 + 最长帧 + 20` 不受影响。真正提前放行（门内时间没走满就放行）照样红。

## 四、回归

- `npm run check` 退出 0，9774/9774（`c-tests3/check-tail20.txt`），含并入集成分支最新之后。
- 本机 e2e：`OW_FRAME_STALL_MS=250 node tools/local/e2e.mjs c-tests3 <端口 42951-42955> --gpu [--no-build] tests/<spec>`，各 red / green 文件见上。
- 远端（提交 9e703de8；之后 119:132 ×20 20/20（75d8ed07）、121:327 ×20 20/20（d5f19161，修起点估计之后；之前 e16e89cd ×20 红 1））：118:49、119:132、120:412、121:327、183 契约 ×10 共 50/50（`c-tests3-x10-1`）；120 / 121 / 119 / 118 / 43y / 43s / 28b-2 / 38g / 49m 全文件 ×1：80 条红 1（119 `最后一帧离 3000`，已改，提交 75d8ed07）。

## 五、范围外 / 没做

- 121 C-01 F-08「按键到淡出起步 ≤ 2 帧」是延迟要求，不是瞬态窗口，没造停顿（人为长帧让它红是预期）。
- 118 A-03 Y 的 500 ms 拟合在「点击后 120–500 ms 每帧 60 ms」的持续慢帧下误差 0.081（> 0.05）：采样稀、OutQuint 起始段陡；与本票报的 `showA` 不同，无自然复现，没动。

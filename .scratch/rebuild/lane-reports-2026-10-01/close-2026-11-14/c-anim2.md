# c-anim2：216 报告

分支 `impl/c-anim2`。证据在同名子目录 `c-anim2/`（`impeccable.txt`、`check-tail.txt`、`readings/`、`shots3/`）。

## 216：另三处直接 element.animate 改 animateNow，记录器加逐帧取值对照

### 核对

当前代码与 brief 一致：`MenuTipDisplay.svelte`（包络，`fill: forwards`）、`ArgonComboCounter.svelte`（弹跳 + 失误闪红）、`RevertToDefaultButton.svelte`（`play()` 一处，运动 / 图标 / 悬停层共用）都是直接 `el.animate`。官方出处核对：连击数 `ArgonComboCounter.cs:44-56`（`ScaleTo(newScale)` 瞬时，`ScaleTo(1, duration, OutQuint)`，miss 时 `FlashColour(Red, duration, OutQuint)`，时长 500 / 2000）；提示卡 `MenuTipDisplay.cs:110-118`（已在 `tips.ts` 写明）；恢复钮 `SettingsRevertToDefaultButton.cs` / `RevertToDefaultButton.cs`（时长曲线在 `revertToDefault.ts`，不动）。

`MenuTipDisplay` 的 `fill: forwards` 与自己的取值读数：`startNow` 把 `forwards` 补成 `both`，结束后行为不变；117 的包络用例读的是 `getAnimations()[0]` 的 `currentTime` 与计算值，不受影响（regression 见下）。

**与 brief 不符的一处**：brief 说「大概率同样晚约 3 帧」。远端实测（`readings/red-green-summary.txt`）：提示卡与恢复钮改前确实是创建后第 3 帧，连击数（`.number` 的 transform / color）改前就是第 2 帧，在 ≤ 2 的判据内，帧数上不是缺陷。仍照 brief 改成 `animateNow`（同一写法、无副作用、改后 1–2 帧），但「连击数改前起步断言红」做不出来。连击数那一组的先红由取值对照给出：人为去掉 `startNow` 的向前填充时，它的 `transform` 头几帧取值偏离曲线，红（见下）。

### 改

- `MenuTipDisplay.svelte:78`、`ArgonComboCounter.svelte:57-60`、`RevertToDefaultButton.svelte:80`：`el.animate` → `animateNow`。时长、缓动、关键帧不变。
- `tests/helpers/animationStart.ts`：记录器新增 `color` 属性，并且一条动画的关键帧里有几个被跟踪属性就各记一条（原先只记第一个，连击数的 `color` 与提示卡的 `scale` 会漏）；创建之后头 4 帧每帧读被动画属性的计算值 `actual`，再用同一份关键帧与时序另建一条暂停的对照动画、拨到这一帧的 `currentTime`（负值按 0）读 `expected`；导出 `offCurveFrames(rec)` 比较两者（数串逐个比，相对容差 0.002）。同一元素同一属性上有更晚创建的轨时这一帧不比较（被盖住的值不属于它）。
- `tests/202-compositor-tracks-start.spec.ts`：`checkGroups` 对每一条加「头几帧取值在曲线上」；参数 `compared` 要求组里至少一条真的读到了对照值，防整组空过。原 202 首用例也加了取值断言。新增 3 条用例：提示卡包络（换字一次）、连击数（三次命中 + 一次 miss，要求至少 4 条弹跳）、设置页恢复钮出现 / 悬停 / 退出。

### 先红后绿

- 先红 `470366b3`（只有用例）远端 ×2：新增三条里提示卡与恢复钮各 2/2 红，原因都是「创建后第 3 帧 currentTime 才 > 0」；连击数 2/2 绿（改前已是第 2 帧，见上）；原 6 条存量用例 12/12 绿，说明新的取值对照在改前的写法上、对已经修好的 208 各处没有误报。`readings/red1.log`。
- 改后 `7417a3f7` 远端 ×3：27 passed。提示卡 1 帧起步，恢复钮 1–2 帧，连击数 1–2 帧；取值偏离 0。`readings/green1.log`、`readings/red-green-summary.txt`。
- 人为缺陷（临时分支 `tmp/c-anim2-mut`，`de65d1f6`，只去掉 `startNow` 里的向前填充，已不在本分支）远端 ×3：27 条里 18 红，全部是取值偏离曲线（208 的 9 组与 216 的连击数 `transform`、恢复钮出现 / 退出 / 悬停层都红；208 首版 121 才抓到的第一帧闪烁，202 现在自己能抓到），`readings/mutant1.log`。时钟指针 `rotate` 在该缺陷下读到 `Infinity` 帧是另一条无限循环轨的既有记录，同样因为缺陷而红，与本票无关。

### 回归（远端）

`7417a3f7` 远端：123 passed（112 + 11），0 failed，`readings/reg1.log`。并入最新集成分支（`44df2617`，213 并入，与本票文件无交集）后本机 `npm run check` 退出 0（`check-tail.txt`）。受影响 spec：05b-menu-tips、07b-hud-argon、117、118、121、32d、32f、39i、46a、46d2b-tip-wrap、50b、33d-i18n）。

### 视觉（DPR 2，动画暂停后拨到指定时刻，元件级截图，亲眼看了 PNG）

做法：本机 `--gpu`；spec 与 PNG 在 `shots3/`（`shot3.spec.txt` 已从 `tests/` 删除）。三轮：

1. 提示卡（`R1-tip-*`）：0 ms 完全不可见（无残影）；650 ms 淡入刚起、略小于正常；1100 ms 基本不透明并略过冲；1600 ms 静止。与官方 `MenuTipDisplay.cs:110-118` 的 600 ms 延迟、800 ms OutQuint / OutElasticHalf 一致。
2. 连击数（`R2-combo-*`）：加一后 0 ms 为 1.1 倍、450 ms 回到 1；miss 后 0 / 100 ms 红色 0x 缩到 0.8 倍，1500 ms 渐回白色，位置与字形没有错位。
3. 恢复钮（`R3-revert-*`）：0 ms 藏在控件后，100 ms 滑出带弹性过冲，200 ms 静止；悬停 100 ms 底色提亮。截取框偏左，图标在右缘，能看到完整的出现过程，没发现需回头改的问题。

起步提前 1–2 帧的手感只有 所有者 的眼睛能定。

### impeccable

三个文件 `[]`（`impeccable.txt`）。

## 范围外发现

- 连击数在改前就是 ≤ 2 帧（`ArgonComboCounter` 的 `.number` 没有被推迟到第 3 帧）：同样是 transform，为什么提示卡 / 恢复钮是 3 帧而它不是，没有查；可能是游玩页每帧都有主线程提交。不影响结论，记在这里。
